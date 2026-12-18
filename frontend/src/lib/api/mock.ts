/* Mock implementation of the API contract. Every function is async and
   returns plain JSON-shaped objects, exactly what the HTTP client returns. */
import * as D from "../mock/data";
import type { HomeworkFile, HomeworkUpload } from "../types";
import type {
  AdmissionApplication, AdmissionStage, ApprovalRequest, AttendanceMark, BillInput, BillResult, CalendarEvent, Enrollment, Exam, FeeComponent, FeeInvoice, FeeReceipt, Guardian,
  GuardianRelationship, Homework, Notice, Paged, Payment, Role, SchoolProfile, SessionUser, Staff, StaffCreateInput, Student, UserAccount, UserCreateInput, ExamCreateInput, UserPatch, TwoStepSetup, BulkParentsResult,
} from "../types";

const mockFiles: (HomeworkFile & { data: string })[] = [];
const wait = <T,>(v: T, ms = 180 + Math.random() * 220): Promise<T> =>
  new Promise((r) => setTimeout(() => r(structuredClone(v)), ms));

/* ---------- lookups ---------- */
const gradeById = new Map(D.grades.map((g) => [g.id, g]));
const sectionById = new Map(D.sections.map((s) => [s.id, s]));
const subjectById = new Map(D.subjects.map((s) => [s.id, s]));
const staffById = new Map(D.staff.map((s) => [s.id, s]));
const studentById = new Map(D.students.map((s) => [s.id, s]));
const guardianById = new Map(D.guardians.map((g) => [g.id, g]));
export const sectionLabel = (sectionId: string) => {
  const s = sectionById.get(sectionId);
  return s ? `${gradeById.get(s.gradeId)?.name} - ${s.name}` : "—";
};
const enrollmentOf = (studentId: string) =>
  D.enrollments.find((e) => e.studentId === studentId && e.status === "ACTIVE") ??
  D.enrollments.find((e) => e.studentId === studentId);

/* ---------- view models ---------- */
export interface StudentRow extends Student {
  enrollment?: Enrollment;
  className: string;
  gradeName: string;
  sectionName: string;
  primaryGuardian?: { name: string; phone?: string; relationship: GuardianRelationship };
  attendancePct: number;
  /** false when no attendance is marked yet (server); undefined in the demo */
  attendanceMarked?: boolean;
  /** false when no fee is billed yet (server); undefined in the demo */
  feeBilled?: boolean;
  feeDue: number;
  /** A passport photo is stored (backend only). */
  hasPhoto?: boolean;
}
const toRow = (s: Student): StudentRow => {
  const e = enrollmentOf(s.id);
  const sec = e ? sectionById.get(e.sectionId) : undefined;
  const link = D.links.find((l) => l.studentId === s.id && l.isPrimary) ?? D.links.find((l) => l.studentId === s.id);
  const g = link ? guardianById.get(link.guardianId) : undefined;
  const due = D.feeInvoices.filter((i) => i.studentId === s.id && i.dueDate <= D.TODAY)
    .reduce((a, i) => a + Math.max(0, i.amount - i.concession - i.paid), 0);
  return {
    ...s, enrollment: e, className: e ? sectionLabel(e.sectionId) : "—",
    gradeName: sec ? gradeById.get(sec.gradeId)!.name : "—", sectionName: sec?.name ?? "—",
    primaryGuardian: g && link ? { name: g.fullName, phone: g.phone, relationship: link.relationship } : undefined,
    attendancePct: +D.attendanceRate[s.id].toFixed(1), feeDue: due,
  };
};

export interface StaffRow extends Staff { department?: string; designation?: string; sections: string[]; subjects: string[]; classTeacherOf?: string }
const toStaffRow = (s: Staff): StaffRow => {
  const as = D.assignments.filter((a) => a.staffId === s.id && a.status === "ACTIVE");
  const ct = as.find((a) => a.responsibility === "CLASS_TEACHER");
  return {
    ...s,
    department: D.departments.find((d) => d.id === s.departmentId)?.name,
    designation: D.designations.find((d) => d.id === s.designationId)?.name,
    sections: [...new Set(as.map((a) => sectionLabel(a.sectionId)))],
    subjects: [...new Set(as.filter((a) => a.subjectId).map((a) => subjectById.get(a.subjectId!)!.name))],
    classTeacherOf: ct ? sectionLabel(ct.sectionId) : undefined,
  };
};

const pageOf = <T,>(items: T[], page = 1, pageSize = 25): Paged<T> =>
  ({ items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize });

