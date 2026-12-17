import { Body, Controller, Get, Inject, Param, Patch, Post, Query } from "@nestjs/common";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { AuditService } from "../../common/audit.service";
import { Ctx, type RequestCtx, RequirePermission } from "../../common/context";
import { badRequest, conflict, forbidden, notFound, ZodPipe } from "../../common/errors";
import { LookupsService } from "../../common/lookups.service";
import { can } from "../../common/permissions";
import { newId } from "../../common/util";
import { clean, compact, zDate, zId, zLifecycle, zName, zOpt } from "../../common/validation";
import { DB, type Db } from "../../database/db";
import {
  approvals, departments, designations, enrollments, leaveRequests, staff, students, teachingAssignments, timetableSlots,
} from "../../database/schema";

type StaffRec = typeof staff.$inferSelect;
const MGMT = new Set(["SCHOOL_ADMIN", "PRINCIPAL"]);

const ListQuery = z.object({ q: zOpt(z.string().max(100)), departmentId: zOpt(zId) });
const StaffCreate = z.object({
  staffCode: z.string().trim().min(1).max(20), fullName: zName, gender: z.enum(["M", "F"]),
  employmentType: z.enum(["PERMANENT", "CONTRACT", "PART_TIME", "VISITING"]).optional(), joiningDate: zDate, canTeach: z.boolean().optional(),
  departmentId: zId.optional(), designationId: zId.optional(), email: z.string().trim().email().max(200).optional(),
  phone: z.string().trim().max(20).optional(), qualification: z.string().trim().max(150).optional(),
  experienceYears: z.number().int().min(0).max(60).optional(), monthlySalary: z.number().int().min(0).max(10_000_000).optional(),
}).strict();
const StaffPatch = StaffCreate.partial().extend({ status: zLifecycle.optional() }).strict();
const NameBody = z.object({ name: zName }).strict();
const NamePatch = z.object({ name: zName.optional(), status: zLifecycle.optional() }).strict();
const LeaveCreate = z.object({ staffId: zId.optional(), from: zDate, to: zDate, kind: z.enum(["CASUAL", "SICK", "EARNED", "DUTY"]), reason: z.string().trim().min(1).max(300) }).strict();
const TaQuery = z.object({ staffId: zOpt(zId), sectionId: zOpt(zId) });
const TaCreate = z.object({ staffId: zId, sectionId: zId, subjectId: zId.optional(), responsibility: z.enum(["CLASS_TEACHER", "SUBJECT_TEACHER"]) }).strict();
const TaPatch = z.object({ status: zLifecycle }).strict();
const LeaveDecision = z.object({ decision: z.enum(["APPROVED", "REJECTED"]), note: z.string().trim().max(500).optional() }).strict();

@Controller()
export class StaffController {
  constructor(@Inject(DB) private readonly db: Db, private readonly audit: AuditService, private readonly lookups: LookupsService) {}

  /** Staff rows with department, designation, sections, subjects and class-teacher section. Salary only for roles that may see it. */
  private async rows(ctx: RequestCtx, only?: string) {
    const [st, deps, des, as, lk] = await Promise.all([
      this.db.select().from(staff).where(and(eq(staff.schoolId, ctx.schoolId), only ? eq(staff.id, only) : undefined)).orderBy(asc(staff.staffCode)),
      this.db.select().from(departments).where(eq(departments.schoolId, ctx.schoolId)),
      this.db.select().from(designations).where(eq(designations.schoolId, ctx.schoolId)),
      this.db.select().from(teachingAssignments).where(and(eq(teachingAssignments.schoolId, ctx.schoolId), eq(teachingAssignments.status, "ACTIVE"), only ? eq(teachingAssignments.staffId, only) : undefined)),
      this.lookups.load(ctx.schoolId),
    ]);
    const salary = can(ctx.role, "staff:salary");
    const dep = new Map(deps.map((d) => [d.id, d.name])), dsg = new Map(des.map((d) => [d.id, d.name]));
    return st.map((s: StaffRec) => {
      const mine = as.filter((a) => a.staffId === s.id);
      const ct = mine.find((a) => a.responsibility === "CLASS_TEACHER");
      const { monthlySalary, ...rest } = compact(clean(s));
      return {
        ...rest, ...(salary ? { monthlySalary } : {}),
        department: s.departmentId ? dep.get(s.departmentId) : undefined,
        designation: s.designationId ? dsg.get(s.designationId) : undefined,
        sections: [...new Set(mine.map((a) => lk.label(a.sectionId)))],
        subjects: [...new Set(mine.filter((a) => a.subjectId).map((a) => lk.subject.get(a.subjectId!)?.name ?? ""))],
        classTeacherOf: ct ? lk.label(ct.sectionId) : undefined,
      };
    });
  }

