/**
 * Holistic Progress Card (SRS v2.1 §4–6): stage templates, competency framework, observation capture,
 * parent feedback, coverage, and the Draft → Submitted → Moderated → Published (→ Corrected) card workflow.
 * No marks, percentages (other than attendance) or ranks appear anywhere in this module.
 */
import { Body, Controller, Get, Inject, Param, Post, Query } from "@nestjs/common";
import { and, asc, desc, eq, inArray, max, sql } from "drizzle-orm";
import { z } from "zod";
import { AuditService } from "../../common/audit.service";
import { Ctx, type RequestCtx, RequirePermission } from "../../common/context";
import { badRequest, conflict, forbidden, notFound, ZodPipe } from "../../common/errors";
import { LookupsService } from "../../common/lookups.service";
import { ScopeService } from "../../common/scope.service";
import { stageForGradeName, type Stage } from "../../common/stages";
import { attendancePct, newId, todayIn } from "../../common/util";
import { zDate, zId } from "../../common/validation";
import { DB, type Db } from "../../database/db";
import {
  aiDrafts, attendanceEntries, enrollments, hpcCards, hpcCompetencies, hpcObservations, hpcParentFeedback, hpcTemplates, students,
} from "../../database/schema";

const Level = z.enum(["BEGINNER", "PROGRESSING", "PROFICIENT"]);
const Obs = z.object({
  studentId: zId, competencyId: zId, term: z.string().trim().min(1).max(30),
  mode: z.enum(["LEVEL", "ANECDOTAL", "CHECKLIST", "EVENT"]),
  level: Level.optional(), note: z.string().trim().min(1).max(2000).optional(), context: z.string().trim().max(200).optional(),
  eventCount: z.number().int().min(1).max(500).optional(), observedOn: zDate.optional(),
}).strict();
const ObsBulk = z.object({ items: z.array(Obs).min(1).max(200) }).strict();
const TemplateCreate = z.object({
  stage: z.enum(["FOUNDATIONAL", "PREPARATORY", "MIDDLE", "SECONDARY"]),
  periods: z.array(z.string().trim().min(1).max(30)).min(1).max(6).optional(),
  levels: z.record(Level, z.object({ en: z.string().trim().min(1).max(30), mr: z.string().trim().min(1).max(30) })).optional(),
}).strict();
const Feedback = z.object({
  studentId: zId, term: z.string().trim().min(1).max(30), enjoys: z.string().trim().max(1000).default(""),
  support: z.string().trim().max(1000).default(""), share: z.string().trim().max(1000).default(""), vaccinationComplete: z.boolean().optional(),
}).strict();
const CardCreate = z.object({ studentId: zId, term: z.string().trim().min(1).max(30), teacherSummary: z.string().trim().max(4000).default("") }).strict();
const CardPatch = z.object({ teacherSummary: z.string().trim().max(4000) }).strict();
const Correct = z.object({ reason: z.string().trim().min(5).max(500) }).strict();
const CardsQuery = z.object({ studentId: zId.optional() });
const ObsQuery = z.object({ studentId: zId, term: z.string().trim().max(30).optional() });
const CoverageQuery = z.object({ sectionId: zId, term: z.string().trim().min(1).max(30) });

@Controller("hpc")
export class HpcController {
  constructor(@Inject(DB) private readonly db: Db, private readonly audit: AuditService, private readonly scope: ScopeService, private readonly lookups: LookupsService) {}

  private async template(schoolId: string, stage: string) {
    const [t] = await this.db.select().from(hpcTemplates).where(and(eq(hpcTemplates.schoolId, schoolId), eq(hpcTemplates.stage, stage))).orderBy(desc(hpcTemplates.version)).limit(1);
    if (!t) throw badRequest(`No card template for the ${stage.toLowerCase()} stage`);
    return t;
  }

