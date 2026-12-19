import { Inject, Injectable, Logger } from "@nestjs/common";
import { and, eq, gte, sql } from "drizzle-orm";
import { AuditService } from "../../common/audit.service";
import type { RequestCtx } from "../../common/context";
import { newId } from "../../common/util";
import { DB, type Db, type Tx } from "../../database/db";
import { aiDrafts, aiUsageLog } from "../../database/schema";
import { APP_CONFIG } from "../auth/auth.service";
import type { AppConfig } from "../../config";
import { SAFETY_PREAMBLE, scanOutput } from "./safety";

/** Who is asking. The public enquiry chat has no user. */
export type Actor = { schoolId: string; userId: string | null; role: string };
export type Feature = (typeof aiDrafts.$inferInsert)["feature"];

export interface Attachment { mediaType: string; dataBase64: string }
export interface GenerateOpts {
  feature: string;
  /** Feature-specific instructions, appended to the shared safety rules. */
  system: string;
  user: string;
  attachment?: Attachment;
  maxTokens?: number;
  /** Categories of data in the prompt (labels, not values). Logged with the call. */
  dataUsed: string[];
}
export interface Generated { text: string; source: "AI" | "TEMPLATE"; model: string | null; note?: string }

/** The model thinks before it answers and that counts toward max_tokens, so every call gets this much on top of the answer's own size. */
const THINKING_ROOM = 2000;
/** Models from the Claude 5 family take an effort level; older ones reject it. */
const takesEffort = (model: string) => /^claude-[a-z]+-5(-|$)/.test(model);

/**
 * Talks to the language model. Everything about the safety path lives here:
 * the provider is optional, a failure or an exhausted budget returns `null`
 * (callers then supply an editable template), and every call is logged.
 */
@Injectable()
export class AiService {
  private readonly log = new Logger("Ai");
  constructor(@Inject(DB) private readonly db: Db, @Inject(APP_CONFIG) readonly config: AppConfig, private readonly audit: AuditService) {}

  get enabled() { return Boolean(this.config.aiApiKey); }
  /** Whether identity documents may be sent to the AI provider (off unless the school opts in). */
  get documentReadingAllowed() { return this.config.aiDocumentReading; }

  async usageThisMonth(schoolId: string) {
    const start = new Date(); start.setUTCDate(1); start.setUTCHours(0, 0, 0, 0);
    const [r] = await this.db.select({ n: sql<string>`count(*)` }).from(aiUsageLog).where(and(eq(aiUsageLog.schoolId, schoolId), gte(aiUsageLog.createdAt, start), eq(aiUsageLog.provider, "anthropic")));
    return Number(r?.n ?? 0);
  }

  /** Records a call that did not use the model (rule-based answers, analytics), so the principal sees every AI-assisted action. */
  async logLocal(ctx: Actor, feature: string, dataUsed: string[], note?: string) {
    await this.db.insert(aiUsageLog).values({ id: newId("aul"), schoolId: ctx.schoolId, userId: ctx.userId, role: ctx.role, feature, dataUsed, provider: "local", ok: true, note: note ?? null });
  }

  /**
   * Asks the model. Returns null when AI is off, over budget, or the call failed;
   * the caller must then offer a hand-written path ("the screen still works").
   */
  async complete(ctx: Actor, o: GenerateOpts): Promise<{ text: string; model: string } | null> {
    const base = { id: newId("aul"), schoolId: ctx.schoolId, userId: ctx.userId, role: ctx.role, feature: o.feature, dataUsed: o.dataUsed, provider: "anthropic" };
    if (!this.enabled) return null;
    if ((await this.usageThisMonth(ctx.schoolId)) >= this.config.aiMonthlyCallLimit) {
      await this.db.insert(aiUsageLog).values({ ...base, provider: "none", ok: false, note: "Monthly AI budget reached" });
      return null;
    }
    const content: unknown = o.attachment
      ? [
        o.attachment.mediaType === "application/pdf"
          ? { type: "document", source: { type: "base64", media_type: o.attachment.mediaType, data: o.attachment.dataBase64 } }
          : { type: "image", source: { type: "base64", media_type: o.attachment.mediaType, data: o.attachment.dataBase64 } },
        { type: "text", text: o.user },
      ]
      : o.user;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 45_000);
    try {
      const res = await fetch(`${this.config.aiBaseUrl}/v1/messages`, {
        method: "POST", signal: ac.signal,
        headers: { "content-type": "application/json", "x-api-key": this.config.aiApiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: this.config.aiModel, max_tokens: (o.maxTokens ?? 1200) + THINKING_ROOM, ...(takesEffort(this.config.aiModel) ? { output_config: { effort: "low" } } : {}), system: `${SAFETY_PREAMBLE}\n\n${o.system}`, messages: [{ role: "user", content }] }),
      });
      if (!res.ok) {
        // The provider's own reason (wrong key, no credit, unknown model) is what the school needs to fix it.
        const err = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(`provider returned ${res.status}${err?.error?.message ? `: ${err.error.message}` : ""}`);
      }
      const body = (await res.json()) as { content?: { type: string; text?: string }[]; usage?: { input_tokens?: number; output_tokens?: number }; model?: string; stop_reason?: string };
      if (body.stop_reason === "refusal") throw new Error("the model declined this request");
      if (body.stop_reason === "max_tokens") throw new Error("the answer was cut off");
      const text = (body.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("").trim();
      if (!text) throw new Error("empty answer");
      await this.db.insert(aiUsageLog).values({ ...base, model: body.model ?? this.config.aiModel, inputTokens: body.usage?.input_tokens ?? 0, outputTokens: body.usage?.output_tokens ?? 0, ok: true });
      return { text, model: body.model ?? this.config.aiModel };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.log.warn(`AI call failed for ${o.feature}: ${msg}`);
      await this.db.insert(aiUsageLog).values({ ...base, ok: false, note: msg.slice(0, 200) });
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Model text, or the template when the model is not available. */
  async generate(ctx: Actor, o: GenerateOpts, template: () => string, decode: (s: string) => string = (s) => s): Promise<Generated> {
    const r = await this.complete(ctx, o);
    if (r) return { text: decode(r.text), source: "AI", model: r.model };
    return { text: template(), source: "TEMPLATE", model: null, note: this.enabled ? "The AI service did not answer, so this is a starting template. Edit it by hand." : "AI is not switched on for this school, so this is a starting template. Edit it by hand." };
  }

  /** Pulls the first JSON object out of a model answer. Never trusted: callers validate with zod. */
  static json(text: string): unknown {
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return undefined;
    try { return JSON.parse(m[0]); } catch { return undefined; }
  }

  async saveDraft(tx: Db | Tx, ctx: RequestCtx, d: {
    feature: Feature; title?: string; language?: string; text: string; source: "AI" | "TEMPLATE"; model?: string | null;
    payload?: Record<string, unknown>; dataUsed: string[]; allowMarks?: boolean;
  }) {
    const id = newId("aid");
    const flags = d.source === "AI" ? scanOutput(d.text, { marks: d.allowMarks }) : [];
    const [row] = await tx.insert(aiDrafts).values({
      id, schoolId: ctx.schoolId, feature: d.feature, title: d.title ?? "", language: d.language ?? "en", source: d.source,
      originalText: d.text, payload: d.payload ?? {}, dataUsed: d.dataUsed, flags, model: d.model ?? null,
      requestedBy: ctx.userId, requestedByName: ctx.name,
    }).returning();
    await this.audit.record(tx, ctx, "CREATE", "ai_draft", id, `${d.feature} draft requested (${d.source === "AI" ? "AI" : "template"})`);
    return row;
  }
}
