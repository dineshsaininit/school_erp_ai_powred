/**
 * Replaces every student in a school with the records transcribed from paper admission forms.
 *
 *   npm run db:import-forms -- <bundle-dir> --replace-all-students [--rotate-demo-passwords] [--credentials-out <file>]
 *
 * <bundle-dir> holds students.json (format "aasiom-admission-forms/1") and photos/*.jpg.
 *
 * What it does, in one transaction:
 *  1. Removes all existing students of the school and everything hanging off them (enrollments, guardians and
 *     their links, attendance, fees and receipts, marks, homework submissions, library loans, HPC records,
 *     document requests, family messages, AI drafts about a student, photos). The audit trail is kept.
 *  2. Deactivates sign-in accounts that were linked to the removed students (demo parent / student logins).
 *  3. Loads the students, guardians (siblings share one guardian record), photos, and an ACTIVE enrollment in
 *     section A of "Class N" of the current academic year, roll numbers in name order.
 *
 * Safety: real children's data must not sit behind the published demo password. The import refuses to run
 * while any active account still signs in with it, unless --rotate-demo-passwords is given, which sets a new
 * random password on each such account, ends its sessions, and writes the new passwords to a file (mode 0600).
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { hashPassword, verifyPassword } from "../modules/auth/password";
import { newId } from "../common/util";
import type { Db, Tx } from "./db";
import * as T from "./schema";

export interface FormGuardian {
  key: string; relationship: "FATHER" | "MOTHER" | "GUARDIAN" | "OTHER"; fullName: string; isPrimary: boolean;
  phone?: string | null; altPhone?: string | null; occupation?: string | null; qualification?: string | null;
  aadhaarLast4?: string | null; photo?: string | null;
}
export interface FormStudent {
  ref: string; sourceRef: string; admissionNumber: string; currentClass: number; fullName: string; gender: "M" | "F";
  dateOfBirth?: string | null; placeOfBirth?: string | null; address?: string | null; city?: string | null; bloodGroup?: string | null;
  aadhaarLast4?: string | null; previousSchool?: string | null; motherName?: string | null; admittedClass?: string | null;
  formNumber?: string | null; admissionDate?: string | null; remarks?: string | null; photo?: string | null; guardians: FormGuardian[];
}
export interface FormBundle { format: string; students: FormStudent[] }

export interface ImportOptions {
  schoolId?: string;
  /** Passwords that must not remain usable once real data is loaded (the published demo password). */
  demoPasswords: string[];
  rotateDemoPasswords: boolean;
  /** Reads a photo by file name; null when missing. */
  readPhoto: (name: string) => Buffer | null;
}

const D4 = /^[0-9]{4}$/;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const clip = (s: string | null | undefined, n: number) => (s ? s.trim().slice(0, n) || null : null);

export function loadBundle(dir: string): FormBundle {
  const b = JSON.parse(readFileSync(join(dir, "students.json"), "utf8")) as FormBundle;
  if (b.format !== "aasiom-admission-forms/1" || !Array.isArray(b.students)) throw new Error("students.json is not an aasiom-admission-forms/1 bundle");
  return b;
}

