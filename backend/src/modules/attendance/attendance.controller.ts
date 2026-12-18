import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { AuditService } from "../../common/audit.service";
import { Ctx, type RequestCtx, RequirePermission } from "../../common/context";
import { badRequest, notFound, ZodPipe } from "../../common/errors";
import { LookupsService } from "../../common/lookups.service";
import { ScopeService } from "../../common/scope.service";
import { attendancePct, round1, todayIn } from "../../common/util";
import { zDate } from "../../common/validation";
import { DB, type Db } from "../../database/db";
import { academicYears, attendanceEntries, enrollments, staffAttendance, students } from "../../database/schema";
import { StudentsService } from "../students/students.service";

/** Half day is no longer offered (client guidelines); old half-day entries still count in past reports. */
const zMark = z.enum(["P", "A", "L"]);
const RosterQuery = z.object({ date: zDate });
const SaveBody = z.object({ date: zDate, marks: z.record(z.string().min(1).max(80), zMark) }).strict();

@Controller("attendance")
export class AttendanceController {
  constructor(
    @Inject(DB) private readonly db: Db, private readonly audit: AuditService, private readonly scope: ScopeService,
    private readonly lookups: LookupsService, private readonly students: StudentsService,
  ) {}

  private async activeRoster(sectionId: string) {
    return this.db.select({ studentId: students.id, fullName: students.fullName, rollNumber: enrollments.rollNumber, gender: students.gender, admissionNumber: students.admissionNumber })
      .from(enrollments).innerJoin(students, eq(students.id, enrollments.studentId))
      .where(and(eq(enrollments.sectionId, sectionId), eq(enrollments.status, "ACTIVE"))).orderBy(asc(enrollments.rollNumber));
  }

  /** Roll-call sheet for a section and date. Unmarked students default to present. */
  @RequirePermission("attendance:write")
  @Get("sections/:sectionId")
  async roster(@Ctx() ctx: RequestCtx, @Param("sectionId") sectionId: string, @Query(new ZodPipe(RosterQuery)) q: z.infer<typeof RosterQuery>) {
    const lk = await this.lookups.load(ctx.schoolId);
    if (!lk.section.has(sectionId)) throw notFound("Section");
    await this.scope.assertSection(ctx, sectionId);
    const inSection = this.db.select({ id: enrollments.studentId }).from(enrollments).where(and(eq(enrollments.sectionId, sectionId), eq(enrollments.status, "ACTIVE")));
    const [roster, rates, saved] = await Promise.all([
      this.activeRoster(sectionId),
      this.students.attendanceCounts(ctx.schoolId, inSection),
      this.db.select({ studentId: attendanceEntries.studentId, mark: attendanceEntries.mark }).from(attendanceEntries)
        .where(and(eq(attendanceEntries.schoolId, ctx.schoolId), eq(attendanceEntries.sectionId, sectionId), eq(attendanceEntries.date, q.date))),
    ]);
    const markOf = new Map(saved.map((s) => [s.studentId, s.mark]));
    return {
      rows: roster.map((r) => ({ ...r, mark: markOf.get(r.studentId) === "H" ? "P" : markOf.get(r.studentId) ?? "P", rate: rates.get(r.studentId) ?? 100, marked: rates.has(r.studentId) })),
      saved: saved.length > 0,
    };
  }

  /** Saves (or corrects) a section's attendance for one day. */
  @RequirePermission("attendance:write")
  @Post("sections/:sectionId")
  @HttpCode(200)
  async save(@Ctx() ctx: RequestCtx, @Param("sectionId") sectionId: string, @Body(new ZodPipe(SaveBody)) b: z.infer<typeof SaveBody>) {
    const lk = await this.lookups.load(ctx.schoolId);
    const sec = lk.section.get(sectionId);
    if (!sec) throw notFound("Section");
    await this.scope.assertSection(ctx, sectionId);
    if (b.date > todayIn()) throw badRequest("Attendance cannot be marked for a future date");
    const [year] = await this.db.select().from(academicYears).where(eq(academicYears.id, sec.academicYearId));
    if (b.date < year.startDate || b.date > year.endDate) throw badRequest("Date is outside the academic year");
    const roster = new Set((await this.activeRoster(sectionId)).map((r) => r.studentId));
    const unknown = Object.keys(b.marks).filter((id) => !roster.has(id));
    if (unknown.length) throw badRequest(`${unknown.length} student(s) are not enrolled in this section`);
    const entries = Object.entries(b.marks).map(([studentId, mark]) => ({ schoolId: ctx.schoolId, studentId, sectionId, date: b.date, mark, recordedBy: ctx.userId }));
    if (!entries.length) throw badRequest("No marks to save");

    await this.db.transaction(async (tx) => {
      await tx.insert(attendanceEntries).values(entries).onConflictDoUpdate({
        target: [attendanceEntries.studentId, attendanceEntries.date],
        set: { mark: sql`excluded.mark`, sectionId: sql`excluded.section_id`, recordedBy: sql`excluded.recorded_by`, recordedAt: sql`now()` },
      });
      const absent = entries.filter((e) => e.mark === "A").length;
      await this.audit.record(tx, ctx, "UPDATE", "attendance", `${sectionId}:${b.date}`, `Marked attendance for ${lk.label(sectionId)} on ${b.date} (${entries.length} students, ${absent} absent)`);
    });
    return { ok: true };
  }

