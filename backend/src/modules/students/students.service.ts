import { marksBarred, stageForGradeName } from "../../common/stages";
import { Inject, Injectable } from "@nestjs/common";
import { and, asc, desc, eq, inArray, lte, sql, type SQLWrapper } from "drizzle-orm";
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
  payments, photos, sections, studentGuardians, students, timetableSlots,
} from "../../database/schema";

type StudentRec = typeof students.$inferSelect;
type EnrollmentRec = typeof enrollments.$inferSelect;
type Relationship = (typeof studentGuardians.$inferSelect)["relationship"];

type StudentExtra = Partial<Pick<StudentRec, "caste" | "casteCategory" | "previousSchool" | "grNumber" | "penNumber" | "studentIdNumber" | "nationality" | "motherTongue" | "isStaffWard">>;

export interface StudentFilter { q?: string; gradeId?: string; sectionId?: string; status?: "ACTIVE" | "INACTIVE"; page?: number; pageSize?: number }

/** Student fields as the frontend expects them. Religion is not stored; the encrypted Aadhaar never leaves here. */
export const studentOut = (s: StudentRec) => ({
  id: s.id, fullName: s.fullName, admissionNumber: s.admissionNumber, dateOfBirth: s.dateOfBirth ?? "", status: s.status,
  gender: s.gender, bloodGroup: s.bloodGroup ?? "—", category: s.casteCategory ?? "—", religion: "—", address: s.address ?? "—", city: s.city ?? "—",
  admissionDate: s.admissionDate,
  ...compact({
    placeOfBirth: s.placeOfBirth, previousSchool: s.previousSchool, motherName: s.motherName, aadhaarLast4: s.aadhaarLast4,
    admittedClass: s.admittedClass, formNumber: s.formNumber, caste: s.caste, casteCategory: s.casteCategory, grNumber: s.grNumber, penNumber: s.penNumber,
    studentIdNumber: s.studentIdNumber, nationality: s.nationality, motherTongue: s.motherTongue,
  }),
  isStaffWard: s.isStaffWard, hasFullAadhaar: !!s.aadhaarEnc,
});
/** Roles that see office-only fields (where a record came from, notes to check against the paper form). */
const OFFICE_ROLES: RequestCtx["role"][] = ["SCHOOL_ADMIN", "PRINCIPAL", "STAFF", "ACCOUNTANT", "TEACHER"];

