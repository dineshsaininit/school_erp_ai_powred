/**
 * Document requests and the issue register (SRS v2.1 §9, REG-04).
 *
 * Flow: Submitted → Verification → Approved → Issued (or Needs information / Awaiting clearance / Rejected /
 * Cancelled / Revoked). The leaving certificate (TC) needs all fees paid, for every class: the school's own decision
 * of 18 Dec 2026, taken knowing RTE Act s.5. To undo it, set document_types.fee_hold = false for TC.
 */
import { Body, Controller, Get, Inject, Param, Post } from "@nestjs/common";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { AuditService } from "../../common/audit.service";
import { Ctx, Public, type RequestCtx, RequirePermission } from "../../common/context";
import { badRequest, conflict, forbidden, notFound, ZodPipe } from "../../common/errors";
import { CountersService } from "../../common/counters.service";
import { ScopeService } from "../../common/scope.service";
import { newId } from "../../common/util";
import { zDate, zId } from "../../common/validation";
import { APP_CONFIG } from "../auth/auth.service";
import type { AppConfig } from "../../config";
import { DB, type Db } from "../../database/db";
import { documentRequests, documentTypes, feeInvoices, photos, schoolProfile, students } from "../../database/schema";

const Create = z.object({ studentId: zId, typeCode: z.string().trim().min(1).max(40), purpose: z.string().trim().min(3).max(300), neededBy: zDate.optional() }).strict();
const Verify = z.object({ decision: z.enum(["VERIFIED", "NEEDS_INFO", "REJECTED"]), note: z.string().trim().max(500).optional() }).strict();
const Reason = z.object({ reason: z.string().trim().min(3).max(500) }).strict();
const OPEN = ["SUBMITTED", "VERIFICATION", "NEEDS_INFO", "APPROVED", "AWAITING_CLEARANCE"] as const;
type Req = typeof documentRequests.$inferSelect;

export const isPlaceholder = (v: string) => !v.trim() || /x{3,}/i.test(v);

@Controller()
export class DocumentsController {
  constructor(
    @Inject(DB) private readonly db: Db, @Inject(APP_CONFIG) private readonly cfg: AppConfig,
    private readonly audit: AuditService, private readonly scope: ScopeService, private readonly counters: CountersService,
  ) {}

  private out(r: Req, type?: string) {
    const { schoolId: _s, ...x } = r;
    return { ...x, type: type ?? r.typeCode, createdAt: r.createdAt.toISOString(), issuedAt: r.issuedAt?.toISOString() ?? null };
  }

  private async get(ctx: RequestCtx, id: string) {
    const [r] = await this.db.select().from(documentRequests).where(and(eq(documentRequests.id, id), eq(documentRequests.schoolId, ctx.schoolId)));
    if (!r) throw notFound("Document request");
    if (this.scope.isFamily(ctx) && !ctx.studentIds.includes(r.studentId)) throw notFound("Document request");
    return r;
  }

  private async typeOf(ctx: RequestCtx, code: string) {
    const [t] = await this.db.select().from(documentTypes).where(and(eq(documentTypes.schoolId, ctx.schoolId), eq(documentTypes.code, code)));
    if (!t) throw badRequest("Unknown document type");
    return t;
  }

  /** Reconciled dues: invoice net of concession minus paid. Pending/overdue statuses are irrelevant; only settled money counts. */
  private async dues(schoolId: string, studentId: string) {
    const [r] = await this.db.select({ d: sql<string>`coalesce(sum(${feeInvoices.amount} - ${feeInvoices.concession} - ${feeInvoices.paid}), 0)` }).from(feeInvoices)
      .where(and(eq(feeInvoices.schoolId, schoolId), eq(feeInvoices.studentId, studentId)));
    return Number(r.d);
  }

  private async step(ctx: RequestCtx, r: Req, status: Req["status"], action: string, note?: string, extra: Partial<Req> = {}) {
    return this.db.transaction(async (tx) => {
      const [u] = await tx.update(documentRequests).set({ status, history: [...r.history, { at: new Date().toISOString(), by: ctx.name, action, ...(note ? { note } : {}) }], ...extra })
        .where(and(eq(documentRequests.id, r.id), eq(documentRequests.status, r.status))).returning();
      if (!u) throw conflict("This request changed while you were working; reload and retry");
      await this.audit.record(tx, ctx, status === "REJECTED" ? "REJECT" : status === "APPROVED" || status === "ISSUED" ? "APPROVE" : "UPDATE", "document_request", r.id, `${action} (${r.typeCode})`);
      return this.out(u);
    });
  }

