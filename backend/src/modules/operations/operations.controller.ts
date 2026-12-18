/**
 * Dashboard summary, library, transport, audit log and health.
 */
import { Controller, Get, Inject, Query } from "@nestjs/common";
import { and, asc, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { Ctx, Public, type RequestCtx, RequirePermission } from "../../common/context";
import { ZodPipe } from "../../common/errors";
import { LookupsService } from "../../common/lookups.service";
import { ScopeService } from "../../common/scope.service";
import { zPage } from "../../common/validation";
import { DB, type Db } from "../../database/db";
import {
  admissions, approvals, auditEvents, bookCopies, bookIssues, books, loans, enrollments, leaveRequests, sections, staff, students, transportRoutes,
} from "../../database/schema";
import { dailySeries } from "../attendance/attendance.controller";
import { todayIn } from "../../common/util";

const AuditQuery = z.object({ ...zPage });

@Controller()
export class OperationsController {
  constructor(@Inject(DB) private readonly db: Db, private readonly lookups: LookupsService, private readonly scope: ScopeService) {}

  @Public()
  @Get("health")
  async health() {
    await this.db.execute(sql`select 1`);
    return { status: "ok", time: new Date().toISOString() };
  }

  @RequirePermission("dashboard:read")
  @Get("dashboard/summary")
  async summary(@Ctx() ctx: RequestCtx) {
    const sid = ctx.schoolId;
    const today = todayIn();
    const [st, stf, secCount, pending, inquiries, enr, daily, lk, onLeave] = await Promise.all([
      this.db.select({ gender: students.gender, n: count() }).from(students).where(and(eq(students.schoolId, sid), eq(students.status, "ACTIVE"))).groupBy(students.gender),
      this.db.select({ canTeach: staff.canTeach, n: count() }).from(staff).where(and(eq(staff.schoolId, sid), eq(staff.status, "ACTIVE"))).groupBy(staff.canTeach),
      this.db.select({ n: count() }).from(sections).where(and(eq(sections.schoolId, sid), eq(sections.status, "ACTIVE"))),
      this.db.select({ n: count() }).from(approvals).where(and(eq(approvals.schoolId, sid), eq(approvals.status, "PENDING"))),
      this.db.select({ n: count() }).from(admissions).where(and(eq(admissions.schoolId, sid), eq(admissions.stage, "INQUIRY"))),
      this.db.select({ gradeId: enrollments.gradeId, gender: students.gender, n: count() }).from(enrollments).innerJoin(students, eq(students.id, enrollments.studentId))
        .where(and(eq(enrollments.schoolId, sid), eq(enrollments.status, "ACTIVE"))).groupBy(enrollments.gradeId, students.gender),
      dailySeries(this.db, sid),
      this.lookups.load(sid),
      this.db.select({ n: sql<string>`count(distinct ${leaveRequests.staffId})` }).from(leaveRequests)
        .where(and(eq(leaveRequests.schoolId, sid), eq(leaveRequests.status, "APPROVED"), sql`${leaveRequests.fromDate} <= ${today}`, sql`${leaveRequests.toDate} >= ${today}`)),
    ]);
    const last = daily.at(-1);
    const g = (x: "M" | "F") => Number(st.find((r) => r.gender === x)?.n ?? 0);
    const totalStaff = stf.reduce((a, r) => a + Number(r.n), 0);
    const grades = [...lk.grade.values()].filter((x) => x.academicYearId === lk.currentYearId).sort((a, b) => a.displayOrder - b.displayOrder);
    const cnt = (gradeId: string, gender: "M" | "F") => Number(enr.find((r) => r.gradeId === gradeId && r.gender === gender)?.n ?? 0);
    return {
      students: g("M") + g("F"), boys: g("M"), girls: g("F"),
      staff: totalStaff, teachers: Number(stf.find((r) => r.canTeach)?.n ?? 0),
      sections: Number(secCount[0]?.n ?? 0),
      /** null when no attendance has been marked today yet */
      attendanceToday: last?.date === today ? last.present : null, staffAttendanceToday: last?.date === today ? last.staff : null,
      staffOnLeaveToday: Number(onLeave[0]?.n ?? 0),
      pendingApprovals: Number(pending[0]?.n ?? 0), newInquiries: Number(inquiries[0]?.n ?? 0),
      gradeStrength: grades.map((x) => ({ grade: x.name.replace("Class ", "").replace("Jr. KG", "Jr KG").replace("Sr. KG", "Sr KG"), boys: cnt(x.id, "M"), girls: cnt(x.id, "F") })),
      daily,
    };
  }

  @RequirePermission("library:read")
  @Get("library/books")
  async books(@Ctx() ctx: RequestCtx) {
    const [rows, copies] = await Promise.all([
      this.db.select().from(books).where(eq(books.schoolId, ctx.schoolId)).orderBy(asc(books.title)),
      this.db.select({ bookId: bookCopies.bookId, condition: bookCopies.condition, open: loans.id }).from(bookCopies)
        .leftJoin(loans, and(eq(loans.copyId, bookCopies.id), isNull(loans.returnedOn))).where(eq(bookCopies.schoolId, ctx.schoolId)),
    ]);
    // Availability is derived from physical copies and open loans, never from a stored counter (SRS LIB-01).
    return rows.map(({ schoolId: _s, ...b }) => {
      const mine = copies.filter((c) => c.bookId === b.id && c.condition !== "WITHDRAWN" && c.condition !== "LOST");
      return mine.length ? { ...b, copies: mine.length, available: mine.filter((c) => c.condition === "GOOD" && !c.open).length } : b;
    });
  }

  /** Issued books. Students see only their own issues. */
  @RequirePermission("library:read")
  @Get("library/issues")
  async issues(@Ctx() ctx: RequestCtx) {
    const only = this.scope.studentIds(ctx);
    const [lk, rows, ln] = await Promise.all([
      this.lookups.load(ctx.schoolId),
      this.db.select({ i: bookIssues, book: books.title, student: students.fullName, sectionId: enrollments.sectionId }).from(bookIssues)
      .innerJoin(books, eq(books.id, bookIssues.bookId)).innerJoin(students, eq(students.id, bookIssues.studentId))
      .leftJoin(enrollments, and(eq(enrollments.studentId, bookIssues.studentId), eq(enrollments.status, "ACTIVE")))
      .where(and(eq(bookIssues.schoolId, ctx.schoolId), only ? inArray(bookIssues.studentId, only.length ? only : ["-"]) : undefined))
      .orderBy(desc(bookIssues.issuedOn)),
      // Loans of physical copies (issued from the Library page) plus any older register entries.
      this.db.select({ l: loans, book: books.title, bookId: books.id, acc: bookCopies.accessionNo, student: students.fullName, sectionId: enrollments.sectionId }).from(loans)
      .innerJoin(bookCopies, eq(bookCopies.id, loans.copyId)).innerJoin(books, eq(books.id, bookCopies.bookId)).innerJoin(students, eq(students.id, loans.studentId))
      .leftJoin(enrollments, and(eq(enrollments.studentId, loans.studentId), eq(enrollments.status, "ACTIVE")))
      .where(and(eq(loans.schoolId, ctx.schoolId), only ? inArray(loans.studentId, only.length ? only : ["-"]) : undefined))
      .orderBy(desc(loans.issuedOn)),
    ]);
    return [
      ...ln.map(({ l, book, bookId, acc, student, sectionId }) => ({
        id: l.id, bookId, studentId: l.studentId, issuedOn: l.issuedOn, dueOn: l.dueOn, ...(l.returnedOn ? { returnedOn: l.returnedOn } : {}),
        book, student, className: lk.label(sectionId), accessionNo: acc,
      })),
      ...rows.map(({ i, book, student, sectionId }) => {
        const { schoolId: _s, returnedOn, ...rest } = i;
        return { ...rest, ...(returnedOn ? { returnedOn } : {}), book, student, className: lk.label(sectionId) };
      }),
    ];
  }

  @RequirePermission("transport:read")
  @Get("transport/routes")
  async routes(@Ctx() ctx: RequestCtx) {
    const rows = await this.db.select().from(transportRoutes).where(eq(transportRoutes.schoolId, ctx.schoolId)).orderBy(asc(transportRoutes.id));
    return rows.map(({ schoolId: _s, ...r }) => r);
  }

  /** Audit trail, newest first. Defaults to the latest 200 events. */
  @RequirePermission("audit:read")
  @Get("audit-events")
  async audit(@Ctx() ctx: RequestCtx, @Query(new ZodPipe(AuditQuery)) q: z.infer<typeof AuditQuery>) {
    const pageSize = Math.min(q.pageSize ?? 200, 1000), page = q.page ?? 1;
    const rows = await this.db.select().from(auditEvents).where(eq(auditEvents.schoolId, ctx.schoolId))
      .orderBy(desc(auditEvents.at), desc(auditEvents.id)).limit(pageSize).offset((page - 1) * pageSize);
    return rows.map((a) => ({ id: a.id, at: a.at.toISOString(), actor: a.actor, action: a.action, entity: a.entity, summary: a.summary, ip: a.ip ?? "" }));
  }
}