/** Lower-cased text plus a punctuation-free copy, so "b.com", "9876 543210" and "18/12/2017" all match. */
const norm = (s: string) => s.toLowerCase();
const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const dmy = (iso?: string | null) => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");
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
    const [st, ens, links, dues, att, lk, pics] = await Promise.all([
      this.db.select().from(students).where(and(eq(students.schoolId, schoolId), byIds(students.id))).orderBy(asc(students.id)),
      this.db.select().from(enrollments).where(and(eq(enrollments.schoolId, schoolId), byIds(enrollments.studentId))).orderBy(desc(enrollments.startDate)),
      this.db.select({ studentId: studentGuardians.studentId, relationship: studentGuardians.relationship, isPrimary: studentGuardians.isPrimary, name: guardians.fullName, phone: guardians.phone })
        .from(studentGuardians).innerJoin(guardians, eq(guardians.id, studentGuardians.guardianId))
        .where(and(eq(studentGuardians.schoolId, schoolId), eq(studentGuardians.status, "ACTIVE"), byIds(studentGuardians.studentId))),
      this.db.select({ studentId: feeInvoices.studentId, due: sql<string>`coalesce(sum(greatest(0, ${feeInvoices.amount} - ${feeInvoices.concession} - ${feeInvoices.paid})) filter (where ${feeInvoices.dueDate} <= ${today}), 0)` })
        .from(feeInvoices).where(and(eq(feeInvoices.schoolId, schoolId), byIds(feeInvoices.studentId))).groupBy(feeInvoices.studentId),
      this.attendanceCounts(schoolId, only),
      this.lookups.load(schoolId),
      this.db.select({ id: photos.ownerId }).from(photos).where(and(eq(photos.schoolId, schoolId), eq(photos.ownerType, "STUDENT"), byIds(photos.ownerId))),
    ]);
    const withPhoto = new Set(pics.map((p) => p.id));
    const enrollmentOf = new Map<string, EnrollmentRec>();
    for (const e of ens) {
      const cur = enrollmentOf.get(e.studentId);
      if (!cur || (e.status === "ACTIVE" && cur.status !== "ACTIVE")) enrollmentOf.set(e.studentId, e);
    }
    const guardianOf = new Map<string, (typeof links)[number]>();
    for (const l of links) if (l.isPrimary || !guardianOf.has(l.studentId)) guardianOf.set(l.studentId, l);
    const dueOf = new Map(dues.map((d) => [d.studentId, Number(d.due)]));

    const order = (sid?: string) => { const sec = sid ? lk.section.get(sid) : undefined; return sec ? (lk.grade.get(sec.gradeId)?.displayOrder ?? 999) * 100 + (sec.name.charCodeAt(0) || 0) : 1e9; };
    const sorted = [...st].sort((a, b) => {
      const ea = enrollmentOf.get(a.id), eb = enrollmentOf.get(b.id);
      return order(ea?.sectionId) - order(eb?.sectionId) || (ea?.rollNumber ?? 1e9) - (eb?.rollNumber ?? 1e9) || a.fullName.localeCompare(b.fullName);
    });
    return sorted.map((s) => {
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
        /** false until attendance has been marked for the student this year (attendancePct is then a placeholder 100) */
        attendanceMarked: att.has(s.id),
        feeDue: dueOf.get(s.id) ?? 0,
        /** false until any fee installment exists for the student */
        feeBilled: dueOf.has(s.id),
        hasPhoto: withPhoto.has(s.id),
      };
    });
  }

  /** Attendance % per student over the current academic year. */
  async attendanceCounts(schoolId: string, only?: string[] | SQLWrapper) {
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
    const q = f.q?.trim() ? f.q : undefined;
    const [all, details] = await Promise.all([this.rows(ctx.schoolId, only), q ? this.searchDetails(ctx.schoolId, only) : undefined]);
    let rows = all;
    if (q && details) {
      // Best matches first (whole-word and whole-phrase matches), then the usual order.
      const hits = this.search(details, q, new Map(rows.map((r) => [r.id, r.className])));
      rows = rows.filter((r) => hits.has(r.id)).map((r, i) => ({ r, i })).sort((a, b) => hits.get(b.r.id)! - hits.get(a.r.id)! || a.i - b.i).map((x) => x.r);
    }
    if (f.gradeId) rows = rows.filter((r) => r.enrollment?.gradeId === f.gradeId);
    if (f.sectionId) rows = rows.filter((r) => r.enrollment?.sectionId === f.sectionId);
    if (f.status) rows = rows.filter((r) => r.status === f.status);
    return pageOf(rows, f.page, f.pageSize);
  }

  /** What the search looks through, for all students or only these. */
  private searchDetails(schoolId: string, only?: string[]) {
    const ids = only && (only.length ? only : ["-"]);
    return Promise.all([
      this.db.select().from(students).where(and(eq(students.schoolId, schoolId), ids ? inArray(students.id, ids) : undefined)),
      this.db.select({ studentId: studentGuardians.studentId, rel: studentGuardians.relationship, g: guardians }).from(studentGuardians)
        .innerJoin(guardians, eq(guardians.id, studentGuardians.guardianId))
        .where(and(eq(studentGuardians.schoolId, schoolId), eq(studentGuardians.status, "ACTIVE"), ids ? inArray(studentGuardians.studentId, ids) : undefined)),
    ]);
  }

  /**
   * Free-text search over everything recorded about a student: names (in any order), admission and form numbers,
   * class, date of birth, address/village, place of birth, previous school, Aadhaar last 4 digits, and every linked
   * guardian's name, phones, occupation and qualification. Every word of the query must match somewhere.
   */
  search([st, gs]: Awaited<ReturnType<StudentsService["searchDetails"]>>, q: string, classOf: Map<string, string>) {
    const HONORIFIC = /^(dr|mr|mrs|ms|shri|smt|sou|late)\.?$/i;
    // "Class 10", "std 6", "10th class", "6th standard" mean the student's current class, not any "10" on the form.
    const CLASS = /(?:^|\s)(?:class|std|standard|grade)\.?\s*(\d{1,2})(?=\s|$)|(?:^|\s)(\d{1,2})(?:st|nd|rd|th)?\s+(?:class|std|standard)\.?(?=\s|$)/i;
    const cm = CLASS.exec(q);
    const inClass = cm ? new RegExp(`^class\\s*${Number(cm[1] ?? cm[2])}(?!\\d)`, "i") : null;
    if (cm) q = q.slice(0, cm.index) + " " + q.slice(cm.index + cm[0].length);
    const words = q.trim().split(/\s+/).filter((w) => w && !HONORIFIC.test(w)).slice(0, 12);
    const out = new Map<string, number>();
    if (!classOf.size || (!words.length && !inClass)) return out;
    const extra = new Map<string, string[]>();
    for (const { studentId, rel, g } of gs) {
      const a = extra.get(studentId) ?? [];
      a.push(rel, g.fullName, g.phone ?? "", g.altPhone ?? "", g.occupation ?? "", g.qualification ?? "", g.email ?? "", g.aadhaarLast4 ?? "");
      extra.set(studentId, a);
    }
    const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const asWord = (w: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${esc(norm(w))}($|[^\\p{L}\\p{N}])`, "u");
    const tests = words.map((w) => ({ w: norm(w), flat: squash(w), word: asWord(w), short: /^\d{1,2}$/.test(w) }));
    const phrase = norm(words.join(" "));
    for (const s of st) {
      if (!classOf.has(s.id)) continue;
      if (inClass && !inClass.test(classOf.get(s.id) ?? "")) continue;
      const text = [s.fullName, s.admissionNumber, s.formNumber, s.dateOfBirth, dmy(s.dateOfBirth), s.address, s.city, s.placeOfBirth,
        s.previousSchool, s.motherName, s.aadhaarLast4, s.admittedClass, s.bloodGroup, classOf.get(s.id), ...(extra.get(s.id) ?? [])]
        .filter(Boolean).join(" | ");
      const hay = norm(text), flat = squash(text);
      let score = 0, ok = true;
      for (const t of tests) {
        const whole = t.word.test(hay);
        // 1–2 digit words ("3", "12") would match inside every phone number, so they only match as whole words.
        if (!(whole || (!t.short && (hay.includes(t.w) || (t.flat.length > 0 && flat.includes(t.flat)))))) { ok = false; break; }
        if (whole) score += 1;
      }
      if (!ok) continue;
      if (words.length > 1 && hay.includes(phrase)) score += words.length;
      out.set(s.id, score);
    }
    return out;
  }

  /** A stored photo (student or guardian); null when none. */
  async photo(schoolId: string, ownerType: "STUDENT" | "GUARDIAN", ownerId: string) {
    const [p] = await this.db.select({ mimeType: photos.mimeType, data: photos.data }).from(photos)
      .where(and(eq(photos.schoolId, schoolId), eq(photos.ownerType, ownerType), eq(photos.ownerId, ownerId)));
    return p ?? null;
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
    // Everything is asked for at the same time; what depends on another answer (class, exams, parents) is found by the database itself.
    const classNow = this.db.select({ id: enrollments.sectionId }).from(enrollments).where(and(eq(enrollments.schoolId, sid), eq(enrollments.studentId, id), eq(enrollments.status, "ACTIVE")));
    const publishedExams = this.db.select({ id: exams.id }).from(exams).where(and(eq(exams.schoolId, sid), eq(exams.status, "PUBLISHED")));
    const parentsOf = this.db.select({ id: studentGuardians.guardianId }).from(studentGuardians).where(and(eq(studentGuardians.schoolId, sid), eq(studentGuardians.studentId, id)));
    const [base, lk, marks, pics, [rec], gs, ens, years, inv, pays, published, days, hw, tt] = await Promise.all([
      this.row(sid, id),
      this.lookups.load(sid),
      this.db.select().from(examMarks).where(and(eq(examMarks.schoolId, sid), eq(examMarks.studentId, id), inArray(examMarks.examId, publishedExams))),
      this.db.select({ id: photos.ownerId }).from(photos).where(and(eq(photos.schoolId, sid), eq(photos.ownerType, "GUARDIAN"), inArray(photos.ownerId, parentsOf))),
      OFFICE_ROLES.includes(ctx.role)
        ? this.db.select({ sourceRef: students.sourceRef, remarks: students.remarks }).from(students).where(and(eq(students.id, id), eq(students.schoolId, sid)))
        : [],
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
      this.db.select().from(homework).where(and(eq(homework.schoolId, sid), inArray(homework.sectionId, classNow))).orderBy(desc(homework.assignedOn)),
      this.db.select().from(timetableSlots).where(and(eq(timetableSlots.schoolId, sid), inArray(timetableSlots.sectionId, classNow))),
    ]);
    const active = base.enrollment?.status === "ACTIVE" ? base.enrollment : undefined;
    const hwCounts = await this.homeworkCounts(hw.map((h) => h.id));
    const yearLabel = new Map(years.map((y) => [y.id, y.label]));
    const guardianPics = new Set(pics.map((p) => p.id));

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
      ...(rec ? compact(rec) : {}),
      guardians: gs.map(({ link, guardian }) => ({ ...clean(link), guardian: { ...compact(clean(guardian)), hasFullAadhaar: !!guardian.aadhaarEnc }, hasPhoto: guardianPics.has(guardian.id) })),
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
    const inSections = this.db.select({ id: homework.sectionId }).from(homework).where(inArray(homework.id, ids));
    // Count active enrollments per section with a join (an unqualified column in a correlated subquery
    // resolved to the inner table and counted the whole school).
    const [subs, hw, sizes] = await Promise.all([
      this.db.select({ id: homeworkSubmissions.homeworkId, n: sql<string>`count(*)` }).from(homeworkSubmissions)
      .where(inArray(homeworkSubmissions.homeworkId, ids)).groupBy(homeworkSubmissions.homeworkId),
      this.db.select({ id: homework.id, sectionId: homework.sectionId }).from(homework).where(inArray(homework.id, ids)),
      this.db.select({ sectionId: enrollments.sectionId, n: sql<string>`count(*)` }).from(enrollments)
        .where(and(inArray(enrollments.sectionId, inSections), eq(enrollments.status, "ACTIVE"))).groupBy(enrollments.sectionId),
    ]);
    const sub = new Map(subs.map((s) => [s.id, Number(s.n)]));
    const size = new Map(sizes.map((s) => [s.sectionId, Number(s.n)]));
    for (const h of hw) out.set(h.id, { submitted: sub.get(h.id) ?? 0, total: size.get(h.sectionId) ?? 0 });
    return out;
  }

  /** Admission: student + guardian + link + enrollment in one transaction. */
  async create(ctx: RequestCtx, input: { fullName: string; admissionNumber: string; dateOfBirth?: string; gender: "M" | "F"; sectionId: string; guardianName: string; guardianPhone: string; relationship: Relationship } & StudentExtra) {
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
        caste: input.caste || null, casteCategory: input.casteCategory || null, previousSchool: input.previousSchool || null,
        grNumber: input.grNumber || null, penNumber: input.penNumber || null,
        studentIdNumber: input.studentIdNumber || null, nationality: input.nationality || null, motherTongue: input.motherTongue || null, isStaffWard: !!input.isStaffWard,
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

  async update(ctx: RequestCtx, id: string, patch: Partial<Pick<StudentRec, "fullName" | "dateOfBirth" | "gender" | "bloodGroup" | "address" | "city" | "status"
    | "placeOfBirth" | "motherName" | "aadhaarLast4" | "remarks">> & StudentExtra) {
    await this.db.transaction(async (tx) => {
      // A new "last 4" that differs from the stored full number would contradict it: the full number must be re-entered.
      const set = patch.aadhaarLast4 !== undefined
        ? { ...patch, aadhaarEnc: sql`case when ${students.aadhaarLast4} is not distinct from ${patch.aadhaarLast4}::text then ${students.aadhaarEnc} end` } : patch;
      const [s] = await tx.update(students).set(set).where(and(eq(students.id, id), eq(students.schoolId, ctx.schoolId))).returning({ id: students.id });
      if (!s) throw notFound("Student");
      await this.audit.record(tx, ctx, patch.status === "INACTIVE" ? "ARCHIVE" : "UPDATE", "student", id, `Updated student ${id} (${Object.keys(patch).join(", ")})`);
    });
    return this.row(ctx.schoolId, id);
  }

  async addGuardian(ctx: RequestCtx, studentId: string, b: { guardianId?: string; fullName?: string; phone?: string; email?: string; occupation?: string; relationship: Relationship; isPrimary?: boolean;
    altPhone?: string; qualification?: string; aadhaarLast4?: string }) {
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
        await tx.insert(guardians).values({ id: guardianId, schoolId: ctx.schoolId, fullName: b.fullName, phone: b.phone, email: b.email, occupation: b.occupation,
          altPhone: b.altPhone, qualification: b.qualification, aadhaarLast4: b.aadhaarLast4 });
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
  ...(i.note ? { note: i.note } : {}),
});
export const paymentOut = (p: typeof payments.$inferSelect) => ({
  id: p.id, receiptNo: p.receiptNo, studentId: p.studentId, invoiceId: p.invoiceId, amount: p.amount, mode: p.mode, date: p.date, collectedBy: p.collectedBy,
  ...(p.reference ? { reference: p.reference } : {}),
});
export const examOut = (e: typeof exams.$inferSelect) => ({
  id: e.id, name: e.name, term: e.term, startDate: e.startDate, endDate: e.endDate, maxMarks: e.maxMarks, status: e.status,
});
export const homeworkOut = (h: typeof homework.$inferSelect, c?: { submitted: number; total: number }) => ({
  id: h.id, sectionId: h.sectionId, subjectId: h.subjectId, title: h.title, description: h.description,
  assignedOn: h.assignedOn, dueDate: h.dueDate, assignedBy: h.assignedBy, submitted: c?.submitted ?? 0, total: c?.total ?? 0,
});