/** Checks the bundle before touching the database. Returns a list of problems (empty = fine). */
export function validateBundle(b: FormBundle): string[] {
  const errs: string[] = [];
  const seen = new Set<string>();
  for (const s of b.students) {
    const at = `${s.ref} (${s.fullName})`;
    if (!/^[A-Za-z0-9/_-]{1,40}$/.test(s.admissionNumber)) errs.push(`${at}: bad admission number`);
    if (seen.has(s.admissionNumber.toLowerCase())) errs.push(`${at}: duplicate admission number`);
    seen.add(s.admissionNumber.toLowerCase());
    if (!s.fullName?.trim() || s.fullName.length > 150) errs.push(`${at}: name missing or too long`);
    if (s.gender !== "M" && s.gender !== "F") errs.push(`${at}: gender must be M or F`);
    if (!Number.isInteger(s.currentClass) || s.currentClass < 1 || s.currentClass > 12) errs.push(`${at}: bad class`);
    if (s.dateOfBirth && !ISO.test(s.dateOfBirth)) errs.push(`${at}: bad date of birth`);
    if (s.admissionDate && !ISO.test(s.admissionDate)) errs.push(`${at}: bad admission date`);
    if (s.aadhaarLast4 && !D4.test(s.aadhaarLast4)) errs.push(`${at}: Aadhaar must be stored as its last 4 digits only`);
    for (const g of s.guardians) {
      if (!g.fullName?.trim()) errs.push(`${at}: guardian without a name`);
      if (g.aadhaarLast4 && !D4.test(g.aadhaarLast4)) errs.push(`${at}: guardian Aadhaar must be its last 4 digits only`);
      if (!["FATHER", "MOTHER", "GUARDIAN", "OTHER"].includes(g.relationship)) errs.push(`${at}: bad relationship`);
    }
    if (s.guardians.filter((g) => g.isPrimary).length > 1) errs.push(`${at}: more than one primary guardian`);
  }
  return errs;
}

/** Active accounts of the school whose password is one of the given (published) passwords. */
export async function accountsWithPassword(db: Db | Tx, schoolId: string, passwords: string[]) {
  const rows = await db.select({ id: T.users.id, email: T.users.email, hash: T.users.passwordHash, role: T.schoolMemberships.role })
    .from(T.users).innerJoin(T.schoolMemberships, eq(T.schoolMemberships.userId, T.users.id))
    .where(and(eq(T.schoolMemberships.schoolId, schoolId), eq(T.users.status, "ACTIVE"), eq(T.schoolMemberships.status, "ACTIVE")));
  const out: { id: string; email: string; role: string }[] = [];
  for (const r of rows) {
    for (const pw of passwords) if (pw && await verifyPassword(pw, r.hash)) { out.push({ id: r.id, email: r.email, role: r.role }); break; }
  }
  return out;
}

/** A password that satisfies the app's policy: 16 chars with upper, lower, digit and symbol. */
export function randomPassword() {
  const raw = randomBytes(12).toString("base64url").replace(/[-_]/g, "x");
  return `${raw.slice(0, 6)}A${raw.slice(6, 11)}7#${raw.slice(11)}k`;
}

