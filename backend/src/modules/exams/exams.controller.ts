import { Body, Controller, Get, Inject, Param, Patch, Post, Query } from "@nestjs/common";
import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { AuditService } from "../../common/audit.service";
import { Ctx, type RequestCtx, RequirePermission } from "../../common/context";
import { badRequest, conflict, forbidden, notFound, ZodPipe } from "../../common/errors";
import { LookupsService } from "../../common/lookups.service";
import { ScopeService } from "../../common/scope.service";
import { can } from "../../common/permissions";
import { marksBarred, stageForGradeName, stageLabel } from "../../common/stages";
import { newId, round1 } from "../../common/util";
import { zDate, zId } from "../../common/validation";
import { DB, type Db } from "../../database/db";
import { enrollments, examGrades, examMarks, exams, examSubjects, students } from "../../database/schema";
import { examOut } from "../students/students.service";

const SheetQuery = z.object({ sectionId: zId, subjectId: zId });
const ResultsQuery = z.object({ sectionId: zId });
const SaveMarks = z.object({ subjectId: zId, values: z.record(z.string().min(1).max(80), z.number().int().min(0).nullable()) }).strict();
const ExamCreate = z.object({
  name: z.string().trim().min(1).max(100), term: z.string().trim().min(1).max(30), startDate: zDate, endDate: zDate,
  maxMarks: z.number().int().min(1).max(1000), subjectIds: z.array(zId).min(1), gradeIds: z.array(zId).min(1),
}).strict();
const ExamPatch = z.object({ status: z.enum(["SCHEDULED", "ONGOING", "MARKS_ENTRY", "PUBLISHED"]) }).strict();
/** CBSE-style grade bands used by the frontend's distribution chart. */
const BANDS: [string, number][] = [["A1", 91], ["A2", 81], ["B1", 71], ["B2", 61], ["C1", 51], ["C2", 41], ["D", 33], ["E", 0]];

@Controller("exams")
export class ExamsController {
  constructor(@Inject(DB) private readonly db: Db, private readonly audit: AuditService, private readonly scope: ScopeService, private readonly lookups: LookupsService) {}

  private async exam(schoolId: string, id: string) {
    const [e] = await this.db.select().from(exams).where(and(eq(exams.id, id), eq(exams.schoolId, schoolId)));
    if (!e) throw notFound("Exam");
    return e;
  }

  /** Foundational sections have no marks sheet and no ranked result (SRS GRD-01, GRD-08). */
  private async assertMarksStage(schoolId: string, sectionId: string) {
    const lk = await this.lookups.load(schoolId);
    const sec = lk.section.get(sectionId);
    const g = sec && lk.grade.get(sec.gradeId);
    if (g && marksBarred(stageForGradeName(g.name))) throw badRequest(`${g.name} is assessed through observation, not marks: there is no marks sheet or ranked result for this class.`);
  }

  private async subjectIds(examId: string) {
    return (await this.db.select({ id: examSubjects.subjectId }).from(examSubjects).where(eq(examSubjects.examId, examId)).orderBy(asc(examSubjects.position))).map((r) => r.id);
  }

  /** Exams with marks-entry progress (entered / expected). */
  @RequirePermission("exams:read")
  @Get()
  async list(@Ctx() ctx: RequestCtx) {
    const sid = ctx.schoolId;
    const [ex, entered, subs, expected] = await Promise.all([
      this.db.select().from(exams).where(eq(exams.schoolId, sid)).orderBy(asc(exams.startDate)),
      this.db.select({ examId: examMarks.examId, n: sql<string>`count(*)` }).from(examMarks).where(and(eq(examMarks.schoolId, sid), isNotNull(examMarks.obtained))).groupBy(examMarks.examId),
      this.db.select({ examId: examSubjects.examId, n: sql<string>`count(*)` }).from(examSubjects).groupBy(examSubjects.examId),
      this.db.select({ examId: examGrades.examId, n: sql<string>`count(*)` }).from(examGrades)
        .innerJoin(enrollments, and(eq(enrollments.gradeId, examGrades.gradeId), eq(enrollments.status, "ACTIVE"))).groupBy(examGrades.examId),
    ]);
    const m = (rows: { examId: string; n: string }[]) => new Map(rows.map((r) => [r.examId, Number(r.n)]));
    const e = m(entered), s = m(subs), x = m(expected);
    return ex.map((exam) => ({ ...examOut(exam), entered: e.get(exam.id) ?? 0, expected: (x.get(exam.id) ?? 0) * (s.get(exam.id) ?? 0) }));
  }