  private async stageOfStudent(schoolId: string, studentId: string): Promise<Stage> {
    const lk = await this.lookups.load(schoolId);
    const [e] = await this.db.select({ gradeId: enrollments.gradeId }).from(enrollments)
      .where(and(eq(enrollments.schoolId, schoolId), eq(enrollments.studentId, studentId), eq(enrollments.status, "ACTIVE")));
    if (!e) throw badRequest("Student is not actively enrolled");
    return stageForGradeName(lk.grade.get(e.gradeId)?.name ?? "");
  }

  /* ----- templates & framework ----- */
  @RequirePermission("hpc:read")
  @Get("templates")
  async templates(@Ctx() ctx: RequestCtx) {
    const rows = await this.db.select().from(hpcTemplates).where(eq(hpcTemplates.schoolId, ctx.schoolId)).orderBy(asc(hpcTemplates.stage), desc(hpcTemplates.version));
    return rows.map(({ schoolId: _s, ...t }) => t);
  }

  /** Templates are immutable: "editing" always creates the next version; issued cards keep the version they were built on. */
  @RequirePermission("hpc:publish")
  @Post("templates")
  async newVersion(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(TemplateCreate)) b: z.infer<typeof TemplateCreate>) {
    const [{ v }] = await this.db.select({ v: max(hpcTemplates.version) }).from(hpcTemplates).where(and(eq(hpcTemplates.schoolId, ctx.schoolId), eq(hpcTemplates.stage, b.stage)));
    const prev = v ? await this.template(ctx.schoolId, b.stage) : undefined;
    return this.db.transaction(async (tx) => {
      const [t] = await tx.insert(hpcTemplates).values({
        id: newId("tpl"), schoolId: ctx.schoolId, stage: b.stage, version: (v ?? 0) + 1,
        periods: b.periods ?? prev?.periods ?? ["Term 1", "Term 2"],
        levels: (b.levels as typeof hpcTemplates.$inferInsert.levels | undefined) ?? prev?.levels ?? { BEGINNER: { en: "Beginner", mr: "" }, PROGRESSING: { en: "Progressing", mr: "" }, PROFICIENT: { en: "Proficient", mr: "" } },
        publicationEnabled: prev?.publicationEnabled ?? false,
      }).returning();
      await this.audit.record(tx, ctx, "CREATE", "hpc_template", t.id, `Template ${b.stage} v${t.version} created`);
      return t;
    });
  }

  @RequirePermission("hpc:read")
  @Get("competencies")
  async competencies(@Ctx() ctx: RequestCtx, @Query("stage") stage?: string) {
    const rows = await this.db.select().from(hpcCompetencies).where(and(eq(hpcCompetencies.schoolId, ctx.schoolId), stage ? eq(hpcCompetencies.stage, stage) : undefined)).orderBy(asc(hpcCompetencies.position));
    return rows.map(({ schoolId: _s, ...c }) => c);
  }

  /* ----- observation capture ----- */
  private async record(ctx: RequestCtx, items: z.infer<typeof Obs>[]) {
    const comps = new Map((await this.db.select().from(hpcCompetencies).where(and(eq(hpcCompetencies.schoolId, ctx.schoolId), inArray(hpcCompetencies.id, [...new Set(items.map((i) => i.competencyId))])))).map((c) => [c.id, c]));
    const stageCache = new Map<string, Stage>(), tplCache = new Map<string, number>();
    const rows: (typeof hpcObservations.$inferInsert)[] = [];
    for (const i of items) {
      const c = comps.get(i.competencyId);
      if (!c) throw badRequest("Unknown competency");
      await this.scope.assertStudent(ctx, i.studentId);
      if (!stageCache.has(i.studentId)) stageCache.set(i.studentId, await this.stageOfStudent(ctx.schoolId, i.studentId));
      if (stageCache.get(i.studentId) !== c.stage) throw badRequest(`Competency ${c.code} belongs to the ${c.stage.toLowerCase()} stage, not this learner's stage`);
      if ((i.mode === "LEVEL" || i.mode === "CHECKLIST") && !i.level) throw badRequest(`A ${i.mode.toLowerCase()} observation needs a level`);
      if (i.mode === "ANECDOTAL" && !i.note) throw badRequest("An anecdotal record needs a note");
      if (i.mode === "EVENT" && !i.eventCount) throw badRequest("Event sampling needs a count");
      if (!tplCache.has(c.stage)) tplCache.set(c.stage, (await this.template(ctx.schoolId, c.stage)).version);
      rows.push({
        id: newId("obs"), schoolId: ctx.schoolId, studentId: i.studentId, competencyId: i.competencyId, term: i.term, mode: i.mode,
        level: i.level ?? null, note: i.note ?? null, context: i.context ?? null, eventCount: i.eventCount ?? null,
        observedOn: i.observedOn ?? todayIn(), evaluatorUserId: ctx.userId, evaluatorRole: ctx.role, templateVersion: tplCache.get(c.stage)!,
      });
    }
    await this.db.transaction(async (tx) => {
      await tx.insert(hpcObservations).values(rows);
      await this.audit.record(tx, ctx, "CREATE", "hpc_observation", null, `Recorded ${rows.length} observation(s)`);
    });
    return { saved: rows.length, ids: rows.map((r) => r.id) };
  }

  @RequirePermission("hpc:observe")
  @Post("observations")
  create(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(Obs)) b: z.infer<typeof Obs>) { return this.record(ctx, [b]); }

  /** Checklist grids and the offline queue's replay both land here: one request, one transaction. */
  @RequirePermission("hpc:observe")
  @Post("observations/bulk")
  bulk(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(ObsBulk)) b: z.infer<typeof ObsBulk>) { return this.record(ctx, b.items); }

  @RequirePermission("hpc:read")
  @Get("observations")
  async observations(@Ctx() ctx: RequestCtx, @Query(new ZodPipe(ObsQuery)) q: z.infer<typeof ObsQuery>) {
    if (this.scope.isFamily(ctx)) throw forbidden("Observation notes are staff records; families see the published card");
    await this.scope.assertStudent(ctx, q.studentId);
    const rows = await this.db.select().from(hpcObservations).where(and(eq(hpcObservations.schoolId, ctx.schoolId), eq(hpcObservations.studentId, q.studentId), q.term ? eq(hpcObservations.term, q.term) : undefined)).orderBy(desc(hpcObservations.observedOn));
    return rows.map(({ schoolId: _s, ...o }) => o);
  }

  /** Which competencies have evidence this term, and which learners have none (HPC-W-08). Informs; never enforces. */
  @RequirePermission("hpc:read")
  @Get("coverage")
  async coverage(@Ctx() ctx: RequestCtx, @Query(new ZodPipe(CoverageQuery)) q: z.infer<typeof CoverageQuery>) {
    if (this.scope.isFamily(ctx)) throw forbidden();
    await this.scope.assertSection(ctx, q.sectionId);
    const lk = await this.lookups.load(ctx.schoolId);
    const sec = lk.section.get(q.sectionId);
    if (!sec) throw notFound("Section");
    const stage = stageForGradeName(lk.grade.get(sec.gradeId)?.name ?? "");
    const roster = await this.db.select({ id: students.id, name: students.fullName }).from(enrollments).innerJoin(students, eq(students.id, enrollments.studentId))
      .where(and(eq(enrollments.schoolId, ctx.schoolId), eq(enrollments.sectionId, q.sectionId), eq(enrollments.status, "ACTIVE")));
    const comps = await this.db.select().from(hpcCompetencies).where(and(eq(hpcCompetencies.schoolId, ctx.schoolId), eq(hpcCompetencies.stage, stage))).orderBy(asc(hpcCompetencies.position));
    const obs = roster.length ? await this.db.select({ s: hpcObservations.studentId, c: hpcObservations.competencyId }).from(hpcObservations)
      .where(and(eq(hpcObservations.schoolId, ctx.schoolId), eq(hpcObservations.term, q.term), inArray(hpcObservations.studentId, roster.map((r) => r.id)))) : [];
    const seen = new Set(obs.map((o) => `${o.s}|${o.c}`));
    return {
      stage, term: q.term, learners: roster.length, roster,
      competencies: comps.map((c) => {
        const missing = roster.filter((r) => !seen.has(`${r.id}|${c.id}`));
        return { id: c.id, code: c.code, domain: c.domain, text: c.text, observed: roster.length - missing.length, withoutEvidence: missing };
      }),
      learnersWithNoEvidence: roster.filter((r) => !obs.some((o) => o.s === r.id)),
    };
  }

  /* ----- parent feedback ----- */
  @RequirePermission("hpc:feedback")
  @Post("parent-feedback")
  async feedback(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(Feedback)) b: z.infer<typeof Feedback>) {
    if (ctx.role === "PARENT" && !ctx.studentIds.includes(b.studentId)) throw forbidden("You can only give feedback on your own child");
    await this.db.transaction(async (tx) => {
      await tx.insert(hpcParentFeedback).values({ id: newId("pf"), schoolId: ctx.schoolId, ...b, submittedBy: ctx.userId, submittedOn: todayIn() })
        .onConflictDoUpdate({ target: [hpcParentFeedback.studentId, hpcParentFeedback.term], set: { enjoys: b.enjoys, support: b.support, share: b.share, vaccinationComplete: b.vaccinationComplete ?? null, submittedOn: todayIn() } });
      await this.audit.record(tx, ctx, "UPDATE", "hpc_parent_feedback", b.studentId, `Parent feedback saved for ${b.term}`);
    });
    return { ok: true };
  }

  /* ----- cards ----- */
  private async build(ctx: RequestCtx, studentId: string, term: string) {
    const stage = await this.stageOfStudent(ctx.schoolId, studentId);
    const tpl = await this.template(ctx.schoolId, stage);
    if (!tpl.publicationEnabled) throw conflict(`The ${stage.toLowerCase()} stage card is configured but not enabled for publication yet`);
    const comps = await this.db.select().from(hpcCompetencies).where(and(eq(hpcCompetencies.schoolId, ctx.schoolId), eq(hpcCompetencies.stage, stage))).orderBy(asc(hpcCompetencies.position));
    const obs = await this.db.select().from(hpcObservations).where(and(eq(hpcObservations.schoolId, ctx.schoolId), eq(hpcObservations.studentId, studentId), eq(hpcObservations.term, term))).orderBy(desc(hpcObservations.observedOn), desc(hpcObservations.createdAt));
    const competencies = comps.map((c) => {
      const mine = obs.filter((o) => o.competencyId === c.id);
      const lvl = mine.find((o) => o.level);
      return { id: c.id, code: c.code, domain: c.domain, text: c.text, level: lvl?.level ?? null, evidence: mine.length, notes: mine.filter((o) => o.note).slice(0, 3).map((o) => ({ on: o.observedOn, note: o.note })) };
    });
    const att = await this.db.select({ mark: attendanceEntries.mark, n: sql<string>`count(*)` }).from(attendanceEntries).where(and(eq(attendanceEntries.schoolId, ctx.schoolId), eq(attendanceEntries.studentId, studentId))).groupBy(attendanceEntries.mark);
    const c = (m: string) => Number(att.find((a) => a.mark === m)?.n ?? 0);
    const total = att.reduce((a, r) => a + Number(r.n), 0);
    const [fb] = await this.db.select().from(hpcParentFeedback).where(and(eq(hpcParentFeedback.studentId, studentId), eq(hpcParentFeedback.term, term)));
    const [s] = await this.db.select({ name: students.fullName, adm: students.admissionNumber }).from(students).where(eq(students.id, studentId));
    return {
      tpl, stage,
      snapshot: {
        learner: { name: s.name }, term, levels: tpl.levels, competencies,
        attendance: { workingDays: total, attended: c("P") + c("L") + c("H"), percent: attendancePct(c("P"), c("L"), c("H"), total) },
        parentFeedback: fb ? { enjoys: fb.enjoys, support: fb.support, share: fb.share, vaccinationComplete: fb.vaccinationComplete, on: fb.submittedOn } : "NOT_SUBMITTED",
      } as Record<string, unknown>,
    };
  }

  @RequirePermission("hpc:observe")
  @Post("cards")
  async compile(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(CardCreate)) b: z.infer<typeof CardCreate>) {
    await this.scope.assertStudent(ctx, b.studentId);
    const { tpl, stage, snapshot } = await this.build(ctx, b.studentId, b.term);
    // No summary typed yet? Start from the teacher's latest approved AI narrative for this child and term (a person already approved that text).
    if (!b.teacherSummary) {
      const approved = await this.db.select({ t: aiDrafts.finalText, p: aiDrafts.payload }).from(aiDrafts)
        .where(and(eq(aiDrafts.schoolId, ctx.schoolId), eq(aiDrafts.feature, "NARRATIVE"), eq(aiDrafts.status, "APPROVED"))).orderBy(desc(aiDrafts.decidedAt)).limit(20);
      const m = approved.find((a) => a.p.studentId === b.studentId && a.p.term === b.term);
      if (m?.t) b = { ...b, teacherSummary: m.t.slice(0, 4000) };
    }
    const [existing] = await this.db.select().from(hpcCards).where(and(eq(hpcCards.studentId, b.studentId), eq(hpcCards.term, b.term))).orderBy(desc(hpcCards.version)).limit(1);
    if (existing && existing.state !== "DRAFT" && existing.state !== "CORRECTED") throw conflict(`A card for this term already exists (${existing.state}). Use "correct" to change a published card.`);
    return this.db.transaction(async (tx) => {
      if (existing?.state === "DRAFT") {
        const [c] = await tx.update(hpcCards).set({ snapshot, teacherSummary: b.teacherSummary, templateVersion: tpl.version }).where(eq(hpcCards.id, existing.id)).returning();
        return c;
      }
      const [c] = await tx.insert(hpcCards).values({ id: newId("hpc"), schoolId: ctx.schoolId, studentId: b.studentId, term: b.term, stage, templateVersion: tpl.version, version: (existing?.version ?? 0) + 1, snapshot, teacherSummary: b.teacherSummary, compiledBy: ctx.userId }).returning();
      await this.audit.record(tx, ctx, "CREATE", "hpc_card", c.id, `Compiled ${stage.toLowerCase()} card for ${b.term}`);
      return c;
    });
  }

  private async card(ctx: RequestCtx, id: string) {
    const [c] = await this.db.select().from(hpcCards).where(and(eq(hpcCards.id, id), eq(hpcCards.schoolId, ctx.schoolId)));
    if (!c) throw notFound("Card");
    await this.scope.assertStudent(ctx, c.studentId);
    if (this.scope.isFamily(ctx) && c.state !== "PUBLISHED") throw notFound("Card");
    return c;
  }

  @RequirePermission("hpc:read")
  @Get("cards")
  async cards(@Ctx() ctx: RequestCtx, @Query(new ZodPipe(CardsQuery)) q: z.infer<typeof CardsQuery>) {
    const fam = this.scope.studentIds(ctx);
    const secs = await this.scope.sectionIds(ctx);
    let ids = fam ?? undefined;
    if (!fam && secs) {
      const r = secs.length ? await this.db.selectDistinct({ id: enrollments.studentId }).from(enrollments).where(and(inArray(enrollments.sectionId, secs), eq(enrollments.status, "ACTIVE"))) : [];
      ids = r.map((x) => x.id);
    }
    const rows = await this.db.select().from(hpcCards).where(and(
      eq(hpcCards.schoolId, ctx.schoolId), q.studentId ? eq(hpcCards.studentId, q.studentId) : undefined,
      ids ? inArray(hpcCards.studentId, ids.length ? ids : ["-"]) : undefined, fam ? eq(hpcCards.state, "PUBLISHED") : undefined,
    )).orderBy(desc(hpcCards.createdAt));
    return rows.map(({ schoolId: _s, ...c }) => c);
  }

  @RequirePermission("hpc:read")
  @Get("cards/:id")
  async one(@Ctx() ctx: RequestCtx, @Param("id") id: string) { const { schoolId: _s, ...c } = await this.card(ctx, id); return c; }

  @RequirePermission("hpc:observe")
  @Post("cards/:id/summary")
  async summary(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(CardPatch)) b: z.infer<typeof CardPatch>) {
    const c = await this.card(ctx, id);
    if (c.state !== "DRAFT") throw conflict("Only a draft can be edited");
    await this.db.update(hpcCards).set({ teacherSummary: b.teacherSummary }).where(eq(hpcCards.id, id));
    return { ok: true };
  }

  private async move(ctx: RequestCtx, id: string, from: string, to: "SUBMITTED" | "MODERATED" | "PUBLISHED", extra: Partial<typeof hpcCards.$inferInsert>, check?: (c: typeof hpcCards.$inferSelect) => void) {
    const c = await this.card(ctx, id);
    if (c.state !== from) throw conflict(`Card is ${c.state}; it must be ${from} first`);
    check?.(c);
    return this.db.transaction(async (tx) => {
      const [u] = await tx.update(hpcCards).set({ state: to, ...extra }).where(and(eq(hpcCards.id, id), eq(hpcCards.state, from))).returning();
      if (!u) throw conflict("The card changed while you were working; reload and retry");
      await this.audit.record(tx, ctx, to === "PUBLISHED" ? "APPROVE" : "UPDATE", "hpc_card", id, `Card ${to.toLowerCase()}`);
      const { schoolId: _s, ...out } = u;
      return out;
    });
  }

  @RequirePermission("hpc:observe")
  @Post("cards/:id/submit")
  submit(@Ctx() ctx: RequestCtx, @Param("id") id: string) { return this.move(ctx, id, "DRAFT", "SUBMITTED", {}); }

  /** Moderation must be by someone other than the compiler (HPC-W-06). */
  @RequirePermission("hpc:moderate")
  @Post("cards/:id/moderate")
  moderate(@Ctx() ctx: RequestCtx, @Param("id") id: string) {
    return this.move(ctx, id, "SUBMITTED", "MODERATED", { moderatedBy: ctx.userId }, (c) => { if (c.compiledBy === ctx.userId) throw forbidden("A card must be moderated by someone other than the person who compiled it"); });
  }

  /** A card with a required section empty cannot publish; a missing parent form is shown as "not submitted", never blocks. */
  @RequirePermission("hpc:publish")
  @Post("cards/:id/publish")
  publish(@Ctx() ctx: RequestCtx, @Param("id") id: string) {
    return this.move(ctx, id, "MODERATED", "PUBLISHED", { publishedBy: ctx.userId, publishedAt: new Date() }, (c) => {
      const comps = (c.snapshot.competencies as { code: string; level: string | null }[]) ?? [];
      const empty = comps.filter((x) => !x.level).map((x) => x.code);
      if (empty.length) throw badRequest(`Cannot publish: no level recorded for ${empty.join(", ")}`);
      if (!c.teacherSummary.trim()) throw badRequest("Cannot publish: the class teacher's profile summary is empty");
    });
  }

  /** Supersedes a published card; the original stays retrievable, marked CORRECTED. */
  @RequirePermission("hpc:publish")
  @Post("cards/:id/correct")
  async correct(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(Correct)) b: z.infer<typeof Correct>) {
    const c = await this.card(ctx, id);
    if (c.state !== "PUBLISHED") throw conflict("Only a published card can be corrected");
    return this.db.transaction(async (tx) => {
      await tx.update(hpcCards).set({ state: "CORRECTED" }).where(eq(hpcCards.id, id));
      const [n] = await tx.insert(hpcCards).values({ id: newId("hpc"), schoolId: ctx.schoolId, studentId: c.studentId, term: c.term, stage: c.stage, templateVersion: c.templateVersion, version: c.version + 1, snapshot: c.snapshot, teacherSummary: c.teacherSummary, compiledBy: ctx.userId, correctionReason: b.reason }).returning();
      await this.audit.record(tx, ctx, "UPDATE", "hpc_card", id, `Card superseded by v${n.version}: ${b.reason}`);
      const { schoolId: _s, ...out } = n;
      return out;
    });
  }
}