export async function importAdmissionForms(db: Db, bundle: FormBundle, opts: ImportOptions) {
  const errs = validateBundle(bundle);
  if (errs.length) throw new Error(`The bundle has ${errs.length} problem(s):\n  ${errs.slice(0, 20).join("\n  ")}`);

  const [school] = opts.schoolId
    ? await db.select().from(T.schools).where(eq(T.schools.id, opts.schoolId))
    : await db.select().from(T.schools).orderBy(asc(T.schools.createdAt)).limit(2);
  if (!school) throw new Error("No school found. Run the migrations and seed (or create the school) first.");
  const sid = school.id;

  const exposed = await accountsWithPassword(db, sid, opts.demoPasswords);
  if (exposed.length && !opts.rotateDemoPasswords) {
    throw new Error(`Refusing to load real student data: ${exposed.length} account(s) still use the published demo password `
      + `(${exposed.map((a) => a.email).join(", ")}). Re-run with --rotate-demo-passwords, or change those passwords first.`);
  }

  const [year] = await db.select().from(T.academicYears).where(and(eq(T.academicYears.schoolId, sid), eq(T.academicYears.isCurrent, true)));
  if (!year) throw new Error("The school has no current academic year.");
  const grades = await db.select().from(T.grades).where(and(eq(T.grades.schoolId, sid), eq(T.grades.academicYearId, year.id)));
  const sections = await db.select().from(T.sections).where(and(eq(T.sections.schoolId, sid), eq(T.sections.academicYearId, year.id)));
  const sectionOf = new Map<number, typeof T.sections.$inferSelect>();
  for (const c of new Set(bundle.students.map((s) => s.currentClass))) {
    const g = grades.find((x) => new RegExp(`^(class|std\\.?|grade)\\s*${c}$`, "i").test(x.name.trim()));
    const sec = g && sections.find((x) => x.gradeId === g.id && x.name.trim().toUpperCase() === "A");
    if (!sec) throw new Error(`No section "A" for "Class ${c}" in academic year ${year.label}. Create it first.`);
    sectionOf.set(c, sec);
  }

  const rotated: { email: string; role: string; password: string }[] = [];
  const summary = await db.transaction(async (tx) => {
    /* 1. remove the existing students and everything that depends on them */
    const old = (await tx.select({ id: T.students.id }).from(T.students).where(eq(T.students.schoolId, sid))).map((r) => r.id);
    const linkedUsers = old.length
      ? [...new Set((await tx.select({ u: T.userStudentLinks.userId }).from(T.userStudentLinks).where(eq(T.userStudentLinks.schoolId, sid))).map((r) => r.u))]
      : [];
    const bySchool = (t: { schoolId: unknown }) => eq(t.schoolId as never, sid);
    await tx.delete(T.familyMessages).where(bySchool(T.familyMessages));
    await tx.delete(T.aiDrafts).where(and(bySchool(T.aiDrafts), sql`${T.aiDrafts.payload} ? 'studentId'`));
    await tx.delete(T.documentRequests).where(bySchool(T.documentRequests));
    await tx.delete(T.loans).where(bySchool(T.loans));
    await tx.delete(T.bookIssues).where(bySchool(T.bookIssues));
    await tx.update(T.books).set({ available: sql`${T.books.copies}` }).where(bySchool(T.books)); // no book is out on loan any more
    await tx.delete(T.hpcParentFeedback).where(bySchool(T.hpcParentFeedback));
    await tx.delete(T.hpcObservations).where(bySchool(T.hpcObservations));
    await tx.delete(T.hpcCards).where(bySchool(T.hpcCards));
    await tx.delete(T.homeworkFiles).where(and(bySchool(T.homeworkFiles), sql`${T.homeworkFiles.studentId} is not null`));
    if (old.length) await tx.delete(T.homeworkSubmissions).where(inArray(T.homeworkSubmissions.studentId, old));
    await tx.delete(T.examMarks).where(bySchool(T.examMarks));
    await tx.delete(T.attendanceEntries).where(bySchool(T.attendanceEntries));
    await tx.delete(T.payments).where(bySchool(T.payments));
    await tx.delete(T.feeInvoices).where(bySchool(T.feeInvoices));
    await tx.delete(T.userStudentLinks).where(bySchool(T.userStudentLinks));
    await tx.delete(T.studentGuardians).where(bySchool(T.studentGuardians));
    await tx.delete(T.enrollments).where(bySchool(T.enrollments));
    await tx.delete(T.photos).where(bySchool(T.photos));
    await tx.delete(T.students).where(bySchool(T.students));
    await tx.delete(T.guardians).where(bySchool(T.guardians));
    await tx.delete(T.counters).where(and(bySchool(T.counters), sql`${T.counters.key} = 'receipt' or ${T.counters.key} like 'enrollment:%'`));

    /* 2. accounts that only existed to see the removed students (demo parent/student) can no longer sign in */
    let deactivated = 0;
    if (linkedUsers.length) {
      const members = await tx.select({ userId: T.schoolMemberships.userId }).from(T.schoolMemberships)
        .where(and(eq(T.schoolMemberships.schoolId, sid), inArray(T.schoolMemberships.userId, linkedUsers), inArray(T.schoolMemberships.role, ["PARENT", "STUDENT"])));
      const ids = members.map((m) => m.userId);
      if (ids.length) {
        await tx.update(T.schoolMemberships).set({ status: "INACTIVE" }).where(and(eq(T.schoolMemberships.schoolId, sid), inArray(T.schoolMemberships.userId, ids)));
        await tx.update(T.users).set({ status: "INACTIVE" }).where(inArray(T.users.id, ids));
        await tx.delete(T.sessions).where(inArray(T.sessions.userId, ids));
        deactivated = ids.length;
      }
    }

    /* 3. rotate any password that is still the published demo password */
    if (opts.rotateDemoPasswords) {
      for (const a of await accountsWithPassword(tx, sid, opts.demoPasswords)) {
        const password = randomPassword();
        await tx.update(T.users).set({ passwordHash: await hashPassword(password) }).where(eq(T.users.id, a.id));
        await tx.delete(T.sessions).where(eq(T.sessions.userId, a.id));
        rotated.push({ email: a.email, role: a.role, password });
      }
    }

    /* 4. load the forms */
    const guardianId = new Map<string, string>();
    const guardianRows: (typeof T.guardians.$inferInsert)[] = [];
    const linkRows: (typeof T.studentGuardians.$inferInsert)[] = [];
    const studentRows: (typeof T.students.$inferInsert)[] = [];
    const photoRows: (typeof T.photos.$inferInsert)[] = [];
    const missingPhotos: string[] = [];
    const addPhoto = (ownerType: "STUDENT" | "GUARDIAN", ownerId: string, name?: string | null) => {
      if (!name || photoRows.some((p) => p.ownerType === ownerType && p.ownerId === ownerId)) return;
      const data = opts.readPhoto(name);
      if (!data) { missingPhotos.push(name); return; }
      photoRows.push({ id: newId("ph"), schoolId: sid, ownerType, ownerId, mimeType: "image/jpeg", size: data.length, data });
    };
    const ids = new Map<string, string>();
    for (const s of bundle.students) {
      const id = newId("stu");
      ids.set(s.ref, id);
      const admissionDate = s.admissionDate && ISO.test(s.admissionDate) ? s.admissionDate : year.startDate;
      studentRows.push({
        id, schoolId: sid, fullName: s.fullName.trim(), admissionNumber: s.admissionNumber, dateOfBirth: s.dateOfBirth || null, gender: s.gender,
        bloodGroup: clip(s.bloodGroup, 5), address: clip(s.address, 300), city: clip(s.city, 80), admissionDate, status: "ACTIVE",
        placeOfBirth: clip(s.placeOfBirth, 80), previousSchool: clip(s.previousSchool, 200), motherName: clip(s.motherName, 80),
        aadhaarLast4: s.aadhaarLast4 || null, admittedClass: clip(s.admittedClass, 40), formNumber: clip(s.formNumber, 20),
        sourceRef: clip(s.sourceRef, 120), remarks: clip(s.remarks, 1000),
      });
      addPhoto("STUDENT", id, s.photo);
      for (const g of s.guardians) {
        let gid = guardianId.get(g.key);
        if (!gid) {
          gid = newId("gu");
          guardianId.set(g.key, gid);
          guardianRows.push({
            id: gid, schoolId: sid, fullName: g.fullName.trim().slice(0, 150), phone: clip(g.phone, 20), altPhone: clip(g.altPhone, 20),
            occupation: clip(g.occupation, 80), qualification: clip(g.qualification, 80), aadhaarLast4: g.aadhaarLast4 || null,
          });
        }
        if (!linkRows.some((l) => l.studentId === id && l.guardianId === gid)) {
          linkRows.push({ schoolId: sid, studentId: id, guardianId: gid, relationship: g.relationship, isPrimary: g.isPrimary });
        }
        addPhoto("GUARDIAN", gid, g.photo);
      }
    }
    const chunks = async <R>(rows: R[], n: number, f: (c: R[]) => Promise<unknown>) => { for (let i = 0; i < rows.length; i += n) await f(rows.slice(i, i + n)); };
    await chunks(studentRows, 200, (c) => tx.insert(T.students).values(c));
    await chunks(guardianRows, 300, (c) => tx.insert(T.guardians).values(c));
    await chunks(linkRows, 500, (c) => tx.insert(T.studentGuardians).values(c));
    await chunks(photoRows, 25, (c) => tx.insert(T.photos).values(c));

    // Enrollments: section A of the class; start on the form date if that falls inside the year.
    const yy = year.label.slice(2, 4);
    let n = 0;
    const enrollRows: (typeof T.enrollments.$inferInsert)[] = [];
    for (const [cls, sec] of [...sectionOf.entries()].sort((a, b) => a[0] - b[0])) {
      const inClass = bundle.students.filter((s) => s.currentClass === cls).sort((a, b) => a.fullName.localeCompare(b.fullName));
      inClass.forEach((s, i) => {
        const start = s.admissionDate && s.admissionDate > year.startDate && s.admissionDate <= year.endDate ? s.admissionDate : year.startDate;
        enrollRows.push({
          id: newId("enr"), schoolId: sid, studentId: ids.get(s.ref)!, academicYearId: year.id, gradeId: sec.gradeId, sectionId: sec.id,
          enrollmentNumber: `EN${yy}-${String(++n).padStart(4, "0")}`, rollNumber: i + 1, startDate: start, status: "ACTIVE",
        });
      });
      if (inClass.length > sec.capacity) await tx.update(T.sections).set({ capacity: inClass.length }).where(eq(T.sections.id, sec.id));
    }
    await chunks(enrollRows, 500, (c) => tx.insert(T.enrollments).values(c));
    await tx.insert(T.counters).values({ schoolId: sid, key: `enrollment:${year.id}`, value: n });

    await tx.insert(T.auditEvents).values({
      id: newId("au"), schoolId: sid, actor: "Data import", action: "CREATE", entity: "student",
      summary: `Replaced ${old.length} students with ${studentRows.length} from admission forms (${guardianRows.length} guardians, ${photoRows.length} photos)`
        + (rotated.length ? `; rotated ${rotated.length} demo password(s)` : "") + (deactivated ? `; deactivated ${deactivated} linked account(s)` : ""),
    });
    return {
      removedStudents: old.length, students: studentRows.length, guardians: guardianRows.length, links: linkRows.length,
      photos: photoRows.length, missingPhotos, enrollments: enrollRows.length, deactivatedAccounts: deactivated,
    };
  });
  return { ...summary, rotated };
}