  @RequirePermission("exams:manage")
  @Post()
  async create(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(ExamCreate)) b: z.infer<typeof ExamCreate>) {
    if (b.startDate > b.endDate) throw badRequest("Exam must end on or after its start date");
    const lk = await this.lookups.load(ctx.schoolId);
    if (!lk.currentYearId) throw badRequest("No current academic year");
    if (b.subjectIds.some((id) => !lk.subject.has(id)) || b.gradeIds.some((id) => !lk.grade.has(id))) throw badRequest("Unknown subject or grade");
    // SRS GRD-01: a marks-based exam may not be attached to a stage that is assessed observationally.
    const barred = b.gradeIds.map((id) => lk.grade.get(id)!).filter((g) => marksBarred(stageForGradeName(g.name)));
    if (barred.length) {
      throw badRequest(`${barred.map((g) => g.name).join(", ")} ${barred.length > 1 ? "are" : "is"} in the ${stageLabel(stageForGradeName(barred[0].name))} Stage, which is assessed through observation, not marks. Use the Holistic Progress Card for these classes.`);
    }
    return this.db.transaction(async (tx) => {
      const [e] = await tx.insert(exams).values({ id: newId("ex"), schoolId: ctx.schoolId, academicYearId: lk.currentYearId!, name: b.name, term: b.term, startDate: b.startDate, endDate: b.endDate, maxMarks: b.maxMarks }).returning();
      await tx.insert(examSubjects).values(b.subjectIds.map((subjectId, position) => ({ examId: e.id, subjectId, position })));
      await tx.insert(examGrades).values(b.gradeIds.map((gradeId) => ({ examId: e.id, gradeId })));
      await this.audit.record(tx, ctx, "CREATE", "exam", e.id, `Scheduled exam ${e.name}`);
      return examOut(e);
    });
  }

  /** Status changes (open marks entry, publish). Publishing locks marks. */
  @RequirePermission("exams:manage")
  @Patch(":id")
  async patch(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(ExamPatch)) b: z.infer<typeof ExamPatch>) {
    if (b.status === "PUBLISHED" && !can(ctx.role, "results:publish")) throw forbidden("You are not authorised to publish results");
    await this.exam(ctx.schoolId, id);
    return this.db.transaction(async (tx) => {
      const [e] = await tx.update(exams).set({ status: b.status }).where(eq(exams.id, id)).returning();
      await this.audit.record(tx, ctx, b.status === "PUBLISHED" ? "APPROVE" : "UPDATE", "exam", id, `Exam ${e.name} set to ${b.status}`);
      return examOut(e);
    });
  }

  /** Marks-entry sheet for one section and subject. */
  @RequirePermission("exams:read")
  @Get(":id/marks")
  async sheet(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Query(new ZodPipe(SheetQuery)) q: z.infer<typeof SheetQuery>) {
    const ex = await this.exam(ctx.schoolId, id);
    if (this.scope.isFamily(ctx)) throw forbidden();
    await this.scope.assertSection(ctx, q.sectionId);
    await this.assertMarksStage(ctx.schoolId, q.sectionId);
    const inSection = this.db.select({ id: enrollments.studentId }).from(enrollments).where(and(eq(enrollments.schoolId, ctx.schoolId), eq(enrollments.sectionId, q.sectionId), eq(enrollments.status, "ACTIVE")));
    const [roster, marks] = await Promise.all([
      this.db.select({ studentId: enrollments.studentId, rollNumber: enrollments.rollNumber, fullName: students.fullName })
      .from(enrollments).innerJoin(students, eq(students.id, enrollments.studentId))
      .where(and(eq(enrollments.schoolId, ctx.schoolId), eq(enrollments.sectionId, q.sectionId), eq(enrollments.status, "ACTIVE"))).orderBy(asc(enrollments.rollNumber)),
      this.db.select().from(examMarks).where(and(eq(examMarks.examId, id), eq(examMarks.subjectId, q.subjectId), inArray(examMarks.studentId, inSection))),
    ]);
    const by = new Map(marks.map((m) => [m.studentId, m.obtained]));
    return { exam: examOut(ex), max: ex.maxMarks, rows: roster.map((r) => ({ ...r, obtained: by.get(r.studentId) ?? null })) };
  }

  /** Saves marks for one subject. Teachers may only enter marks for sections/subjects they teach. */
  @RequirePermission("marks:write")
  @Patch(":id/marks")
  async saveMarks(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(SaveMarks)) b: z.infer<typeof SaveMarks>) {
    const ex = await this.exam(ctx.schoolId, id);
    if (ex.status === "PUBLISHED") throw conflict("Results are published; marks are locked. Ask the principal to reopen them.");
    if (ex.status === "SCHEDULED") throw conflict("Marks entry has not opened for this exam yet");
    const subs = await this.subjectIds(id);
    if (!subs.includes(b.subjectId)) throw badRequest("This subject is not part of the exam");
    const over = Object.entries(b.values).filter(([, v]) => v !== null && v > ex.maxMarks);
    if (over.length) throw badRequest(`${over.length} mark(s) exceed the maximum of ${ex.maxMarks}`);
    const ids = Object.keys(b.values);
    if (!ids.length) return { ok: true };

    const ens = await this.db.select({ studentId: enrollments.studentId, sectionId: enrollments.sectionId, gradeId: enrollments.gradeId }).from(enrollments)
      .where(and(eq(enrollments.schoolId, ctx.schoolId), eq(enrollments.status, "ACTIVE"), inArray(enrollments.studentId, ids)));
    if (ens.length !== ids.length) throw badRequest("Some students are not actively enrolled");
    const grades = new Set((await this.db.select({ id: examGrades.gradeId }).from(examGrades).where(eq(examGrades.examId, id))).map((g) => g.id));
    if (ens.some((e) => !grades.has(e.gradeId))) throw badRequest("Some students are not in a grade that sits this exam");
    // SRS GRD-01: second gate, in case an exam predates the stage rule.
    const lkMarks = await this.lookups.load(ctx.schoolId);
    const barredMark = ens.map((e) => lkMarks.grade.get(e.gradeId)).find((g) => g && marksBarred(stageForGradeName(g.name)));
    if (barredMark) throw badRequest(`${barredMark.name} is assessed through observation, not marks. Record progress on the Holistic Progress Card instead.`);
    for (const sectionId of new Set(ens.map((e) => e.sectionId))) await this.scope.assertTeaches(ctx, sectionId, b.subjectId);

    await this.db.transaction(async (tx) => {
      await tx.insert(examMarks).values(ids.map((studentId) => ({ schoolId: ctx.schoolId, examId: id, studentId, subjectId: b.subjectId, obtained: b.values[studentId], max: ex.maxMarks, updatedBy: ctx.userId })))
        .onConflictDoUpdate({ target: [examMarks.examId, examMarks.studentId, examMarks.subjectId], set: { obtained: sql`excluded.obtained`, updatedBy: sql`excluded.updated_by` } });
      await this.audit.record(tx, ctx, "UPDATE", "exam_marks", `${id}:${b.subjectId}`, `Entered ${ids.length} mark(s) for ${ex.name} / ${b.subjectId}`);
    });
    return { ok: true };
  }

  /** Section results: per-student totals and ranks, subject averages and grade distribution. */
  @RequirePermission("exams:read")
  @Get(":id/results")
  async results(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Query(new ZodPipe(ResultsQuery)) q: z.infer<typeof ResultsQuery>) {
    const ex = await this.exam(ctx.schoolId, id);
    if (this.scope.isFamily(ctx)) throw forbidden("Use the student profile to view published results");
    await this.scope.assertSection(ctx, q.sectionId);
    await this.assertMarksStage(ctx.schoolId, q.sectionId);
    const inSection = this.db.select({ id: enrollments.studentId }).from(enrollments).where(and(eq(enrollments.schoolId, ctx.schoolId), eq(enrollments.sectionId, q.sectionId), eq(enrollments.status, "ACTIVE")));
    const [lk, subs, marks, ens] = await Promise.all([
      this.lookups.load(ctx.schoolId),
      this.subjectIds(id),
      this.db.select().from(examMarks).where(and(eq(examMarks.examId, id), inArray(examMarks.studentId, inSection))),
      this.db.select({ studentId: enrollments.studentId, rollNumber: enrollments.rollNumber, fullName: students.fullName }).from(enrollments)
        .innerJoin(students, eq(students.id, enrollments.studentId))
        .where(and(eq(enrollments.schoolId, ctx.schoolId), eq(enrollments.sectionId, q.sectionId), eq(enrollments.status, "ACTIVE"))),
    ]);
    const rows = ens.map((e) => {
      const ms = marks.filter((m) => m.studentId === e.studentId);
      const total = ms.reduce((a, m) => a + (m.obtained ?? 0), 0), max = ms.reduce((a, m) => a + m.max, 0);
      return { studentId: e.studentId, rollNumber: e.rollNumber, fullName: e.fullName, total, max, pct: max ? round1((100 * total) / max) : 0, bySub: Object.fromEntries(ms.map((m) => [m.subjectId, m.obtained])) as Record<string, number | null> };
    }).sort((a, b) => b.pct - a.pct || a.rollNumber - b.rollNumber).map((r, i) => ({ ...r, rank: i + 1 }));
    const subjectAvg = subs.map((sid) => {
      const vals = rows.map((r) => r.bySub[sid]).filter((v): v is number => v != null);
      return { subject: lk.subject.get(sid)?.name ?? sid, avg: vals.length ? round1((100 * vals.reduce((a, v) => a + v, 0)) / (vals.length * ex.maxMarks)) : 0 };
    });
    const dist = BANDS.map(([grade, min], i) => ({ grade, count: rows.filter((r) => r.pct >= min && (i === 0 || r.pct < BANDS[i - 1][1])).length }));
    return { exam: examOut(ex), rows, subjectAvg, dist, subjects: subs.map((sid) => ({ id: sid, name: lk.subject.get(sid)?.name ?? sid })) };
  }
}