  @RequirePermission("staff:read")
  @Get("staff")
  async list(@Ctx() ctx: RequestCtx, @Query(new ZodPipe(ListQuery)) p: z.infer<typeof ListQuery>) {
    let rows = await this.rows(ctx);
    // Outside management, the directory lists active staff only.
    if (!MGMT.has(ctx.role)) rows = rows.filter((r) => r.status === "ACTIVE");
    const q = p.q?.toLowerCase();
    if (q) rows = rows.filter((r) => r.fullName.toLowerCase().includes(q) || r.staffCode.toLowerCase().includes(q) || r.subjects.some((s) => s.toLowerCase().includes(q)));
    if (p.departmentId) rows = rows.filter((r) => r.departmentId === p.departmentId);
    return rows;
  }

  @RequirePermission("leaves:read")
  @Get("staff/leaves")
  async leaves(@Ctx() ctx: RequestCtx) {
    const rows = await this.db.select({ l: leaveRequests, staffName: staff.fullName, approvalId: approvals.id }).from(leaveRequests)
      .innerJoin(staff, eq(staff.id, leaveRequests.staffId))
      .leftJoin(approvals, and(eq(approvals.schoolId, leaveRequests.schoolId), eq(approvals.refType, "leave_request"), eq(approvals.refId, leaveRequests.id)))
      .where(eq(leaveRequests.schoolId, ctx.schoolId)).orderBy(desc(leaveRequests.fromDate));
    // approvalId: decide the leave through POST /approvals/:approvalId/decision (keeps the approval and the leave in step)
    return rows.map(({ l, staffName, approvalId }) => ({ ...leaveOut(l), staffName, ...(approvalId ? { approvalId } : {}) }));
  }

