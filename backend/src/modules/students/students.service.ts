import { marksBarred, stageForGradeName } from "../../common/stages";
import { Inject, Injectable } from "@nestjs/common";
import { and, asc, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { AuditService } from "../../common/audit.service";
import type { RequestCtx } from "../../common/context";
import { badRequest, conflict, notFound } from "../../common/errors";
import { LookupsService } from "../../common/lookups.service";
import { ScopeService } from "../../common/scope.service";
import { attendancePct, newId, pageOf, round1, todayIn } from "../../common/util";
import { clean, compact } from "../../common/validation";
import { CountersService } from "../../common/counters.service";
import { DB, type Db, type Tx } from "../../database/db";
import {
  academicYears, attendanceEntries, enrollments, examMarks, exams, feeInvoices, guardians, homework, homeworkSubmissions,
  payments, sections, studentGuardians, students, timetableSlots,
} from "../../database/schema";

type StudentRec = typeof students.$inferSelect;
type EnrollmentRec = typeof enrollments.$inferSelect;
type Relationship = (typeof studentGuardians.$inferSelect)["relationship"];

export interface StudentFilter { q?: string; gradeId?: string; sectionId?: string; status?: "ACTIVE" | "INACTIVE"; page?: number; pageSize?: number }

/** Student fields as the frontend expects them. Category/religion are not stored (SRS 3.3). */
export const studentOut = (s: StudentRec) => ({
  id: s.id, fullName: s.fullName, admissionNumber: s.admissionNumber, dateOfBirth: s.dateOfBirth ?? "", status: s.status,
  gender: s.gender, bloodGroup: s.bloodGroup ?? "—", category: "—", religion: "—", address: s.address ?? "—", city: s.city ?? "—",
  admissionDate: s.admissionDate,
});
export const enrollmentOut = (e: EnrollmentRec) => compact(clean(e));

@Injectable()
export class StudentsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly scope: ScopeService,
    private readonly lookups: LookupsService,
    private readonly counters: CountersService,
  ) {}

  /**
   * Student rows joined with class, primary guardian, attendance % and fee due.
   * `only` limits the rows to these student ids (scoping / single lookups).
   */
  async rows(schoolId: string, only?: string[]) {
    if (only && !only.length) return [];
    const today = todayIn();
    const byIds = <T>(col: Parameters<typeof inArray>[0]) => (only ? inArray(col, only) : undefined) as T;
    const [st, ens, links, dues, att, lk] = await Promise.all([
      this.db.select().from(students).where(and(eq(students.schoolId, schoolId), byIds(students.id))).orderBy(asc(students.id)),
      this.db.select().from(enrollments).where(and(eq(enrollments.schoolId, schoolId), byIds(enrollments.studentId))).orderBy(desc(enrollments.startDate)),
      this.db.select({ studentId: studentGuardians.studentId, relationship: studentGuardians.relationship, isPrimary: studentGuardians.isPrimary, name: guardians.fullName, phone: guardians.phone })
        .from(studentGuardians).innerJoin(guardians, eq(guardians.id, studentGuardians.guardianId))
        .where(and(eq(studentGuardians.schoolId, schoolId), eq(studentGuardians.status, "ACTIVE"), byIds(studentGuardians.studentId))),
      this.db.select({ studentId: feeInvoices.studentId, due: sql<string>`sum(greatest(0, ${feeInvoices.amount} - ${feeInvoices.concession} - ${feeInvoices.paid}))` })
        .from(feeInvoices).where(and(eq(feeInvoices.schoolId, schoolId), lte(feeInvoices.dueDate, today), byIds(feeInvoices.studentId))).groupBy(feeInvoices.studentId),
      this.attendanceCounts(schoolId, only),
      this.lookups.load(schoolId),
    ]);
    const enrollmentOf = new Map<string, EnrollmentRec>();
    for (const e of ens) {
      const cur = enrollmentOf.get(e.studentId);
      if (!cur || (e.status === "ACTIVE" && cur.status !== "ACTIVE")) enrollmentOf.set(e.studentId, e);
    }
    const guardianOf = new Map<string, (typeof links)[number]>();
    for (const l of links) if (l.isPrimary || !guardianOf.has(l.studentId)) guardianOf.set(l.studentId, l);
    const dueOf = new Map(dues.map((d) => [d.studentId, Number(d.due)]));

    return st.map((s) => {
      const e = enrollmentOf.get(s.id);
      const sec = e ? lk.section.get(e.sectionId) : undefined;
      const g = guardianOf.get(s.id);
      return {
        ...studentOut(s),
        enrollment: e ? enrollmentOut(e) : undefined,
        className: e ? lk.label(e.sectionId) : "—",
        gradeName: sec ? lk.grade.get(sec.gradeId)?.name ?? "—" : "—",
        sectionName: sec?.name ?? "—",
        primaryGuardian: g ? { name: g.name, phone: g.phone ?? undefined, relationship: g.relationship } : undefined,
        attendancePct: att.get(s.id) ?? 100,
        feeDue: dueOf.get(s.id) ?? 0,
      };
    });
  }

  /** Attendance % per student over the current academic year. */
  async attendanceCounts(schoolId: string, only?: string[]) {
    const rows = await this.db.select({
      studentId: attendanceEntries.studentId,
      p: sql<string>`count(*) filter (where ${attendanceEntries.mark} = 'P')`,
      l: sql<string>`count(*) filter (where ${attendanceEntries.mark} = 'L')`,
      h: sql<string>`count(*) filter (where ${attendanceEntries.mark} = 'H')`,
      n: sql<string>`count(*)`,
    }).from(attendanceEntries)
      .innerJoin(academicYears, and(eq(academicYears.schoolId, attendanceEntries.schoolId), eq(academicYears.isCurrent, true)))
      .where(and(eq(attendanceEntries.schoolId, schoolId), sql`${attendanceEntries.date} between ${academicYears.startDate} and ${academicYears.endDate}`,
        only ? inArray(attendanceEntries.studentId, only) : undefined))
      .groupBy(attendanceEntries.studentId);
    return new Map(rows.map((r) => [r.studentId, attendancePct(+r.p, +r.l, +r.h, +r.n)]));
  }

  async list(ctx: RequestCtx, f: StudentFilter) {
    let only = this.scope.studentIds(ctx) ?? undefined;
    const secs = await this.scope.sectionIds(ctx);
    if (ctx.role === "TEACHER" && secs) {
      only = (await this.db.selectDistinct({ id: enrollments.studentId }).from(enrollments)
        .where(and(eq(enrollments.schoolId, ctx.schoolId), eq(enrollments.status, "ACTIVE"), inArray(enrollments.sectionId, secs.length ? secs : ["-"])))).map((r) => r.id);
    }
    let rows = await this.rows(ctx.schoolId, only);
    const q = f.q?.toLowerCase().trim();
    if (q) rows = rows.filter((r) => r.fullName.toLowerCase().includes(q) || r.admissionNumber.toLowerCase().includes(q) || r.primaryGuardian?.name.toLowerCase().includes(q));
    if (f.gradeId) rows = rows.filter((r) => r.enrollment?.gradeId === f.gradeId);
    if (f.sectionId) rows = rows.filter((r) => r.enrollment?.sectionId === f.sectionId);
    if (f.status) rows = rows.filter((r) => r.status === f.status);
    return pageOf(rows, f.page, f.pageSize);
  }

  async row(schoolId: string, id: string) {
    const [r] = await this.rows(schoolId, [id]);
    if (!r) throw notFound("Student");
    return r;
  }

  /** Full student profile: guardians, enrollments, fees, results, attendance, homework, timetable. */
  async profile(ctx: RequestCtx, id: string) {
    const sid = ctx.schoolId;
    await this.scope.assertStudent(ctx, id);
    const base = await this.row(sid, id);
    const lk = await this.lookups.load(sid);
    const active = base.enrollment?.status === "ACTIVE" ? base.enrollment : undefined;

    const [gs, ens, years, inv, pays, published, days, hw, tt] = await Promise.all([
      this.db.select({ link: studentGuardians, guardian: guardians }).from(studentGuardians)
        .innerJoin(guardians, eq(guardians.id, studentGuardians.guardianId))
        .where(and(eq(studentGuardians.schoolId, sid), eq(studentGuardians.studentId, id))),
      this.db.select().from(enrollments).where(and(eq(enrollments.schoolId, sid), eq(enrollments.studentId, id))).orderBy(desc(enrollments.startDate)),
      this.db.select({ id: academicYears.id, label: academicYears.label }).from(academicYears).where(eq(academicYears.schoolId, sid)),
      this.db.select().from(feeInvoices).where(and(eq(feeInvoices.schoolId, sid), eq(feeInvoices.studentId, id))).orderBy(asc(feeInvoices.dueDate)),
      this.db.select().from(payments).where(and(eq(payments.schoolId, sid), eq(payments.studentId, id))).orderBy(desc(payments.date)),
      this.db.select().from(exams).where(and(eq(exams.schoolId, sid), eq(exams.status, "PUBLISHED"))).orderBy(asc(exams.startDate)),
      this.db.select({ date: attendanceEntries.date, mark: attendanceEntries.mark }).from(attendanceEntries)
        .where(and(eq(attendanceEntries.schoolId, sid), eq(attendanceEntries.studentId, id))).orderBy(desc(attendanceEntries.date)).limit(60),
      active ? this.db.select().from(homework).where(and(eq(homework.schoolId, sid), eq(homework.sectionId, active.sectionId))).orderBy(desc(homework.assignedOn)) : [],
      active ? this.db.select().from(timetableSlots).where(and(eq(timetableSlots.schoolId, sid), eq(timetableSlots.sectionId, active.sectionId))) : [],
    ]);
    const marks = published.length
      ? await this.db.select().from(examMarks).where(and(eq(examMarks.schoolId, sid), eq(examMarks.studentId, id), inArray(examMarks.examId, published.map((e) => e.id))))
      : [];
    const hwCounts = await this.homeworkCounts(hw.map((h) => h.id));
    const yearLabel = new Map(years.map((y) => [y.id, y.label]));

    const stageBarred = !!active && marksBarred(stageForGradeName(lk.grade.get(active.gradeId)?.name));
    const results = (stageBarred ? [] : published).map((ex) => {
      const rows = marks.filter((m) => m.examId === ex.id);
      const total = rows.reduce((a, m) => a + (m.obtained ?? 0), 0), max = rows.reduce((a, m) => a + m.max, 0);
      return {
        exam: examOut(ex),
        subjects: rows.map((m) => ({ subject: lk.subject.get(m.subjectId)?.name ?? m.subjectId, obtained: m.obtained, max: m.max })),
        total, max, pct: max ? round1((100 * total) / max) : 0,
      };
    }).filter((r) => r.subjects.length);

    return {
      ...base,
      guardians: gs.map(({ link, guardian }) => ({ ...clean(link), guardian: compact(clean(guardian)) })),
      enrollments: ens.map((e) => ({ ...enrollmentOut(e), label: lk.label(e.sectionId), year: yearLabel.get(e.academicYearId) ?? "" })),
      invoices: inv.map((i) => invoiceOut(i)),
      payments: pays.map(paymentOut),
      results,
      attendanceDays: days.reverse(),
      homework: hw.map((h) => ({ ...homeworkOut(h, hwCounts.get(h.id)), subject: lk.subject.get(h.subjectId)?.name ?? "" })),
      timetable: tt.map((t) => ({ sectionId: t.sectionId, day: t.day, period: t.period, subjectId: t.subjectId, staffId: t.staffId ?? "", subject: lk.subject.get(t.subjectId)?.name ?? "", teacher: t.staffId ? lk.staffName.get(t.staffId) : undefined })),
    };
  }

  /** submitted / total per homework item (total = active enrollments of the section). */
  async homeworkCounts(ids: string[]) {
    const out = new Map<string, { submitted: number; total: number }>();
    if (!ids.length) return out;
    const subs = await this.db.select({ id: homeworkSubmissions.homeworkId, n: sql<string>`count(*)` }).from(homeworkSubmissions)
      .where(inArray(homeworkSubmissions.homeworkId, ids)).groupBy(homeworkSubmissions.homeworkId);
    const sub = new Map(subs.map((s) => [s.id, Number(s.n)]));
    // Count active enrollments per section with a join (an unqualified column in a correlated subquery
    // resolved to the inner table and counted the whole school).
    const hw = await this.db.select({ id: homework.id, sectionId: homework.sectionId }).from(homework).where(inArray(homework.id, ids));
    const secIds = [...new Set(hw.map((h) => h.sectionId))];
    const sizes = secIds.length ? await this.db.select({ sectionId: enrollments.sectionId, n: sql<string>`count(*)` }).from(enrollments)
      .where(and(inArray(enrollments.sectionId, secIds), eq(enrollments.status, "ACTIVE"))).groupBy(enrollments.sectionId) : [];
    const size = new Map(sizes.map((s) => [s.sectionId, Number(s.n)]));
    for (const h of hw) out.set(h.id, { submitted: sub.get(h.id) ?? 0, total: size.get(h.sectionId) ?? 0 });
    return out;
  }

  /** Admission: student + guardian + link + enrollment in one transaction. */
  async create(ctx: RequestCtx, input: { fullName: string; admissionNumber: string; dateOfBirth?: string; gender: "M" | "F"; sectionId: string; guardianName: string; guardianPhone: string; relationship: Relationship }) {
    const [sec] = await this.db.select().from(sections).where(and(eq(sections.id, input.sectionId), eq(sections.schoolId, ctx.schoolId)));
    if (!sec || sec.status !== "ACTIVE") throw badRequest("Choose an active section");
    const [year] = await this.db.select().from(academicYears).where(eq(academicYears.id, sec.academicYearId));
    const [dup] = await this.db.select({ id: students.id }).from(students)
      .where(and(eq(students.schoolId, ctx.schoolId), sql`lower(${students.admissionNumber}) = ${input.admissionNumber.toLowerCase()}`));
    if (dup) throw conflict("Admission number already exists in this school");
    const today = todayIn();
    const startDate = today < year.startDate ? year.startDate : today > year.endDate ? year.endDate : today;

    const id = await this.db.transaction(async (tx) => {
      const studentId = newId("stu");
      await tx.insert(students).values({
        id: studentId, schoolId: ctx.schoolId, fullName: input.fullName, admissionNumber: input.admissionNumber,
        dateOfBirth: input.dateOfBirth || null, gender: input.gender, admissionDate: today, status: "ACTIVE",
      });
      const guardianId = newId("gu");
      await tx.insert(guardians).values({ id: guardianId, schoolId: ctx.schoolId, fullName: input.guardianName, phone: input.guardianPhone });
      await tx.insert(studentGuardians).values({ schoolId: ctx.schoolId, studentId, guardianId, relationship: input.relationship, isPrimary: true });
      await this.openEnrollment(tx, ctx, studentId, sec, year, startDate);
      await this.audit.record(tx, ctx, "CREATE", "student", studentId, `Admitted student ${studentId} into ${sec.id}`);
      return studentId;
    });
    return this.row(ctx.schoolId, id);
  }

  private async openEnrollment(tx: Tx, ctx: RequestCtx, studentId: string, sec: typeof sections.$inferSelect, year: typeof academicYears.$inferSelect, startDate: string) {
    const n = await this.counters.next(tx, ctx.schoolId, `enrollment:${year.id}`);
    const yy = year.label.slice(2, 4);
    const [{ roll }] = await tx.select({ roll: sql<number>`coalesce(max(${enrollments.rollNumber}), 0) + 1` }).from(enrollments).where(eq(enrollments.sectionId, sec.id));
    const [e] = await tx.insert(enrollments).values({
      id: newId("enr"), schoolId: ctx.schoolId, studentId, academicYearId: year.id, gradeId: sec.gradeId, sectionId: sec.id,
      enrollmentNumber: `EN${yy}-${String(n).padStart(4, "0")}`, rollNumber: Number(roll), startDate, status: "ACTIVE",
    }).returning();
    return e;
  }

  /**
   * New enrollment for a student. If the student already has an ACTIVE one it
   * is closed (COMPLETED) the day before, atomically — a section transfer.
   */
  async enroll(ctx: RequestCtx, studentId: string, sectionId: string, startDate?: string) {
    const [st] = await this.db.select().from(students).where(and(eq(students.id, studentId), eq(students.schoolId, ctx.schoolId)));
    if (!st) throw notFound("Student");
    const [sec] = await this.db.select().from(sections).where(and(eq(sections.id, sectionId), eq(sections.schoolId, ctx.schoolId)));
    if (!sec || sec.status !== "ACTIVE") throw badRequest("Choose an active section");
    const [year] = await this.db.select().from(academicYears).where(eq(academicYears.id, sec.academicYearId));
    const start = startDate ?? todayIn();
    return this.db.transaction(async (tx) => {
      const [cur] = await tx.select().from(enrollments).where(and(eq(enrollments.studentId, studentId), eq(enrollments.status, "ACTIVE"))).for("update");
      if (cur) {
        if (cur.sectionId === sectionId) throw conflict("The student is already enrolled in this section");
        if (start <= cur.startDate) throw badRequest("A transfer must start after the current enrollment started");
        const end = new Date(start + "T00:00:00Z"); end.setUTCDate(end.getUTCDate() - 1);
        await tx.update(enrollments).set({ status: "COMPLETED", endDate: end.toISOString().slice(0, 10) }).where(eq(enrollments.id, cur.id));
      }
      const e = await this.openEnrollment(tx, ctx, studentId, sec, year, start);
      await this.audit.record(tx, ctx, cur ? "UPDATE" : "CREATE", "enrollment", e.id, cur ? `Transferred ${studentId} from ${cur.sectionId} to ${sec.id}` : `Enrolled ${studentId} into ${sec.id}`);
      return enrollmentOut(e);
    });
  }

  async closeEnrollment(ctx: RequestCtx, studentId: string, enrollmentId: string, status: "COMPLETED" | "WITHDRAWN", endDate?: string) {
    return this.db.transaction(async (tx) => {
      const [e] = await tx.update(enrollments).set({ status, endDate: endDate ?? todayIn() })
        .where(and(eq(enrollments.id, enrollmentId), eq(enrollments.studentId, studentId), eq(enrollments.schoolId, ctx.schoolId), eq(enrollments.status, "ACTIVE")))
        .returning();
      if (!e) throw notFound("Active enrollment");
      await this.audit.record(tx, ctx, "UPDATE", "enrollment", e.id, `Closed enrollment ${e.id} as ${status}`);
      return enrollmentOut(e);
    });
  }

  async update(ctx: RequestCtx, id: string, patch: Partial<Pick<StudentRec, "fullName" | "dateOfBirth" | "gender" | "bloodGroup" | "address" | "city" | "status">>) {
    await this.db.transaction(async (tx) => {
      const [s] = await tx.update(students).set(patch).where(and(eq(students.id, id), eq(students.schoolId, ctx.schoolId))).returning({ id: students.id });
      if (!s) throw notFound("Student");
      await this.audit.record(tx, ctx, patch.status === "INACTIVE" ? "ARCHIVE" : "UPDATE", "student", id, `Updated student ${id} (${Object.keys(patch).join(", ")})`);
    });
    return this.row(ctx.schoolId, id);
  }

  async addGuardian(ctx: RequestCtx, studentId: string, b: { guardianId?: string; fullName?: string; phone?: string; email?: string; occupation?: string; relationship: Relationship; isPrimary?: boolean }) {
    const [st] = await this.db.select({ id: students.id }).from(students).where(and(eq(students.id, studentId), eq(students.schoolId, ctx.schoolId)));
    if (!st) throw notFound("Student");
    return this.db.transaction(async (tx) => {
      let guardianId = b.guardianId;
      if (guardianId) {
        const [g] = await tx.select({ id: guardians.id }).from(guardians).where(and(eq(guardians.id, guardianId), eq(guardians.schoolId, ctx.schoolId)));
        if (!g) throw notFound("Guardian");
      } else {
        if (!b.fullName) throw badRequest("fullName or guardianId is required");
        guardianId = newId("gu");
        await tx.insert(guardians).values({ id: guardianId, schoolId: ctx.schoolId, fullName: b.fullName, phone: b.phone, email: b.email, occupation: b.occupation });
      }
      if (b.isPrimary) await tx.update(studentGuardians).set({ isPrimary: false }).where(eq(studentGuardians.studentId, studentId));
      const [link] = await tx.insert(studentGuardians).values({ schoolId: ctx.schoolId, studentId, guardianId, relationship: b.relationship, isPrimary: !!b.isPrimary }).returning();
      await this.audit.record(tx, ctx, "CREATE", "student_guardian", `${studentId}:${guardianId}`, `Linked guardian ${guardianId} to ${studentId}`);
      const [g] = await tx.select().from(guardians).where(eq(guardians.id, guardianId));
      return { ...clean(link), guardian: compact(clean(g)) };
    });
  }

  async patchGuardianLink(ctx: RequestCtx, studentId: string, guardianId: string, b: { relationship?: Relationship; isPrimary?: boolean; status?: "ACTIVE" | "INACTIVE" }) {
    return this.db.transaction(async (tx) => {
      if (b.isPrimary) await tx.update(studentGuardians).set({ isPrimary: false }).where(eq(studentGuardians.studentId, studentId));
      const [link] = await tx.update(studentGuardians).set(b)
        .where(and(eq(studentGuardians.studentId, studentId), eq(studentGuardians.guardianId, guardianId), eq(studentGuardians.schoolId, ctx.schoolId))).returning();
      if (!link) throw notFound("Guardian link");
      await this.audit.record(tx, ctx, "UPDATE", "student_guardian", `${studentId}:${guardianId}`, `Updated guardian link ${studentId}:${guardianId}`);
      return clean(link);
    });
  }
}

