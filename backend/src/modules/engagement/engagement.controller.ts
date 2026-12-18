/**
 * Notices, calendar, approvals and admissions — the communication and
 * workflow endpoints of the frontend contract.
 */
import { Body, Controller, Get, Inject, Param, Patch, Post } from "@nestjs/common";
import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { AuditService } from "../../common/audit.service";
import { Ctx, type RequestCtx, RequirePermission } from "../../common/context";
import { badRequest, conflict, notFound, ZodPipe } from "../../common/errors";
import { screeningAllowed, stageForGradeName, stageLabel } from "../../common/stages";
import { newId, todayIn } from "../../common/util";
import { compact, zDate, zName } from "../../common/validation";
import { DB, type Db } from "../../database/db";
import { admissions, approvals, calendarEvents, leaveRequests, notices } from "../../database/schema";

type Audience = "ALL" | "PARENTS" | "STUDENTS" | "STAFF";
const AUDIENCE_OF: Record<RequestCtx["role"], Audience | null> = {
  SCHOOL_ADMIN: null, PRINCIPAL: null, TEACHER: "STAFF", ACCOUNTANT: "STAFF", STAFF: "STAFF", PARENT: "PARENTS", STUDENT: "STUDENTS",
};

const NoticeCreate = z.object({
  title: z.string().trim().min(1).max(200), body: z.string().trim().min(1).max(5000),
  category: z.enum(["ACADEMIC", "EVENT", "HOLIDAY", "FEES", "GENERAL", "URGENT"]),
  audience: z.array(z.enum(["ALL", "PARENTS", "STUDENTS", "STAFF"])).min(1),
  author: z.string().max(150).optional(), pinned: z.boolean().optional(),
}).strict();
const EventCreate = z.object({ title: z.string().trim().min(1).max(200), date: zDate, endDate: zDate.optional(), kind: z.enum(["HOLIDAY", "EXAM", "EVENT", "MEETING", "DEADLINE"]) }).strict();
const Decision = z.object({ decision: z.enum(["APPROVED", "REJECTED"]), note: z.string().trim().max(500).optional() }).strict();
const STAGES = ["INQUIRY", "APPLICATION", "VERIFICATION", "DECISION", "ENROLLED"] as const;
const AdmissionCreate = z.object({
  applicantName: zName, gradeApplied: z.string().trim().min(1).max(40), guardianName: zName,
  phone: z.string().trim().regex(/^[+0-9 ()-]{7,20}$/, "must be a phone number"),
  source: z.enum(["WALK_IN", "WEBSITE", "REFERRAL", "SOCIAL"]), score: z.number().int().min(0).max(100).optional(),
}).strict();
const AdmissionMove = z.object({ stage: z.enum(STAGES) }).strict();

const noticeOut = (n: typeof notices.$inferSelect) => compact({ id: n.id, title: n.title, body: n.body, category: n.category, audience: n.audience, date: n.date, author: n.author, pinned: n.pinned || null });
const approvalOut = (a: typeof approvals.$inferSelect) => compact({
  id: a.id, type: a.type, title: a.title, requestedBy: a.requestedBy, requestedAt: a.requestedAt.toISOString(), details: a.details,
  amount: a.amount, status: a.status, priority: a.priority,
});
/** A stored score only leaves the API for a stage the school has opted in to screening. */
const admissionOut = ({ schoolId: _s, score, ...a }: typeof admissions.$inferSelect) =>
  compact({ ...a, score: screeningAllowed(stageForGradeName(a.gradeApplied)) ? score : null });

@Controller()
export class EngagementController {
  constructor(@Inject(DB) private readonly db: Db, private readonly audit: AuditService) {}

  /* ----- notices ----- */
  @RequirePermission("notices:read")
  @Get("notices")
  async notices(@Ctx() ctx: RequestCtx) {
    const rows = await this.db.select().from(notices).where(eq(notices.schoolId, ctx.schoolId)).orderBy(desc(notices.pinned), desc(notices.date), desc(notices.createdAt));
    const aud = AUDIENCE_OF[ctx.role];
    return rows.filter((n) => !aud || n.audience.includes("ALL") || n.audience.includes(aud)).map(noticeOut);
  }