  /** Approve or reject a pending leave. Its LEAVE approval (if any) follows in the same transaction. */
  @RequirePermission("approvals:decide")
  @Post("staff/leaves/:id/decision")
  async decideLeave(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(LeaveDecision)) b: z.infer<typeof LeaveDecision>) {
    return this.db.transaction(async (tx) => {
      const [l] = await tx.select().from(leaveRequests).where(and(eq(leaveRequests.id, id), eq(leaveRequests.schoolId, ctx.schoolId))).for("update");
      if (!l) throw notFound("Leave request");
      if (l.status !== "PENDING") throw conflict(`This leave was already ${l.status.toLowerCase()}`);
      const [u] = await tx.update(leaveRequests).set({ status: b.decision }).where(eq(leaveRequests.id, id)).returning();
      await tx.update(approvals).set({ status: b.decision, decidedBy: ctx.userId, decidedAt: new Date(), note: b.note ?? null })
        .where(and(eq(approvals.schoolId, ctx.schoolId), eq(approvals.refType, "leave_request"), eq(approvals.refId, id), eq(approvals.status, "PENDING")));
      await this.audit.record(tx, ctx, b.decision === "APPROVED" ? "APPROVE" : "REJECT", "leave_request", id, `${b.decision === "APPROVED" ? "Approved" : "Rejected"} leave ${id}`);
      return leaveOut(u);
    });
  }

  /** Staff apply for leave; this also opens a LEAVE approval for the principal. */
  @RequirePermission("leaves:request")
  @Post("staff/leaves")
  async requestLeave(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(LeaveCreate)) b: z.infer<typeof LeaveCreate>) {
    const staffId = MGMT.has(ctx.role) && b.staffId ? b.staffId : ctx.staffId;
    if (!staffId) throw forbidden("Your account is not linked to a staff record");
    if (b.from > b.to) throw badRequest("Leave must end on or after its start date");
    const [s] = await this.db.select().from(staff).where(and(eq(staff.id, staffId), eq(staff.schoolId, ctx.schoolId)));
    if (!s) throw notFound("Staff");
    return this.db.transaction(async (tx) => {
      const [l] = await tx.insert(leaveRequests).values({ id: newId("lv"), schoolId: ctx.schoolId, staffId, fromDate: b.from, toDate: b.to, kind: b.kind, reason: b.reason }).returning();
      const kindLabel = b.kind.charAt(0) + b.kind.slice(1).toLowerCase();
      await tx.insert(approvals).values({
        id: newId("ap"), schoolId: ctx.schoolId, type: "LEAVE", title: `${kindLabel} leave — ${s.fullName}`, requestedBy: s.fullName,
        details: `${b.from} to ${b.to} · ${b.reason}`, priority: "NORMAL", refType: "leave_request", refId: l.id,
      });
      await this.audit.record(tx, ctx, "CREATE", "leave_request", l.id, `Leave requested for ${staffId}`);
      return { ...leaveOut(l), staffName: s.fullName };
    });
  }

  @RequirePermission("staff:read")
  @Get("staff/:id")
  async get(@Ctx() ctx: RequestCtx, @Param("id") id: string) {
    if (!MGMT.has(ctx.role) && id !== ctx.staffId) throw forbidden("You can only open your own staff profile");
    const [row] = await this.rows(ctx, id);
    if (!row) throw notFound("Staff");
    const lk = await this.lookups.load(ctx.schoolId);
    const [as, tt, lv] = await Promise.all([
      this.db.select().from(teachingAssignments).where(and(eq(teachingAssignments.schoolId, ctx.schoolId), eq(teachingAssignments.staffId, id))),
      this.db.select().from(timetableSlots).where(and(eq(timetableSlots.schoolId, ctx.schoolId), eq(timetableSlots.staffId, id))),
      this.db.select().from(leaveRequests).where(and(eq(leaveRequests.schoolId, ctx.schoolId), eq(leaveRequests.staffId, id))).orderBy(desc(leaveRequests.fromDate)),
    ]);
    return {
      ...row,
      assignments: as.map((a) => ({ ...compact(clean(a)), section: lk.label(a.sectionId), subject: a.subjectId ? lk.subject.get(a.subjectId)?.name : undefined })),
      timetable: tt.map((t) => ({ sectionId: t.sectionId, day: t.day, period: t.period, subjectId: t.subjectId, staffId: t.staffId ?? "", subject: lk.subject.get(t.subjectId)?.name ?? "", code: lk.subject.get(t.subjectId)?.code ?? "", section: lk.label(t.sectionId) })),
      leaves: lv.map(leaveOut),
    };
  }

  @RequirePermission("staff:write")
  @Post("staff")
  async create(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(StaffCreate)) b: z.infer<typeof StaffCreate>) {
    const id = await this.db.transaction(async (tx) => {
      const [s] = await tx.insert(staff).values({ id: newId("st"), schoolId: ctx.schoolId, ...b }).returning();
      await this.audit.record(tx, ctx, "CREATE", "staff", s.id, `Added staff ${s.staffCode}`);
      return s.id;
    });
    return (await this.rows(ctx, id))[0];
  }

  @RequirePermission("staff:write")
  @Patch("staff/:id")
  async update(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(StaffPatch)) b: z.infer<typeof StaffPatch>) {
    await this.db.transaction(async (tx) => {
      const [s] = await tx.update(staff).set(b).where(and(eq(staff.id, id), eq(staff.schoolId, ctx.schoolId))).returning({ id: staff.id });
      if (!s) throw notFound("Staff");
      await this.audit.record(tx, ctx, b.status === "INACTIVE" ? "ARCHIVE" : "UPDATE", "staff", id, `Updated staff ${id} (${Object.keys(b).join(", ")})`);
    });
    return (await this.rows(ctx, id))[0];
  }

  /* ----- departments & designations ----- */
  @RequirePermission("organization:read")
  @Get("departments")
  async departments(@Ctx() ctx: RequestCtx) {
    const rows = await this.db.select({ d: departments, headcount: sql<string>`(select count(*) from ${staff} s where s.department_id = ${departments.id})` })
      .from(departments).where(eq(departments.schoolId, ctx.schoolId)).orderBy(asc(departments.name));
    return rows.map(({ d, headcount }) => ({ id: d.id, name: d.name, status: d.status, headcount: Number(headcount) }));
  }

  @RequirePermission("organization:read")
  @Get("designations")
  async designations(@Ctx() ctx: RequestCtx) {
    const rows = await this.db.select().from(designations).where(eq(designations.schoolId, ctx.schoolId)).orderBy(asc(designations.name));
    return rows.map((d) => ({ id: d.id, name: d.name, status: d.status }));
  }

  @RequirePermission("organization:write")
  @Post("departments")
  createDepartment(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(NameBody)) b: z.infer<typeof NameBody>) {
    return this.createNamed(ctx, departments, "department", "dep", b.name);
  }

  @RequirePermission("organization:write")
  @Patch("departments/:id")
  patchDepartment(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(NamePatch)) b: z.infer<typeof NamePatch>) {
    return this.patchNamed(ctx, departments, "department", id, b);
  }

  @RequirePermission("organization:write")
  @Post("designations")
  createDesignation(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(NameBody)) b: z.infer<typeof NameBody>) {
    return this.createNamed(ctx, designations, "designation", "des", b.name);
  }

  @RequirePermission("organization:write")
  @Patch("designations/:id")
  patchDesignation(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(NamePatch)) b: z.infer<typeof NamePatch>) {
    return this.patchNamed(ctx, designations, "designation", id, b);
  }

  private createNamed(ctx: RequestCtx, table: typeof departments | typeof designations, entity: string, prefix: string, name: string) {
    return this.db.transaction(async (tx) => {
      const [r] = await tx.insert(table).values({ id: newId(prefix), schoolId: ctx.schoolId, name }).returning();
      await this.audit.record(tx, ctx, "CREATE", entity, r.id, `Created ${entity} ${name}`);
      return { id: r.id, name: r.name, status: r.status };
    });
  }

  private patchNamed(ctx: RequestCtx, table: typeof departments | typeof designations, entity: string, id: string, b: z.infer<typeof NamePatch>) {
    return this.db.transaction(async (tx) => {
      const [r] = await tx.update(table).set(b).where(and(eq(table.id, id), eq(table.schoolId, ctx.schoolId))).returning();
      if (!r) throw notFound(entity);
      await this.audit.record(tx, ctx, b.status === "INACTIVE" ? "ARCHIVE" : "UPDATE", entity, id, `Updated ${entity} ${r.name}`);
      return { id: r.id, name: r.name, status: r.status };
    });
  }

  /* ----- teaching assignments ----- */
  @RequirePermission("teaching:read")
  @Get("teaching-assignments")
  async assignments(@Ctx() ctx: RequestCtx, @Query(new ZodPipe(TaQuery)) q: z.infer<typeof TaQuery>) {
    const staffId = ctx.role === "TEACHER" ? ctx.staffId ?? "-" : q.staffId;
    const rows = await this.db.select().from(teachingAssignments).where(and(eq(teachingAssignments.schoolId, ctx.schoolId),
      staffId ? eq(teachingAssignments.staffId, staffId) : undefined, q.sectionId ? eq(teachingAssignments.sectionId, q.sectionId) : undefined));
    return rows.map((a) => compact(clean(a)));
  }

  @RequirePermission("teaching:read")
  @Get("teaching-assignments/:id/roster")
  async roster(@Ctx() ctx: RequestCtx, @Param("id") id: string) {
    const [a] = await this.db.select().from(teachingAssignments).where(and(eq(teachingAssignments.id, id), eq(teachingAssignments.schoolId, ctx.schoolId)));
    if (!a) throw notFound("Teaching assignment");
    if (ctx.role === "TEACHER" && (a.staffId !== ctx.staffId || a.status !== "ACTIVE")) throw forbidden("This assignment is not yours");
    const rows = await this.db.select({ studentId: students.id, fullName: students.fullName, rollNumber: enrollments.rollNumber, gender: students.gender })
      .from(enrollments).innerJoin(students, eq(students.id, enrollments.studentId))
      .where(and(eq(enrollments.sectionId, a.sectionId), eq(enrollments.status, "ACTIVE"))).orderBy(asc(enrollments.rollNumber));
    return rows;
  }

  @RequirePermission("teaching:write")
  @Post("teaching-assignments")
  async createAssignment(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(TaCreate)) b: z.infer<typeof TaCreate>) {
    if (b.responsibility === "SUBJECT_TEACHER" && !b.subjectId) throw badRequest("A subject teacher assignment needs a subject");
    const lk = await this.lookups.load(ctx.schoolId);
    const sec = lk.section.get(b.sectionId);
    if (!sec) throw notFound("Section");
    return this.db.transaction(async (tx) => {
      const [a] = await tx.insert(teachingAssignments).values({ id: newId("ta"), schoolId: ctx.schoolId, academicYearId: sec.academicYearId, ...b }).returning();
      await this.audit.record(tx, ctx, "CREATE", "teaching_assignment", a.id, `Assigned ${b.staffId} as ${b.responsibility} to ${b.sectionId}${b.subjectId ? ` (${b.subjectId})` : ""}`);
      return compact(clean(a));
    });
  }

  @RequirePermission("teaching:write")
  @Patch("teaching-assignments/:id")
  async patchAssignment(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(TaPatch)) b: z.infer<typeof TaPatch>) {
    return this.db.transaction(async (tx) => {
      const [a] = await tx.update(teachingAssignments).set(b).where(and(eq(teachingAssignments.id, id), eq(teachingAssignments.schoolId, ctx.schoolId))).returning();
      if (!a) throw notFound("Teaching assignment");
      await this.audit.record(tx, ctx, b.status === "INACTIVE" ? "ARCHIVE" : "UPDATE", "teaching_assignment", id, `Set assignment ${id} to ${b.status}`);
      return compact(clean(a));
    });
  }
}

export const leaveOut = (l: typeof leaveRequests.$inferSelect) => ({
  id: l.id, staffId: l.staffId, from: l.fromDate, to: l.toDate, kind: l.kind, reason: l.reason, status: l.status,
});