/** CLI entry: npm run db:import-forms -- <dir> --replace-all-students [--rotate-demo-passwords] [--credentials-out <file>] */
export async function runImportCli(db: Db, args: string[]) {
  const dir = args.find((a) => !a.startsWith("--"));
  if (!dir || !existsSync(join(dir, "students.json"))) throw new Error("usage: import-forms <bundle-dir> --replace-all-students [--rotate-demo-passwords] [--credentials-out <file>]");
  if (!args.includes("--replace-all-students")) throw new Error("This replaces ALL students of the school. Add --replace-all-students to confirm.");
  const outIdx = args.indexOf("--credentials-out");
  const credOut = outIdx >= 0 ? args[outIdx + 1] : join(".data", `rotated-passwords-${new Date().toISOString().slice(0, 10)}.txt`);
  const bundle = loadBundle(dir);
  const demo = [...new Set(["Aasiom@2026", process.env.SEED_DEMO_PASSWORD ?? ""].filter(Boolean))];
  const r = await importAdmissionForms(db, bundle, {
    demoPasswords: demo,
    rotateDemoPasswords: args.includes("--rotate-demo-passwords"),
    readPhoto: (name) => {
      const p = join(dir, "photos", name.replace(/[^\w.-]/g, ""));
      return existsSync(p) ? readFileSync(p) : null;
    },
  });
  console.log(`Removed ${r.removedStudents} students. Loaded ${r.students} students, ${r.guardians} guardians, ${r.photos} photos, ${r.enrollments} enrollments.`);
  if (r.deactivatedAccounts) console.log(`Deactivated ${r.deactivatedAccounts} parent/student account(s) that were linked to the removed students.`);
  if (r.missingPhotos.length) console.log(`Photos named in the bundle but not found: ${r.missingPhotos.length}`);
  if (r.rotated.length) {
    writeFileSync(credOut, `New passwords set ${new Date().toISOString()} (the old demo password no longer works)\n\n`
      + r.rotated.map((a) => `${a.role.padEnd(12)} ${a.email.padEnd(28)} ${a.password}`).join("\n") + "\n", { mode: 0o600 });
    chmodSync(credOut, 0o600);
    console.log(`Rotated ${r.rotated.length} demo password(s). New passwords written to ${credOut} — store them safely and delete the file.`);
  }
}