  @RequirePermission("notices:write")
  @Post("notices")
  async createNotice(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(NoticeCreate)) b: z.infer<typeof NoticeCreate>) {
    return this.db.transaction(async (tx) => {
      // The author is the signed-in user, not whatever the client sends.
      const [n] = await tx.insert(notices).values({ id: newId("n"), schoolId: ctx.schoolId, title: b.title, body: b.body, category: b.category, audience: [...new Set(b.audience)], date: todayIn(), author: ctx.name, pinned: !!b.pinned, createdBy: ctx.userId }).returning();
      await this.audit.record(tx, ctx, "CREATE", "notice", n.id, `Published notice "${n.title}"`);
      return noticeOut(n);
    });
  }

  /* ----- calendar ----- */
  @RequirePermission("calendar:read")
  @Get("calendar/events")
  async events(@Ctx() ctx: RequestCtx) {
    const rows = await this.db.select().from(calendarEvents).where(eq(calendarEvents.schoolId, ctx.schoolId)).orderBy(asc(calendarEvents.date));
    return rows.map((e) => compact({ id: e.id, title: e.title, date: e.date, endDate: e.endDate, kind: e.kind }));
  }

  @RequirePermission("calendar:write")
  @Post("calendar/events")
  async createEvent(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(EventCreate)) b: z.infer<typeof EventCreate>) {
    if (b.endDate && b.endDate < b.date) throw badRequest("End date must be on or after the start date");
    return this.db.transaction(async (tx) => {
      const [e] = await tx.insert(calendarEvents).values({ id: newId("ev"), schoolId: ctx.schoolId, ...b }).returning();
      await this.audit.record(tx, ctx, "CREATE", "calendar_event", e.id, `Added ${e.kind.toLowerCase()} "${e.title}" on ${e.date}`);
      return compact({ id: e.id, title: e.title, date: e.date, endDate: e.endDate, kind: e.kind });
    });
  }

  /* ----- approvals ----- */
  @RequirePermission("approvals:read")
  @Get("approvals")
  async approvals(@Ctx() ctx: RequestCtx) {
    const rows = await this.db.select().from(approvals).where(eq(approvals.schoolId, ctx.schoolId)).orderBy(desc(approvals.requestedAt));
    return rows.map(approvalOut);
  }

  /** Approve or reject a pending request. Linked records (e.g. leave) follow the decision in the same transaction. */
  @RequirePermission("approvals:decide")
  @Post("approvals/:id/decision")
  async decide(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(Decision)) b: z.infer<typeof Decision>) {
    return this.db.transaction(async (tx) => {
      const [a] = await tx.select().from(approvals).where(and(eq(approvals.id, id), eq(approvals.schoolId, ctx.schoolId))).for("update");
      if (!a) throw notFound("Approval");
      if (a.status !== "PENDING") throw conflict(`This request was already ${a.status.toLowerCase()}`);
      const [u] = await tx.update(approvals).set({ status: b.decision, decidedBy: ctx.userId, decidedAt: new Date(), note: b.note ?? null }).where(eq(approvals.id, id)).returning();
      if (a.refType === "leave_request" && a.refId) await tx.update(leaveRequests).set({ status: b.decision }).where(and(eq(leaveRequests.id, a.refId), eq(leaveRequests.schoolId, ctx.schoolId)));
      await this.audit.record(tx, ctx, b.decision === "APPROVED" ? "APPROVE" : "REJECT", "approval", id, `${b.decision === "APPROVED" ? "Approved" : "Rejected"}: ${a.title}`);
      return approvalOut(u);
    });
  }

  /* ----- admissions pipeline ----- */
  @RequirePermission("admissions:read")
  @Get("admissions")
  async admissions(@Ctx() ctx: RequestCtx) {
    const rows = await this.db.select().from(admissions).where(eq(admissions.schoolId, ctx.schoolId)).orderBy(desc(admissions.createdAt), asc(admissions.id));
    return rows.map(admissionOut);
  }

  @RequirePermission("admissions:write")
  @Post("admissions")
  async createAdmission(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(AdmissionCreate)) b: z.infer<typeof AdmissionCreate>) {
    return this.db.transaction(async (tx) => {
      // SRS ADM-01 / REG-03: RTE s.13 prohibits screening for admission. A score may only be
      // recorded for a stage the school has explicitly opted in (SCREENING_ALLOWED_STAGES).
      const stage = stageForGradeName(b.gradeApplied);
      if (b.score !== undefined && !screeningAllowed(stage)) {
        throw badRequest(`Screening scores are not recorded for ${stageLabel(stage)} Stage admissions. Remove the score, or have the school record an approved basis for screening this class first.`);
      }
      const [a] = await tx.insert(admissions).values({ id: newId("adm"), schoolId: ctx.schoolId, ...b, stage: "INQUIRY", createdAt: todayIn() }).returning();
      await this.audit.record(tx, ctx, "CREATE", "admission", a.id, `New admission inquiry ${a.id} for ${a.gradeApplied}`);
      return admissionOut(a);
    });
  }

  @RequirePermission("admissions:write")
  @Patch("admissions/:id")
  async moveAdmission(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(AdmissionMove)) b: z.infer<typeof AdmissionMove>) {
    return this.db.transaction(async (tx) => {
      const [a] = await tx.update(admissions).set({ stage: b.stage }).where(and(eq(admissions.id, id), eq(admissions.schoolId, ctx.schoolId))).returning();
      if (!a) throw notFound("Admission");
      await this.audit.record(tx, ctx, "UPDATE", "admission", id, `Moved admission ${id} to ${b.stage}`);
      return admissionOut(a);
    });
  }
}