/** Invoice status is derived from amounts and the due date, so PENDING turns OVERDUE without a batch job. */
export function invoiceStatus(i: Pick<typeof feeInvoices.$inferSelect, "amount" | "concession" | "paid" | "dueDate">, today = todayIn()) {
  const net = i.amount - i.concession;
  return i.paid >= net ? "PAID" as const : i.paid > 0 ? "PARTIAL" as const : i.dueDate < today ? "OVERDUE" as const : "PENDING" as const;
}
export const invoiceOut = (i: typeof feeInvoices.$inferSelect, today = todayIn()) => ({
  id: i.id, studentId: i.studentId, installment: i.installment, dueDate: i.dueDate, amount: i.amount, concession: i.concession, paid: i.paid, status: invoiceStatus(i, today),
});
export const paymentOut = (p: typeof payments.$inferSelect) => ({
  id: p.id, receiptNo: p.receiptNo, studentId: p.studentId, invoiceId: p.invoiceId, amount: p.amount, mode: p.mode, date: p.date, collectedBy: p.collectedBy,
});
export const examOut = (e: typeof exams.$inferSelect) => ({
  id: e.id, name: e.name, term: e.term, startDate: e.startDate, endDate: e.endDate, maxMarks: e.maxMarks, status: e.status,
});
export const homeworkOut = (h: typeof homework.$inferSelect, c?: { submitted: number; total: number }) => ({
  id: h.id, sectionId: h.sectionId, subjectId: h.subjectId, title: h.title, description: h.description,
  assignedOn: h.assignedOn, dueDate: h.dueDate, assignedBy: h.assignedBy, submitted: c?.submitted ?? 0, total: c?.total ?? 0,
});