const roleUsers: Record<Role, SessionUser> = {
  SCHOOL_ADMIN: { id: "u-admin", name: "Admin Office", email: "admin@aasiom.in", role: "SCHOOL_ADMIN", title: "School Administrator" },
  PRINCIPAL: { id: "u-principal", name: "Mrs. Meera Kulkarni", email: "principal@aasiom.in", role: "PRINCIPAL", title: "Principal" },
  TEACHER: { id: "u-teacher", name: "Rakesh Joshi", email: "rakesh.joshi@aasiom.in", role: "TEACHER", title: "HOD Mathematics", linkedIds: ["st-004"] },
  ACCOUNTANT: { id: "u-acc", name: "Pravin Lunawat", email: "accounts@aasiom.in", role: "ACCOUNTANT", title: "Accountant" },
  STAFF: { id: "u-staff", name: "Ganesh Phadtare", email: "office@aasiom.in", role: "STAFF", title: "Office Clerk" },
  PARENT: { id: "u-parent", name: "", email: "parent@mail.com", role: "PARENT", title: "Parent", linkedIds: [] },
  STUDENT: { id: "u-student", name: "", email: "student@aasiom.in", role: "STUDENT", title: "Student", linkedIds: [] },
};
// Parent/student demo accounts are wired to a real record in the dataset
{
  const kid = D.students[300] ?? D.students[0];
  const sib = D.students.find((s) => s.id !== kid.id && s.fullName.split(" ")[1] === kid.fullName.split(" ")[1]) ?? D.students[10];
  const father = D.links.find((l) => l.studentId === kid.id && l.relationship === "FATHER")!;
  roleUsers.PARENT = { ...roleUsers.PARENT, name: guardianById.get(father.guardianId)!.fullName, linkedIds: [kid.id, sib.id] };
  roleUsers.STUDENT = { ...roleUsers.STUDENT, name: kid.fullName, linkedIds: [kid.id] };
}

/* In-memory mutation stores (reset on reload) */
const attendanceStore = new Map<string, Record<string, AttendanceMark>>();