  /** School-wide daily series, per-section averages and the below-75% list. */
  @RequirePermission("attendance:overview")
  @Get("overview")
  async overview(@Ctx() ctx: RequestCtx) {
    const sid = ctx.schoolId;
    const lastMarked = this.db.select({ d: sql`max(${attendanceEntries.date})` }).from(attendanceEntries).where(eq(attendanceEntries.schoolId, sid));
    const [daily, lk, rows, presentOnLast] = await Promise.all([
      dailySeries(this.db, sid), this.lookups.load(sid), this.students.rows(sid),
      this.db.select({ sectionId: attendanceEntries.sectionId, n: sql<string>`count(*) filter (where ${attendanceEntries.mark} in ('P','L','H'))` })
        .from(attendanceEntries).where(and(eq(attendanceEntries.schoolId, sid), inArray(attendanceEntries.date, lastMarked))).groupBy(attendanceEntries.sectionId),
    ]);
    const todayBy = new Map(presentOnLast.map((r) => [r.sectionId, Number(r.n)]));

    const active = rows.filter((r) => r.status === "ACTIVE" && r.enrollment?.status === "ACTIVE");
    const bySection = [...lk.section.values()]
      .sort((a, b) => (lk.grade.get(a.gradeId)!.displayOrder - lk.grade.get(b.gradeId)!.displayOrder) || a.name.localeCompare(b.name))
      .map((s) => {
        const mine = active.filter((r) => r.enrollment!.sectionId === s.id);
        const marked = mine.filter((r) => r.attendanceMarked);
        const avg = marked.length ? marked.reduce((a, r) => a + r.attendancePct, 0) / marked.length : 0;
        return { sectionId: s.id, label: lk.label(s.id), strength: mine.length, marked: marked.length, avg: round1(avg), today: todayBy.get(s.id) ?? 0, below75: marked.filter((r) => r.attendancePct < 75).length };
      });
    const below75 = active.filter((r) => r.attendancePct < 75).sort((a, b) => a.attendancePct - b.attendancePct);
    return { daily, bySection, below75 };
  }
}

/** Last 30 marked days: % of students and % of staff present (late counts present, half-day counts half). */
export async function dailySeries(db: Db, schoolId: string) {
  const [stu, stf] = await Promise.all([
    db.select({ date: attendanceEntries.date, p: sql<string>`count(*) filter (where ${attendanceEntries.mark} in ('P','L'))`, h: sql<string>`count(*) filter (where ${attendanceEntries.mark} = 'H')`, n: sql<string>`count(*)` })
      .from(attendanceEntries).where(eq(attendanceEntries.schoolId, schoolId)).groupBy(attendanceEntries.date).orderBy(desc(attendanceEntries.date)).limit(30),
    db.select({ date: staffAttendance.date, p: sql<string>`count(*) filter (where ${staffAttendance.mark} in ('P','L'))`, h: sql<string>`count(*) filter (where ${staffAttendance.mark} = 'H')`, n: sql<string>`count(*)` })
      .from(staffAttendance).where(eq(staffAttendance.schoolId, schoolId)).groupBy(staffAttendance.date).orderBy(desc(staffAttendance.date)).limit(30),
  ]);
  const staffBy = new Map(stf.map((d) => [d.date, attendancePct(+d.p, 0, +d.h, +d.n)]));
  return stu.reverse().map((d) => ({ date: d.date, present: attendancePct(+d.p, 0, +d.h, +d.n), staff: staffBy.get(d.date) ?? 0 }));
}