  @RequirePermission("documents:read")
  @Get("document-types")
  async types(@Ctx() ctx: RequestCtx) {
    const rows = await this.db.select().from(documentTypes).where(eq(documentTypes.schoolId, ctx.schoolId));
    return rows.map(({ schoolId: _s, ...t }) => t);
  }

  @RequirePermission("documents:read")
  @Get("document-requests")
  async list(@Ctx() ctx: RequestCtx) {
    const only = this.scope.studentIds(ctx);
    const rows = await this.db.select({ r: documentRequests, student: students.fullName, type: documentTypes.name }).from(documentRequests)
      .innerJoin(students, eq(students.id, documentRequests.studentId))
      .innerJoin(documentTypes, and(eq(documentTypes.schoolId, documentRequests.schoolId), eq(documentTypes.code, documentRequests.typeCode)))
      .where(and(eq(documentRequests.schoolId, ctx.schoolId), only ? inArray(documentRequests.studentId, only.length ? only : ["-"]) : undefined))
      .orderBy(desc(documentRequests.createdAt));
    return rows.map((x) => ({ ...this.out(x.r, x.type), student: x.student }));
  }

  @RequirePermission("documents:request")
  @Post("document-requests")
  async create(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(Create)) b: z.infer<typeof Create>) {
    await this.scope.assertStudent(ctx, b.studentId);
    const t = await this.typeOf(ctx, b.typeCode);
    const [dup] = await this.db.select({ id: documentRequests.id }).from(documentRequests)
      .where(and(eq(documentRequests.studentId, b.studentId), eq(documentRequests.typeCode, b.typeCode), inArray(documentRequests.status, [...OPEN])));
    if (dup) throw conflict(`An open ${t.name} request already exists (${dup.id})`);
    return this.db.transaction(async (tx) => {
      const [r] = await tx.insert(documentRequests).values({
        id: newId("dr"), schoolId: ctx.schoolId, studentId: b.studentId, typeCode: b.typeCode, purpose: b.purpose, neededBy: b.neededBy ?? null,
        requestedBy: ctx.userId, history: [{ at: new Date().toISOString(), by: ctx.name, action: "Requested" }],
      }).returning();
      await this.audit.record(tx, ctx, "CREATE", "document_request", r.id, `Requested ${t.name}`);
      return this.out(r, t.name);
    });
  }

  /** Office/teacher check: records or conduct verified, more information needed, or refused (reason required). */
  @RequirePermission("documents:verify")
  @Post("document-requests/:id/verify")
  async verify(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(Verify)) b: z.infer<typeof Verify>) {
    const r = await this.get(ctx, id);
    if (r.status !== "SUBMITTED" && r.status !== "NEEDS_INFO") throw conflict(`Request is ${r.status}`);
    if (b.decision !== "VERIFIED" && !b.note) throw badRequest("A reason is required");
    const to = b.decision === "VERIFIED" ? "VERIFICATION" : b.decision;
    return this.step(ctx, r, to, `Verification: ${b.decision}`, b.note);
  }

  /**
   * Release authority. Types with a fee hold wait until every fee is paid (checked again on every approve and on issue);
   * a type marked protected is never held.
   */
  @RequirePermission("documents:issue")
  @Post("document-requests/:id/approve")
  async approve(@Ctx() ctx: RequestCtx, @Param("id") id: string) {
    const r = await this.get(ctx, id);
    if (r.status !== "VERIFICATION" && r.status !== "AWAITING_CLEARANCE") throw conflict(`Request is ${r.status}; it must be verified first`);
    const t = await this.typeOf(ctx, r.typeCode);
    if (!t.protected && t.feeHold) {
      const due = await this.dues(ctx.schoolId, r.studentId);
      if (due > 0) return this.step(ctx, r, "AWAITING_CLEARANCE", "Awaiting fee clearance", `Outstanding ₹${due}`);
    }
    return this.step(ctx, r, "APPROVED", "Approved for issue");
  }

  /** Issue assigns the register number. No document is issued while UDISE / affiliation / address are placeholders (production). */
  @RequirePermission("documents:issue")
  @Post("document-requests/:id/issue")
  async issue(@Ctx() ctx: RequestCtx, @Param("id") id: string) {
    const r = await this.get(ctx, id);
    if (r.status !== "APPROVED") throw conflict(`Request is ${r.status}; it must be approved first`);
    const t = await this.typeOf(ctx, r.typeCode);
    if (!t.protected && t.feeHold) {
      const due = await this.dues(ctx.schoolId, r.studentId);
      if (due > 0) throw conflict(`Fees of ₹${due.toLocaleString("en-IN")} are pending. ${t.name} can be issued after all fees are paid.`);
    }
    if (r.typeCode === "BONAFIDE") { // the school's rule: no bonafide without the student's photo
      const [pic] = await this.db.select({ id: photos.id }).from(photos).where(and(eq(photos.schoolId, ctx.schoolId), eq(photos.ownerType, "STUDENT"), eq(photos.ownerId, r.studentId)));
      if (!pic) throw conflict("The bonafide certificate needs the student's photo. Add it on the student's page, under Documents.");
    }
    const [p] = await this.db.select().from(schoolProfile).where(eq(schoolProfile.schoolId, ctx.schoolId));
    if (this.cfg.nodeEnv === "production" && (!p || isPlaceholder(p.udiseCode) || isPlaceholder(p.affiliationNo) || isPlaceholder(p.address))) {
      throw conflict("The school profile still holds placeholder UDISE / affiliation / address. Complete Settings → School profile before issuing documents.");
    }
    return this.db.transaction(async (tx) => {
      const n = await this.counters.next(tx, ctx.schoolId, "doc_issue");
      const issueNumber = `DOC-${new Date().getFullYear()}-${String(n).padStart(6, "0")}`;
      const [u] = await tx.update(documentRequests).set({
        status: "ISSUED", issueNumber, issuedAt: new Date(), issuedBy: ctx.name,
        history: [...r.history, { at: new Date().toISOString(), by: ctx.name, action: `Issued ${issueNumber}` }],
      }).where(and(eq(documentRequests.id, r.id), eq(documentRequests.status, "APPROVED"))).returning();
      if (!u) throw conflict("This request changed while you were working");
      await this.audit.record(tx, ctx, "APPROVE", "document_request", r.id, `Issued ${issueNumber}`);
      return this.out(u);
    });
  }

  @RequirePermission("documents:issue")
  @Post("document-requests/:id/revoke")
  async revoke(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(Reason)) b: z.infer<typeof Reason>) {
    const r = await this.get(ctx, id);
    if (r.status !== "ISSUED") throw conflict("Only an issued document can be revoked");
    return this.step(ctx, r, "REVOKED", "Revoked", b.reason, { revokedReason: b.reason });
  }

  @RequirePermission("documents:request")
  @Post("document-requests/:id/cancel")
  async cancel(@Ctx() ctx: RequestCtx, @Param("id") id: string) {
    const r = await this.get(ctx, id);
    if (r.requestedBy !== ctx.userId && this.scope.isFamily(ctx)) throw forbidden();
    if (!(OPEN as readonly string[]).includes(r.status)) throw conflict(`Request is ${r.status}`);
    return this.step(ctx, r, "CANCELLED", "Cancelled by requester");
  }

  /** Public verification: minimum validity metadata only, never the certificate body (DOC-04). */
  @Public()
  @Get("documents/verify/:issueNumber")
  async verifyPublic(@Param("issueNumber") no: string) {
    const [r] = await this.db.select({ r: documentRequests, type: documentTypes.name }).from(documentRequests)
      .innerJoin(documentTypes, and(eq(documentTypes.schoolId, documentRequests.schoolId), eq(documentTypes.code, documentRequests.typeCode)))
      .where(eq(documentRequests.issueNumber, no.slice(0, 40)));
    if (!r) return { valid: false };
    return { valid: r.r.status === "ISSUED", issueNumber: no, type: r.type, status: r.r.status, issuedOn: r.r.issuedAt?.toISOString().slice(0, 10) ?? null };
  }
}