export const mockApi = {
  auth: {
    async signIn(email: string, _password: string, role: Role = "SCHOOL_ADMIN", _otp?: string): Promise<SessionUser> {
      if (!email) throw new Error("Email is required");
      return wait({ ...roleUsers[role] }, 650);
    },
    demoUsers: async () => wait(roleUsers, 0),
    /** Current session user, or null when signed out. In mock mode the session lives in localStorage. */
    me: async (): Promise<SessionUser | null> => null,
    signOut: async () => wait(undefined as void, 0),
  },

  academics: {
    async structure() {
      return wait({
        years: D.academicYears,
        grades: D.grades,
        sections: D.sections.map((s) => ({
          ...s, label: sectionLabel(s.id),
          strength: D.enrollments.filter((e) => e.sectionId === s.id && e.status === "ACTIVE").length,
          classTeacher: staffById.get(D.assignments.find((a) => a.sectionId === s.id && a.responsibility === "CLASS_TEACHER")?.staffId ?? "")?.fullName,
        })),
        subjects: D.subjects,
      });
    },
  },

  students: {
    async list(p: { q?: string; gradeId?: string; sectionId?: string; status?: string; page?: number; pageSize?: number } = {}) {
      const q = p.q?.toLowerCase().trim();
      let rows = D.students.map(toRow);
      if (q) rows = rows.filter((r) => r.fullName.toLowerCase().includes(q) || r.admissionNumber.toLowerCase().includes(q) || r.primaryGuardian?.name.toLowerCase().includes(q));
      if (p.gradeId) rows = rows.filter((r) => r.enrollment?.gradeId === p.gradeId);
      if (p.sectionId) rows = rows.filter((r) => r.enrollment?.sectionId === p.sectionId);
      if (p.status) rows = rows.filter((r) => r.status === p.status);
      return wait(pageOf(rows, p.page, p.pageSize));
    },
    async get(id: string) {
      const s = studentById.get(id);
      if (!s) throw new Error("Student not found");
      const guardians = D.links.filter((l) => l.studentId === id).map((l) => ({ ...l, guardian: guardianById.get(l.guardianId)! }));
      const enrollments = D.enrollments.filter((e) => e.studentId === id).map((e) => ({ ...e, label: sectionLabel(e.sectionId), year: D.academicYears.find((y) => y.id === e.academicYearId)!.label }));
      const invoices = D.feeInvoices.filter((i) => i.studentId === id);
      const payments = D.payments.filter((p) => p.studentId === id);
      const results = D.exams.filter((e) => e.status === "PUBLISHED").map((ex) => {
        const rows = D.marks.filter((m) => m.examId === ex.id && m.studentId === id);
        const total = rows.reduce((a, m) => a + (m.obtained ?? 0), 0), max = rows.reduce((a, m) => a + m.max, 0);
        return { exam: ex, subjects: rows.map((m) => ({ subject: subjectById.get(m.subjectId)!.name, obtained: m.obtained, max: m.max })), total, max, pct: max ? +(100 * total / max).toFixed(1) : 0 };
      }).filter((r) => r.subjects.length);
      const e = enrollmentOf(id);
      const days = D.schoolDays.slice(-60).map((d) => ({ date: d, mark: D.markFor(id, d) }));
      return wait({ ...toRow(s), guardians, enrollments, invoices, payments, results, attendanceDays: days,
        homework: e ? D.homework.filter((h) => h.sectionId === e.sectionId).map((h) => ({ ...h, subject: subjectById.get(h.subjectId)!.name })) : [],
        timetable: e ? D.timetable.filter((t) => t.sectionId === e.sectionId).map((t) => ({ ...t, subject: subjectById.get(t.subjectId)!.name, teacher: staffById.get(t.staffId)?.fullName })) : [],
      });
    },
    async create(input: { fullName: string; admissionNumber: string; dateOfBirth?: string; gender: "M" | "F"; sectionId: string; guardianName: string; guardianPhone: string; relationship: GuardianRelationship }) {
      const exists = D.students.some((s) => s.admissionNumber.toLowerCase() === input.admissionNumber.toLowerCase());
      if (exists) throw new Error("Admission number already exists in this school");
      const id = `stu-${String(D.students.length + 1).padStart(4, "0")}`;
      const st: Student = { id, fullName: input.fullName, admissionNumber: input.admissionNumber, dateOfBirth: input.dateOfBirth ?? "", status: "ACTIVE", gender: input.gender, bloodGroup: "—", category: "—", religion: "—", address: "—", city: "Jaysingpur", admissionDate: D.TODAY };
      D.students.push(st); studentById.set(id, st);
      const g: Guardian = { id: `gu-n${id}`, fullName: input.guardianName, phone: input.guardianPhone, status: "ACTIVE" };
      D.guardians.push(g); guardianById.set(g.id, g);
      D.links.push({ studentId: id, guardianId: g.id, relationship: input.relationship, isPrimary: true, status: "ACTIVE" });
      const sec = sectionById.get(input.sectionId)!;
      D.enrollments.push({ id: `enr-n${id}`, studentId: id, academicYearId: "ay-2026", gradeId: sec.gradeId, sectionId: sec.id, enrollmentNumber: `EN26-${id.slice(4)}`, rollNumber: D.enrollments.filter((e) => e.sectionId === sec.id).length + 1, startDate: D.TODAY, status: "ACTIVE" });
      D.attendanceRate[id] = 100;
      return wait(toRow(st), 500);
    },
  },

  staff: {
    async list(p: { q?: string; departmentId?: string } = {}) {
      const q = p.q?.toLowerCase();
      let rows = D.staff.map(toStaffRow);
      if (q) rows = rows.filter((r) => r.fullName.toLowerCase().includes(q) || r.staffCode.toLowerCase().includes(q) || r.subjects.some((s) => s.toLowerCase().includes(q)));
      if (p.departmentId) rows = rows.filter((r) => r.departmentId === p.departmentId);
      return wait(rows);
    },
    async get(id: string) {
      const s = staffById.get(id);
      if (!s) throw new Error("Staff not found");
      return wait({
        ...toStaffRow(s),
        assignments: D.assignments.filter((a) => a.staffId === id).map((a) => ({ ...a, section: sectionLabel(a.sectionId), subject: a.subjectId ? subjectById.get(a.subjectId)!.name : undefined })),
        timetable: D.timetable.filter((t) => t.staffId === id).map((t) => ({ ...t, subject: subjectById.get(t.subjectId)!.name, code: subjectById.get(t.subjectId)!.code, section: sectionLabel(t.sectionId) })),
        leaves: D.leaveRequests.filter((l) => l.staffId === id),
      });
    },
    departments: async () => wait(D.departments.map((d) => ({ ...d, headcount: D.staff.filter((s) => s.departmentId === d.id).length }))),
    designations: async () => wait(D.designations),
    leaves: async () => wait(D.leaveRequests.map((l) => ({ ...l, staffName: staffById.get(l.staffId)?.fullName ?? "" }))),
  },

  attendance: {
    async roster(sectionId: string, date: string) {
      const saved = attendanceStore.get(`${sectionId}|${date}`);
      const rows = D.enrollments.filter((e) => e.sectionId === sectionId && e.status === "ACTIVE")
        .sort((a, b) => a.rollNumber - b.rollNumber)
        .map((e) => {
          const s = studentById.get(e.studentId)!;
          return { studentId: s.id, fullName: s.fullName, rollNumber: e.rollNumber, gender: s.gender, admissionNumber: s.admissionNumber,
            mark: (saved?.[s.id] ?? (date < D.TODAY ? D.markFor(s.id, date) : "P")) as AttendanceMark, rate: +D.attendanceRate[s.id].toFixed(1), marked: true as boolean | undefined };
        });
      return wait({ rows, saved: !!saved || date < D.TODAY });
    },
    async save(sectionId: string, date: string, marks: Record<string, AttendanceMark>) {
      attendanceStore.set(`${sectionId}|${date}`, marks);
      return wait({ ok: true }, 600);
    },
    async overview() {
      const bySection = D.sections.map((s) => {
        const ids = D.enrollments.filter((e) => e.sectionId === s.id && e.status === "ACTIVE").map((e) => e.studentId);
        const avg = ids.reduce((a, id) => a + D.attendanceRate[id], 0) / Math.max(1, ids.length);
        return { sectionId: s.id, label: sectionLabel(s.id), strength: ids.length, marked: ids.length as number | undefined, avg: +avg.toFixed(1), today: Math.round(ids.length * (0.86 + ((ids.length * 7) % 11) / 100)), below75: ids.filter((id) => D.attendanceRate[id] < 75).length };
      });
      const below75 = D.students.filter((s) => s.status === "ACTIVE" && D.attendanceRate[s.id] < 75).map(toRow).sort((a, b) => a.attendancePct - b.attendancePct);
      return wait({ daily: D.dailyAttendance, bySection, below75 });
    },
  },

  fees: {
    async summary() {
      const inv = D.feeInvoices;
      const billed = inv.reduce((a, i) => a + i.amount - i.concession, 0);
      const collected = inv.reduce((a, i) => a + i.paid, 0);
      const overdue = inv.filter((i) => i.status === "OVERDUE" || (i.status === "PARTIAL" && i.dueDate < D.TODAY)).reduce((a, i) => a + i.amount - i.concession - i.paid, 0);
      const concessions = inv.reduce((a, i) => a + i.concession, 0);
      const months = ["Jun","Jul","Aug","Sep","Oct","Nov"].map((m, k) => {
        const mm = String(k + 6).padStart(2, "0");
        return { month: m, collected: D.payments.filter((p) => p.date.slice(5, 7) === mm).reduce((a, p) => a + p.amount, 0) };
      });
      const modes = Object.entries(D.payments.reduce<Record<string, number>>((a, p) => ((a[p.mode] = (a[p.mode] ?? 0) + p.amount), a), {})).map(([mode, amount]) => ({ mode, amount })).sort((a, b) => b.amount - a.amount);
      const byGrade = D.grades.map((g) => {
        const ids = new Set(D.enrollments.filter((e) => e.gradeId === g.id).map((e) => e.studentId));
        const gi = inv.filter((i) => ids.has(i.studentId));
        return { grade: g.name.replace("Class ", ""), billed: gi.reduce((a, i) => a + i.amount - i.concession, 0), collected: gi.reduce((a, i) => a + i.paid, 0) };
      });
      const today = D.payments.filter((p) => p.date === D.TODAY).reduce((a, p) => a + p.amount, 0) || 48500;
      return wait({ billed, collected, overdue, concessions, today, months, modes, byGrade, defaulters: new Set(inv.filter((i) => i.status === "OVERDUE").map((i) => i.studentId)).size, pastDues: 0, year: D.academicYears.find((y) => y.isCurrent)?.label ?? "" });
    },
    async invoices(p: { status?: FeeInvoice["status"]; q?: string; page?: number; pageSize?: number } = {}) {
      let rows = D.feeInvoices.map((i) => { const s = studentById.get(i.studentId)!; const e = enrollmentOf(s.id); return { ...i, studentName: s.fullName, admissionNumber: s.admissionNumber, className: e ? sectionLabel(e.sectionId) : "—", balance: i.amount - i.concession - i.paid }; });
      if (p.status) rows = rows.filter((r) => r.status === p.status);
      if (p.q) { const q = p.q.toLowerCase(); rows = rows.filter((r) => r.studentName.toLowerCase().includes(q) || r.admissionNumber.toLowerCase().includes(q)); }
      rows.sort((a, b) => b.balance - a.balance);
      return wait(pageOf(rows, p.page, p.pageSize));
    },
    async payments(p: { page?: number; pageSize?: number } = {}) {
      const rows = D.payments.map((x) => { const s = studentById.get(x.studentId)!; const e = enrollmentOf(s.id); return { ...x, studentName: s.fullName, admissionNumber: s.admissionNumber, className: e ? sectionLabel(e.sectionId) : "—" }; });
      return wait(pageOf(rows, p.page, p.pageSize));
    },
    components: async () => wait(D.feeComponents),
    async collect(input: { invoiceId: string; amount: number; mode: Payment["mode"]; reference?: string }) {
      const inv = D.feeInvoices.find((i) => i.id === input.invoiceId);
      if (!inv) throw new Error("Invoice not found");
      inv.paid += input.amount;
      inv.status = inv.paid >= inv.amount - inv.concession ? "PAID" : "PARTIAL";
      const p: Payment = { id: `pay-n${D.payments.length + 1}`, receiptNo: `RCPT/26/${String(D.payments.length + 1).padStart(5, "0")}`, studentId: inv.studentId, invoiceId: inv.id, amount: input.amount, mode: input.mode, date: D.TODAY, collectedBy: "Admin Office" };
      D.payments.unshift(p);
      return wait(p, 700);
    },
    async receipt(paymentId: string): Promise<FeeReceipt> {
      const p = D.payments.find((x) => x.id === paymentId);
      if (!p) throw new Error("Receipt not found");
      const inv = D.feeInvoices.find((i) => i.id === p.invoiceId)!;
      const s = studentById.get(p.studentId)!;
      const e = enrollmentOf(s.id);
      const link = D.links.find((l) => l.studentId === s.id && l.isPrimary) ?? D.links.find((l) => l.studentId === s.id);
      const g = link ? guardianById.get(link.guardianId) : undefined;
      const onInv = D.payments.filter((x) => x.invoiceId === inv.id).sort((a, b) => a.date.localeCompare(b.date));
      const idx = onInv.findIndex((x) => x.id === p.id);
      const later = onInv.slice(idx + 1).reduce((a, x) => a + x.amount, 0);
      const net = inv.amount - inv.concession;
      const paidAfter = inv.paid - later;
      return wait({
        ...p, time: `${p.date}T10:30:00+05:30`, studentName: s.fullName, admissionNumber: s.admissionNumber, className: e ? sectionLabel(e.sectionId) : "—",
        rollNumber: e?.rollNumber ?? null, academicYear: D.academicYears.find((y) => y.id === e?.academicYearId)?.label ?? "",
        guardian: g && link ? { name: g.fullName, relationship: link.relationship, phone: g.phone ?? "" } : null,
        invoice: { installment: inv.installment, dueDate: inv.dueDate, amount: inv.amount, concession: inv.concession, net, note: inv.note ?? "" },
        paidBefore: Math.max(0, paidAfter - p.amount), paidOutside: Math.max(0, inv.paid - onInv.reduce((a, x) => a + x.amount, 0)),
        balanceAfter: Math.max(0, net - paidAfter),
        earlier: onInv.slice(0, Math.max(0, idx)).map((x) => ({ receiptNo: x.receiptNo, date: x.date, amount: x.amount })),
      });
    },
  },

  exams: {
    list: async () => wait(D.exams.map((e) => ({ ...e, entered: D.marks.filter((m) => m.examId === e.id && m.obtained !== null).length, expected: D.marks.filter((m) => m.examId === e.id).length }))),
    async sheet(examId: string, sectionId: string, subjectId: string) {
      const ex = D.exams.find((e) => e.id === examId)!;
      const rows = D.enrollments.filter((e) => e.sectionId === sectionId && e.status === "ACTIVE").sort((a, b) => a.rollNumber - b.rollNumber).map((e) => {
        const m = D.marks.find((x) => x.examId === examId && x.studentId === e.studentId && x.subjectId === subjectId);
        return { studentId: e.studentId, rollNumber: e.rollNumber, fullName: studentById.get(e.studentId)!.fullName, obtained: m?.obtained ?? null };
      });
      return wait({ exam: ex, max: ex.maxMarks, rows });
    },
    async saveMarks(examId: string, subjectId: string, values: Record<string, number | null>) {
      for (const [sid, v] of Object.entries(values)) {
        const m = D.marks.find((x) => x.examId === examId && x.studentId === sid && x.subjectId === subjectId);
        if (m) m.obtained = v;
      }
      return wait({ ok: true }, 600);
    },
    async results(examId: string, sectionId: string) {
      const ex = D.exams.find((e) => e.id === examId)!;
      const ens = D.enrollments.filter((e) => e.sectionId === sectionId && e.status === "ACTIVE");
      const rows = ens.map((e) => {
        const ms = D.marks.filter((m) => m.examId === examId && m.studentId === e.studentId);
        const total = ms.reduce((a, m) => a + (m.obtained ?? 0), 0), max = ms.reduce((a, m) => a + m.max, 0);
        const bySub = Object.fromEntries(ms.map((m) => [m.subjectId, m.obtained]));
        return { studentId: e.studentId, rollNumber: e.rollNumber, fullName: studentById.get(e.studentId)!.fullName, total, max, pct: max ? +(100 * total / max).toFixed(1) : 0, bySub };
      }).sort((a, b) => b.pct - a.pct).map((r, i) => ({ ...r, rank: i + 1 }));
      const subjectAvg = D.examSubjects.map((sid) => {
        const vals = rows.map((r) => r.bySub[sid]).filter((v): v is number => v != null);
        return { subject: subjectById.get(sid)!.name, avg: vals.length ? +(100 * vals.reduce((a, v) => a + v, 0) / (vals.length * ex.maxMarks)).toFixed(1) : 0 };
      });
      const dist = [["A1", 91], ["A2", 81], ["B1", 71], ["B2", 61], ["C1", 51], ["C2", 41], ["D", 33], ["E", 0]].map(([g, min], i, arr) => ({ grade: g as string, count: rows.filter((r) => r.pct >= (min as number) && (i === 0 || r.pct < (arr[i - 1][1] as number))).length }));
      return wait({ exam: ex, rows, subjectAvg, dist, subjects: D.examSubjects.map((id) => ({ id, name: subjectById.get(id)!.name })) });
    },
  },

  timetable: {
    forSection: async (sectionId: string) => wait(D.timetable.filter((t) => t.sectionId === sectionId).map((t) => ({ ...t, subject: subjectById.get(t.subjectId)!.name, code: subjectById.get(t.subjectId)!.code, teacher: staffById.get(t.staffId)?.fullName ?? "—" }))),
    forStaff: async (staffId: string) => wait(D.timetable.filter((t) => t.staffId === staffId).map((t) => ({ ...t, subject: subjectById.get(t.subjectId)!.name, code: subjectById.get(t.subjectId)!.code, teacher: sectionLabel(t.sectionId) }))),
  },

  homework: {
    list: async (p: { sectionId?: string } = {}) => wait(D.homework.filter((h) => !p.sectionId || h.sectionId === p.sectionId).map((h) => ({ ...h, subject: subjectById.get(h.subjectId)!.name, section: sectionLabel(h.sectionId), teacher: staffById.get(h.assignedBy)?.fullName ?? "" })).sort((a, b) => (a.assignedOn < b.assignedOn ? 1 : -1))),
    async create(h: Omit<Homework, "id" | "submitted" | "total" | "assignedOn">) {
      const total = D.enrollments.filter((e) => e.sectionId === h.sectionId && e.status === "ACTIVE").length;
      const item: Homework = { ...h, id: `hw-n${D.homework.length + 1}`, assignedOn: D.TODAY, submitted: 0, total };
      D.homework.unshift(item);
      return wait(item, 500);
    },
    /** Demo mode keeps uploaded files in memory for the browser session. */
    files: async (homeworkId: string) => wait(mockFiles.filter((f) => f.homeworkId === homeworkId).map(({ data: _d, ...f }) => f)),
    async upload(homeworkId: string, u: HomeworkUpload): Promise<HomeworkFile> {
      const kind = u.studentId ? "SUBMISSION" : "ATTACHMENT";
      const f = { id: `hwf-${mockFiles.length + 1}-${Date.now()}`, homeworkId, studentId: u.studentId ?? null, studentName: u.studentId ? studentById.get(u.studentId)?.fullName ?? null : null,
        kind, fileName: u.fileName, mimeType: u.mimeType, size: Math.floor((u.dataBase64.length * 3) / 4), uploadedBy: "me", uploaderName: "You",
        uploadedAt: new Date().toISOString(), canDelete: true, data: u.dataBase64 } as const;
      mockFiles.push({ ...f });
      const hw = D.homework.find((h) => h.id === homeworkId);
      if (hw && kind === "SUBMISSION" && mockFiles.filter((x) => x.homeworkId === homeworkId && x.studentId === u.studentId).length === 1) hw.submitted = Math.min(hw.total, hw.submitted + 1);
      const { data: _d, ...out } = f;
      return wait(out, 400);
    },
    async download(fileId: string): Promise<Blob> {
      const f = mockFiles.find((x) => x.id === fileId);
      if (!f) throw new Error("File not found");
      const bin = atob(f.data); const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return wait(new Blob([bytes], { type: f.mimeType }), 100);
    },
    async removeFile(fileId: string) { const i = mockFiles.findIndex((x) => x.id === fileId); if (i >= 0) mockFiles.splice(i, 1); return wait(undefined, 150); },
  },

  notices: {
    list: async () => wait([...D.notices].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (a.date < b.date ? 1 : -1))),
    async create(n: Omit<Notice, "id" | "date">) { const item = { ...n, id: `n-n${D.notices.length + 1}`, date: D.TODAY }; D.notices.unshift(item); return wait(item, 500); },
  },

  approvals: {
    list: async () => wait(D.approvals),
    async decide(id: string, decision: "APPROVED" | "REJECTED", _note?: string) {
      const a = D.approvals.find((x) => x.id === id) as ApprovalRequest; a.status = decision;
      D.auditEvents.unshift({ id: `au-n${D.auditEvents.length + 1}`, at: new Date().toISOString().slice(0, 19), actor: "You", action: decision === "APPROVED" ? "APPROVE" : "REJECT", entity: "approval", summary: `${decision === "APPROVED" ? "Approved" : "Rejected"}: ${a.title}`, ip: "10.0.0.20" });
      return wait(a, 450);
    },
  },

  admissions: {
    /** Public enquiry form (no sign-in). Returns the reference the parent keeps. */
    async apply(a: { applicantName: string; gradeApplied: string; guardianName: string; phone: string; note?: string }) {
      const item: AdmissionApplication = { applicantName: a.applicantName, gradeApplied: a.gradeApplied, guardianName: a.guardianName, phone: a.phone, source: "WEBSITE", id: `adm-n${D.admissions.length + 1}`, createdAt: D.TODAY, stage: "INQUIRY" } as AdmissionApplication;
      D.admissions.unshift(item);
      return wait({ referenceNo: `APP-2026-${String(D.admissions.length).padStart(5, "0")}-DEMO0000` }, 400);
    },
    list: async () => wait(D.admissions),
    async move(id: string, stage: AdmissionStage) { const a = D.admissions.find((x) => x.id === id)!; a.stage = stage; return wait(a, 250); },
    async create(a: Omit<AdmissionApplication, "id" | "createdAt" | "stage">) { const item: AdmissionApplication = { ...a, id: `adm-n${D.admissions.length + 1}`, createdAt: D.TODAY, stage: "INQUIRY" }; D.admissions.unshift(item); return wait(item, 500); },
  },

  calendar: { events: async () => wait(D.events) },
  library: {
    books: async () => wait(D.books),
    issues: async () => wait(D.bookIssues.map((i) => ({ ...i, book: D.books.find((b) => b.id === i.bookId)!.title, student: studentById.get(i.studentId)!.fullName, className: sectionLabel(enrollmentOf(i.studentId)!.sectionId) }))),
  },
  transport: { routes: async () => wait(D.routes) },

  /** Writes that the HTTP API supports (calendar, staff, library, timetable, academics, settings, users, fees, exams). */
  admin: {
    changePassword: async (_current: string, _next: string): Promise<void> => wait(undefined, 400),
    twoStepSetup: async (): Promise<TwoStepSetup> => wait({ secret: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP", otpauthUrl: "otpauth://totp/Demo:demo?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Demo", account: "demo" }, 300),
    twoStepEnable: async (_code: string): Promise<{ recoveryCodes: string[] }> => wait({ recoveryCodes: Array.from({ length: 10 }, (_, i) => `DEMO-000${i}`) }, 300),
    twoStepDisable: async (_password: string, _code: string): Promise<void> => wait(undefined, 300),
    bulkParents: async (_b: { dryRun?: boolean }): Promise<BulkParentsResult> => wait({ families: 0, newAccounts: 0, newLinks: 0, childrenWithoutMobile: 0, phoneUsedByStaff: 0, withoutMobile: [], slips: [] }, 400),
    async createEvent(ev: Omit<CalendarEvent, "id">): Promise<CalendarEvent> { const e = { ...ev, id: `ev-n${D.events.length + 1}` }; D.events.push(e); return wait(e, 300); },
    createStaff: async (input: StaffCreateInput): Promise<{ id: string }> => wait({ id: `st-n${input.staffCode}` }, 400),
    async decideLeave(id: string, decision: "APPROVED" | "REJECTED") { const l = D.leaveRequests.find((x) => x.id === id); if (l) l.status = decision; return wait(l, 300); },
    issueBook: async (_i: { studentId: string; bookId?: string; code?: string }) => wait({ id: "ln-mock", accessionNo: "ACC-mock", dueOn: D.TODAY }, 300),
    returnBook: async (_code: string) => wait({ daysLate: 0, fine: 0 }, 300),
    setPeriod: async (sectionId: string, day: number, period: number, subjectId: string, staffId?: string | null) => wait({ sectionId, day, period, subjectId, staffId }, 300),
    createYear: async (y: { label: string; startDate: string; endDate: string; isCurrent?: boolean }) => wait({ ...y, id: "ay-new" }, 300),
    createGrade: async (g: { academicYearId: string; name: string; displayOrder: number }) => wait({ ...g, id: "gr-new" }, 300),
    createSection: async (sct: { gradeId: string; name: string; room?: string; capacity?: number }) => wait({ ...sct, id: "sec-new" }, 300),
    createSubject: async (sub: { academicYearId: string; code: string; name: string; kind?: "CORE" | "LANGUAGE" | "ELECTIVE" | "ACTIVITY" }) => wait({ ...sub, id: "sub-new" }, 300),
    school: async (): Promise<SchoolProfile> => wait({ name: "Aasiom", code: "AASIOM", udiseCode: "", affiliationNo: "", address: "", dpoContact: "", identityComplete: false }),
    saveSchool: async (p: Partial<Omit<SchoolProfile, "code" | "identityComplete">>) => wait({ name: "Aasiom", code: "AASIOM", ...p, dpoContact: p.dpoContact ?? "", identityComplete: true } as SchoolProfile, 300),
    masters: async (_type: string): Promise<{ id: string; value: string }[]> => wait([]),
    roles: async (): Promise<{ permissions: string[]; roles: Record<string, string[]> }> => wait({ permissions: [], roles: {} }),
    addMaster: async (_type: string, value: string) => wait({ id: `m-${value}`, value }, 200),
    removeMaster: async (_type: string, _id: string): Promise<void> => wait(undefined, 200),
    users: async (): Promise<UserAccount[]> => wait([]),
    createUser: async (u: UserCreateInput): Promise<UserAccount> => wait({ id: `u-${u.email ?? u.phone}`, email: u.email ?? "", fullName: u.fullName, role: u.role, title: u.title ?? "", studentIds: u.studentIds ?? [], status: "ACTIVE" }, 400),
    updateUser: async (id: string, patch: UserPatch) => wait({ id, ...patch }, 300),
    addFeeComponent: async (c: Omit<FeeComponent, "id">): Promise<FeeComponent> => wait({ ...c, id: "fc-new" }, 300),
    editFeeComponent: async (id: string, c: Partial<Omit<FeeComponent, "id">>) => wait({ id, ...c }, 300),
    billStudents: async (_b: BillInput): Promise<BillResult> => wait({ students: 0, invoices: 0, skipped: 0, perStudent: _b.annualAmount, perInstallment: [] }, 400),
    createExam: async (b: ExamCreateInput): Promise<Exam> => { const e: Exam = { id: `ex-${D.exams.length + 1}`, name: b.name, term: b.term as Exam["term"], startDate: b.startDate, endDate: b.endDate, maxMarks: b.maxMarks, status: "SCHEDULED" }; D.exams.push(e); return wait(e, 300); },
    setExamStatus: async (id: string, status: Exam["status"]) => { const e = D.exams.find((x) => x.id === id); if (e) e.status = status; return wait(e, 300); },
  },
  audit: { list: async () => wait(D.auditEvents) },

  dashboard: {
    async summary() {
      const active = D.students.filter((s) => s.status === "ACTIVE");
      const enr = D.enrollments.filter((e) => e.status === "ACTIVE");
      const gradeStrength = D.grades.map((g) => ({ grade: g.name.replace("Class ", "").replace("Jr. KG", "Jr KG").replace("Sr. KG", "Sr KG"), boys: enr.filter((e) => e.gradeId === g.id && studentById.get(e.studentId)!.gender === "M").length, girls: enr.filter((e) => e.gradeId === g.id && studentById.get(e.studentId)!.gender === "F").length }));
      return wait({
        students: active.length, boys: active.filter((s) => s.gender === "M").length, girls: active.filter((s) => s.gender === "F").length,
        staff: D.staff.filter((s) => s.status === "ACTIVE").length, teachers: D.staff.filter((s) => s.canTeach && s.status === "ACTIVE").length,
        sections: D.sections.length, attendanceToday: D.dailyAttendance.at(-1)!.present as number | null, staffAttendanceToday: D.dailyAttendance.at(-1)!.staff as number | null, staffOnLeaveToday: 2,
        pendingApprovals: D.approvals.filter((a) => a.status === "PENDING").length, newInquiries: D.admissions.filter((a) => a.stage === "INQUIRY").length,
        gradeStrength, daily: D.dailyAttendance,
      });
    },
  },
};

export type Api = typeof mockApi;
