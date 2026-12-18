/**
 * Loads the school's fee registers (Excel sheets, turned into a JSON plan) into the database.
 *
 *   npm run db:import-fees -- <plan.json>            dry run: shows what would change, changes nothing
 *   npm run db:import-fees -- <plan.json> --apply    makes the changes (one transaction; all or nothing)
 *
 * The plan (see .data/_incoming/fee-import-plan.json) holds:
 *  - academicYears   past years to add (inactive), so their fees can be kept as history
 *  - addClasses      classes missing from the current year (e.g. Class 11), with their sections
 *  - replaceUnpaidInvoicesOfYear   removes that year's placeholder bills that have no money recorded against them
 *  - newStudents     students on the fee sheet who are not in the system yet (enrolled in the current year)
 *  - invoices        one fee line per student per year: total, discount, amount received so far
 *  - phoneFills      parent mobile numbers to fill in where the system has none (never overwrites)
 *
 * Running it again is safe: students already added (same name and class) and fee lines already present
 * (same student and fee name) are skipped. It refuses to remove a bill that has any payment against it.
 * Students are referred to by admission number, so the same plan works on a copy of the live database.
 */
import { readFileSync } from "node:fs";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { newId } from "../common/util";
import { invoiceStatus } from "../modules/students/students.service";
import type { Db, Tx } from "./db";
import * as T from "./schema";

/** An existing student by admission number (with the name expected, checked before anything changes), or a new one. */
type Ref = { adm: string; name?: string } | { new: string };
export interface FeePlan {
  version: 1;
  source: string;
  academicYears: { label: string; startDate: string; endDate: string }[];
  addClasses: { name: string; displayOrder: number; sections: string[] }[];
  replaceUnpaidInvoicesOfYear?: string;
  newStudents: { key: string; fullName: string; gender: "M" | "F"; className: string; remarks: string;
    guardian: { fullName: string; relationship: "FATHER" | "MOTHER" | "GUARDIAN" | "OTHER"; phone: string | null; altPhone: string | null } }[];
  invoices: { student: Ref; year: string; installment: string; dueDate: string; amount: number; concession: number; paid: number; note: string }[];
  /** The school charges tuition only: remove every other fee head from the fee structure. */
  onlyTuitionFee?: boolean;
  phoneFills: { adm: string; relationship: "FATHER" | "MOTHER"; phone: string }[];
  report?: Record<string, string[]>;
}

class DryRun extends Error {}
const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const PHONE = /^[6-9]\d{9}$/;

function check(plan: FeePlan) {
  const errs: string[] = [];
  if (plan.version !== 1) errs.push("unknown plan version");
  for (const y of plan.academicYears) if (!/^\d{4}-\d{2}$/.test(y.label) || !ISO.test(y.startDate) || !ISO.test(y.endDate)) errs.push(`bad year ${y.label}`);
  const keys = new Set<string>();
  for (const s of plan.newStudents) {
    if (keys.has(s.key)) errs.push(`duplicate new student key ${s.key}`);
    keys.add(s.key);
    if (!s.fullName.trim() || s.fullName.length > 150) errs.push(`bad name ${s.key}`);
    if (s.gender !== "M" && s.gender !== "F") errs.push(`bad gender ${s.key}`);
    for (const p of [s.guardian.phone, s.guardian.altPhone]) if (p && !PHONE.test(p)) errs.push(`bad phone ${p} (${s.fullName})`);
  }
  for (const i of plan.invoices) {
    const who = "adm" in i.student ? i.student.adm : i.student.new;
    if ("new" in i.student && !keys.has(i.student.new)) errs.push(`invoice for unknown new student ${i.student.new}`);
    if (!ISO.test(i.dueDate) || !i.installment.trim()) errs.push(`bad invoice ${who} ${i.year}`);
    if (!(Number.isInteger(i.amount) && i.amount >= 0 && i.concession >= 0 && i.concession <= i.amount && i.paid >= 0 && i.paid <= i.amount - i.concession)) errs.push(`bad amounts ${who} ${i.year}`);
  }
  for (const f of plan.phoneFills) if (!PHONE.test(f.phone)) errs.push(`bad phone ${f.phone}`);
  if (errs.length) throw new Error(`The plan has problems; nothing was changed:\n  ${errs.slice(0, 30).join("\n  ")}`);
}

export async function importFees(db: Db, plan: FeePlan, opts: { apply: boolean }) {
  check(plan);
  const out = { yearsAdded: 0, classesAdded: 0, placeholderBillsRemoved: 0, studentsAdded: 0, studentsAlreadyThere: 0, guardiansAdded: 0,
    guardiansLinked: 0, enrollments: 0, invoicesAdded: 0, invoicesAlreadyThere: 0, phonesFilled: 0, staffWardsMarked: 0, feeHeadsRemoved: 0, missingStudents: [] as string[] };
  try {
    await db.transaction(async (tx: Tx) => {
      const schools = await tx.select().from(T.schools);
      if (schools.length !== 1) throw new Error(`Expected one school in the database, found ${schools.length}`);
      const sid = schools[0].id;
      const [cur] = await tx.select().from(T.academicYears).where(and(eq(T.academicYears.schoolId, sid), eq(T.academicYears.isCurrent, true)));
      if (!cur) throw new Error("Set a current academic year first");

      /* 1. past academic years */
      for (const y of plan.academicYears) {
        const [e] = await tx.select().from(T.academicYears).where(and(eq(T.academicYears.schoolId, sid), eq(T.academicYears.label, y.label)));
        if (!e) { await tx.insert(T.academicYears).values({ id: newId("ay"), schoolId: sid, label: y.label, startDate: y.startDate, endDate: y.endDate, status: "INACTIVE", isCurrent: false }); out.yearsAdded++; }
      }
      const years = new Map((await tx.select().from(T.academicYears).where(eq(T.academicYears.schoolId, sid))).map((y) => [y.label, y]));
      for (const i of plan.invoices) if (!years.has(i.year)) throw new Error(`Academic year ${i.year} is not in the database and not in the plan`);

      /* 2. missing classes in the current year */
      for (const c of plan.addClasses) {
        const [g] = await tx.select().from(T.grades).where(and(eq(T.grades.academicYearId, cur.id), sql`lower(${T.grades.name}) = ${c.name.toLowerCase()}`));
        if (g) continue;
        const gid = newId("g");
        await tx.insert(T.grades).values({ id: gid, schoolId: sid, academicYearId: cur.id, name: c.name, displayOrder: c.displayOrder });
        for (const s of c.sections) await tx.insert(T.sections).values({ id: newId("sec"), schoolId: sid, academicYearId: cur.id, gradeId: gid, name: s });
        out.classesAdded++;
      }
      const grades = await tx.select().from(T.grades).where(eq(T.grades.academicYearId, cur.id));
      const sections = await tx.select().from(T.sections).where(eq(T.sections.academicYearId, cur.id)).orderBy(asc(T.sections.name));
      const sectionFor = (className: string) => {
        const g = grades.find((x) => x.name.toLowerCase() === className.toLowerCase());
        const s = g && (sections.find((x) => x.gradeId === g.id && x.name.toUpperCase() === "A") ?? sections.find((x) => x.gradeId === g.id));
        if (!s) throw new Error(`Class "${className}" has no section in ${cur.label}`);
        return s;
      };

      /* 3. remove the placeholder bills of the year being replaced */
      if (plan.replaceUnpaidInvoicesOfYear) {
        const y = years.get(plan.replaceUnpaidInvoicesOfYear);
        if (!y) throw new Error(`Year ${plan.replaceUnpaidInvoicesOfYear} not found`);
        const names = new Set(plan.invoices.filter((i) => i.year === y.label).map((i) => i.installment.toLowerCase()));
        const inYear = (await tx.select().from(T.feeInvoices).where(eq(T.feeInvoices.schoolId, sid)))
          .filter((i) => (i.academicYearId ?? cur.id) === y.id && !names.has(i.installment.toLowerCase()));
        if (inYear.length) {
          const paidIds = new Set((await tx.select({ id: T.payments.invoiceId }).from(T.payments).where(inArray(T.payments.invoiceId, inYear.map((i) => i.id)))).map((r) => r.id));
          const withMoney = inYear.filter((i) => i.paid > 0 || paidIds.has(i.id));
          if (withMoney.length) throw new Error(`${withMoney.length} ${y.label} bills already have money recorded against them (e.g. "${withMoney[0].installment}"). Nothing was changed. Remove "replaceUnpaidInvoicesOfYear" from the plan, or sort those bills out first.`);
          for (let k = 0; k < inYear.length; k += 500) await tx.delete(T.feeInvoices).where(inArray(T.feeInvoices.id, inYear.slice(k, k + 500).map((i) => i.id)));
          out.placeholderBillsRemoved = inYear.length;
        }
      }

      /* 4. new students (enrolled in the current year) */
      const existing = await tx.select({ id: T.students.id, name: T.students.fullName, adm: T.students.admissionNumber, gradeId: T.enrollments.gradeId })
        .from(T.students).leftJoin(T.enrollments, and(eq(T.enrollments.studentId, T.students.id), eq(T.enrollments.status, "ACTIVE")))
        .where(eq(T.students.schoolId, sid));
      const byAdm = new Map(existing.map((s) => [s.adm.toLowerCase(), s.id]));
      const newIds = new Map<string, string>();
      let admNo = existing.reduce((m, s) => Math.max(m, Number(/^IOS-(\d+)$/i.exec(s.adm)?.[1] ?? 0)), 0);
      const guardianByPhone = new Map<string, { id: string; rel: string }[]>();
      const gs = await tx.select({ id: T.guardians.id, phone: T.guardians.phone, alt: T.guardians.altPhone, rel: T.studentGuardians.relationship })
        .from(T.guardians).innerJoin(T.studentGuardians, eq(T.studentGuardians.guardianId, T.guardians.id)).where(eq(T.guardians.schoolId, sid));
      const addPhone = (p: string | null, g: { id: string; rel: string }) => { if (!p) return; const l = guardianByPhone.get(p) ?? []; if (!l.some((x) => x.id === g.id)) l.push(g); guardianByPhone.set(p, l); };
      for (const g of gs) { addPhone(g.phone, g); addPhone(g.alt, g); }
      const yy = cur.label.slice(2, 4);
      let enr = 0;
      for (const r of await tx.select({ no: T.enrollments.enrollmentNumber }).from(T.enrollments).where(eq(T.enrollments.schoolId, sid))) {
        const m = new RegExp(`^EN${yy}-(\\d+)$`).exec(r.no); if (m) enr = Math.max(enr, Number(m[1]));
      }
      const [ctr] = await tx.select().from(T.counters).where(and(eq(T.counters.schoolId, sid), eq(T.counters.key, `enrollment:${cur.id}`)));
      if (ctr) enr = Math.max(enr, ctr.value);
      const rolls = new Map<string, number>();
      for (const s of plan.newStudents) {
        const sec = sectionFor(s.className);
        const same = existing.find((e) => norm(e.name) === norm(s.fullName) && e.gradeId === sec.gradeId);
        if (same) { newIds.set(s.key, same.id); out.studentsAlreadyThere++; continue; }
        const id = newId("stu");
        newIds.set(s.key, id);
        const adm = `IOS-${String(++admNo).padStart(4, "0")}`;
        await tx.insert(T.students).values({ id, schoolId: sid, fullName: s.fullName.trim(), admissionNumber: adm, gender: s.gender, admissionDate: cur.startDate,
          status: "ACTIVE", sourceRef: plan.source.slice(0, 120), remarks: s.remarks.slice(0, 1000), admittedClass: s.className });
        existing.push({ id, name: s.fullName, adm, gradeId: sec.gradeId });
        out.studentsAdded++;
        // siblings: link the guardians already in the school who have the same mobile number
        const phones = [s.guardian.phone, s.guardian.altPhone].filter((p): p is string => !!p);
        const linked = [...new Map(phones.flatMap((p) => guardianByPhone.get(p) ?? []).map((g) => [g.id, g])).values()];
        if (linked.length) {
          for (const [k, g] of linked.entries()) await tx.insert(T.studentGuardians).values({ schoolId: sid, studentId: id, guardianId: g.id, relationship: g.rel as "FATHER", isPrimary: k === 0 }).onConflictDoNothing();
          out.guardiansLinked += linked.length;
        } else if (s.guardian.fullName.trim()) {
          const gid = newId("gu");
          await tx.insert(T.guardians).values({ id: gid, schoolId: sid, fullName: s.guardian.fullName.trim().slice(0, 150), phone: s.guardian.phone, altPhone: s.guardian.altPhone });
          await tx.insert(T.studentGuardians).values({ schoolId: sid, studentId: id, guardianId: gid, relationship: s.guardian.relationship, isPrimary: true });
          for (const p of phones) addPhone(p, { id: gid, rel: s.guardian.relationship });
          out.guardiansAdded++;
        }
        if (!rolls.has(sec.id)) {
          const [m] = await tx.select({ m: sql<number>`coalesce(max(${T.enrollments.rollNumber}), 0)` }).from(T.enrollments)
            .where(and(eq(T.enrollments.sectionId, sec.id), eq(T.enrollments.status, "ACTIVE")));
          rolls.set(sec.id, Number(m.m));
        }
        const roll = rolls.get(sec.id)! + 1; rolls.set(sec.id, roll);
        await tx.insert(T.enrollments).values({ id: newId("enr"), schoolId: sid, studentId: id, academicYearId: cur.id, gradeId: sec.gradeId, sectionId: sec.id,
          enrollmentNumber: `EN${yy}-${String(++enr).padStart(4, "0")}`, rollNumber: roll, startDate: cur.startDate, status: "ACTIVE" });
        out.enrollments++;
      }
      // section capacity must hold everyone now in it
      await tx.execute(sql`update sections s set capacity = c.n from (select section_id, count(*)::int n from enrollments where status = 'ACTIVE' group by section_id) c
        where c.section_id = s.id and s.school_id = ${sid} and s.capacity < c.n`);
      await tx.insert(T.counters).values({ schoolId: sid, key: `enrollment:${cur.id}`, value: enr })
        .onConflictDoUpdate({ target: [T.counters.schoolId, T.counters.key], set: { value: enr } });

      /* 5. fee lines */
      const studentId = (r: Ref) => ("adm" in r ? byAdm.get(r.adm.toLowerCase()) : newIds.get(r.new));
      // On another copy of the data (e.g. the live database) an admission number could belong to a different child:
      // stop if any name the plan expects does not match the record.
      const nameOf = new Map(existing.map((e) => [e.id, e.name]));
      const wrong = new Set<string>();
      for (const i of plan.invoices) {
        if (!("adm" in i.student) || !i.student.name) continue;
        const id = byAdm.get(i.student.adm.toLowerCase());
        if (id && norm(nameOf.get(id) ?? "") !== norm(i.student.name)) wrong.add(`${i.student.adm}: plan says "${i.student.name}", database has "${nameOf.get(id)}"`);
      }
      if (wrong.size) throw new Error(`${wrong.size} admission numbers belong to a different student in this database, so nothing was changed:\n  ${[...wrong].slice(0, 15).join("\n  ")}`);
      const have = new Set((await tx.select({ s: T.feeInvoices.studentId, n: T.feeInvoices.installment }).from(T.feeInvoices).where(eq(T.feeInvoices.schoolId, sid)))
        .map((r) => `${r.s}|${r.n.toLowerCase()}`));
      const rows: (typeof T.feeInvoices.$inferInsert)[] = [];
      for (const i of plan.invoices) {
        const st = studentId(i.student);
        if (!st) { out.missingStudents.push("adm" in i.student ? i.student.adm : i.student.new); continue; }
        const k = `${st}|${i.installment.toLowerCase()}`;
        if (have.has(k)) { out.invoicesAlreadyThere++; continue; }
        have.add(k);
        rows.push({ id: newId("inv"), schoolId: sid, studentId: st, academicYearId: years.get(i.year)!.id, installment: i.installment, dueDate: i.dueDate,
          amount: i.amount, concession: i.concession, paid: i.paid, status: invoiceStatus(i), note: i.note.slice(0, 300) || null });
      }
      if (out.missingStudents.length) throw new Error(`${out.missingStudents.length} students in the plan are not in the database (e.g. ${out.missingStudents.slice(0, 5).join(", ")}). Nothing was changed.`);
      for (let k = 0; k < rows.length; k += 500) await tx.insert(T.feeInvoices).values(rows.slice(k, k + 500));
      out.invoicesAdded = rows.length;

      /* 6. fill missing parent mobile numbers */
      for (const f of plan.phoneFills) {
        const st = byAdm.get(f.adm.toLowerCase()); if (!st) continue;
        const [g] = await tx.select({ id: T.guardians.id, phone: T.guardians.phone }).from(T.studentGuardians).innerJoin(T.guardians, eq(T.guardians.id, T.studentGuardians.guardianId))
          .where(and(eq(T.studentGuardians.studentId, st), eq(T.studentGuardians.relationship, f.relationship)));
        if (g && !g.phone) { await tx.update(T.guardians).set({ phone: f.phone }).where(eq(T.guardians.id, g.id)); out.phonesFilled++; }
      }

      /* 7. children of staff (marked yellow in the register, 35% concession) get the mark, so next year's bills include it */
      const wards = [...new Set(plan.invoices.filter((i) => i.year === cur.label && /teacher.?s ward/i.test(i.note)).map((i) => studentId(i.student)).filter((x): x is string => !!x))];
      if (wards.length) out.staffWardsMarked = (await tx.update(T.students).set({ isStaffWard: true }).where(and(inArray(T.students.id, wards), eq(T.students.isStaffWard, false))).returning({ id: T.students.id })).length;

      /* 8. only the tuition fee stays in the fee structure */
      if (plan.onlyTuitionFee) out.feeHeadsRemoved = (await tx.delete(T.feeComponents).where(and(eq(T.feeComponents.schoolId, sid), sql`${T.feeComponents.name} !~* 'tuition'`)).returning({ id: T.feeComponents.id })).length;

      const changed = out.staffWardsMarked + out.feeHeadsRemoved + out.yearsAdded + out.classesAdded + out.placeholderBillsRemoved + out.studentsAdded + out.invoicesAdded + out.phonesFilled;
      if (changed) await tx.insert(T.auditEvents).values({ id: newId("au"), schoolId: sid, actor: "Data import", action: "CREATE", entity: "fee_invoice",
        summary: `Fee register import (${plan.source}): ${out.invoicesAdded} fee lines, ${out.studentsAdded} new students, ${out.placeholderBillsRemoved} placeholder bills removed, ${out.phonesFilled} mobile numbers filled` });
      if (!opts.apply) throw new DryRun();
    });
  } catch (e) {
    if (!(e instanceof DryRun)) throw e;
  }
  return out;
}

export async function runImportFeesCli(db: Db, args: string[]) {
  const file = args.find((a) => !a.startsWith("--"));
  if (!file) throw new Error("usage: npm run db:import-fees -- <plan.json> [--apply]");
  const plan = JSON.parse(readFileSync(file, "utf8")) as FeePlan;
  const apply = args.includes("--apply");
  const r = await importFees(db, plan, { apply });
  console.log(`${apply ? "Done" : "Dry run (nothing changed; add --apply to make these changes)"}:
  academic years added ......... ${r.yearsAdded}
  classes added ................ ${r.classesAdded}
  placeholder bills removed .... ${r.placeholderBillsRemoved}
  students added ............... ${r.studentsAdded} (already there: ${r.studentsAlreadyThere})
  guardians added / linked ..... ${r.guardiansAdded} / ${r.guardiansLinked}
  enrollments added ............ ${r.enrollments}
  fee lines added .............. ${r.invoicesAdded} (already there: ${r.invoicesAlreadyThere})
  mobile numbers filled ........ ${r.phonesFilled}
  staff wards marked ........... ${r.staffWardsMarked}
  other fee heads removed ...... ${r.feeHeadsRemoved}`);
  return r;
}
