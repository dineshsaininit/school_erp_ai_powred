/**
 * Loads the records transcribed from paper admission forms into a school.
 *
 *   npm run db:import-forms -- <bundle-dir> --replace-all-students [--rotate-demo-passwords] [--credentials-out <file>]
 *   npm run db:import-forms -- <bundle-dir> --add-new-students     [--rotate-demo-passwords] [--credentials-out <file>]
 *
 * --add-new-students keeps every student already in the school (and their attendance, fees, marks, logins …) and
 * only adds the bundle's students whose admission number is not in the school yet. A parent whose name and phone
 * match an existing guardian is linked to that guardian (siblings across old and new forms). New students get the
 * next roll numbers in their section and the next enrollment numbers. If an admission number already exists but
 * belongs to a different form, the import stops without changing anything.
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
/** Optional identity of the school the forms belong to; applied to the school when present. */
export interface FormSchool { name?: string; code?: string; address?: string }
export interface FormBundle { format: string; school?: FormSchool; students: FormStudent[] }

export interface ImportOptions {
  schoolId?: string;
  /** Passwords that must not remain usable once real data is loaded (the published demo password). */
  demoPasswords: string[];
  rotateDemoPasswords: boolean;
  /** "replace" (default) removes all students first; "add" keeps them and adds only new admission numbers. */
  mode?: "replace" | "add";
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
  const rows = await db.select({ id: T.users.id, email: T.users.email, phone: T.users.phone, hash: T.users.passwordHash, role: T.schoolMemberships.role })
    .from(T.users).innerJoin(T.schoolMemberships, eq(T.schoolMemberships.userId, T.users.id))
    .where(and(eq(T.schoolMemberships.schoolId, schoolId), eq(T.users.status, "ACTIVE"), eq(T.schoolMemberships.status, "ACTIVE")));
  const out: { id: string; email: string; role: string }[] = [];
  for (const r of rows) {
    for (const pw of passwords) if (pw && await verifyPassword(pw, r.hash)) { out.push({ id: r.id, email: r.email ?? r.phone ?? r.id, role: r.role }); break; }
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

  const add = opts.mode === "add";
  let incoming = bundle.students;
  let skipped = 0;
  if (add) {
    const existing = await db.select({ adm: T.students.admissionNumber, src: T.students.sourceRef, name: T.students.fullName })
      .from(T.students).where(eq(T.students.schoolId, sid));
    const byAdm = new Map(existing.map((e) => [e.adm.toLowerCase(), e]));
    const conflicts: string[] = [];
    incoming = bundle.students.filter((s) => {
      const e = byAdm.get(s.admissionNumber.toLowerCase());
      if (!e) return true;
      if ((e.src ?? "") !== s.sourceRef) conflicts.push(`${s.admissionNumber}: school has "${e.name}" (${e.src ?? "no form"}), bundle has "${s.fullName}" (${s.sourceRef})`);
      return false;
    });
    if (conflicts.length) throw new Error(`Admission numbers already used by other students (${conflicts.length}):\n  ${conflicts.slice(0, 20).join("\n  ")}`);
    skipped = bundle.students.length - incoming.length;
  }
  const grades = await db.select().from(T.grades).where(and(eq(T.grades.schoolId, sid), eq(T.grades.academicYearId, year.id)));
  const sections = await db.select().from(T.sections).where(and(eq(T.sections.schoolId, sid), eq(T.sections.academicYearId, year.id)));
  const sectionOf = new Map<number, typeof T.sections.$inferSelect>();
  for (const c of new Set(incoming.map((s) => s.currentClass))) {
    const g = grades.find((x) => new RegExp(`^(class|std\\.?|grade)\\s*${c}$`, "i").test(x.name.trim()));
    const sec = g && sections.find((x) => x.gradeId === g.id && x.name.trim().toUpperCase() === "A");
    if (!sec) throw new Error(`No section "A" for "Class ${c}" in academic year ${year.label}. Create it first.`);
    sectionOf.set(c, sec);
  }

  const rotated: { email: string; role: string; password: string }[] = [];
  const summary = await db.transaction(async (tx) => {
    /* 1. remove the existing students and everything that depends on them (replace mode only) */
    const old = add ? [] : (await tx.select({ id: T.students.id }).from(T.students).where(eq(T.students.schoolId, sid))).map((r) => r.id);
    let deactivated = 0;
    if (!add) {
    const linkedUsers = old.length
      ? [...new Set((await tx.select({ u: T.userStudentLinks.userId }).from(T.userStudentLinks).where(eq(T.userStudentLinks.schoolId, sid))).map((r) => r.u))]
      : [];
    const bySchool = (t: { schoolId: unknown }) => eq(t.schoolId as never, sid);
    await tx.delete(T.familyMessages).where(bySchool(T.familyMessages));
    await tx.delete(T.aiDrafts).where(and(bySchool(T.aiDrafts), sql`${T.aiDrafts.payload} ? 'studentId'`));
    await tx.delete(T.documentRequests).where(bySchool(T.documentRequests));
    await tx.delete(T.studentDocuments).where(bySchool(T.studentDocuments));
    await tx.update(T.expenses).set({ studentId: null }).where(bySchool(T.expenses));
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
    } // end replace-only steps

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
    const photoOwners = new Set<string>();
    const existingGuardian = new Map<string, string>(); // "<name letters>|<phone>" -> id of a guardian already in the school
    const personKey = (name: string, phone?: string | null) => (phone ? `${name.toLowerCase().replace(/[^a-z]/g, "")}|${phone.replace(/\D/g, "")}` : "");
    if (add) {
      // reuse a guardian already in the school when the name and phone match (a sibling on an older form)
      const gs = await tx.select({ id: T.guardians.id, name: T.guardians.fullName, phone: T.guardians.phone }).from(T.guardians).where(eq(T.guardians.schoolId, sid));
      for (const g of gs) if (g.phone) existingGuardian.set(personKey(g.name, g.phone), g.id);
      const ps = await tx.select({ t: T.photos.ownerType, o: T.photos.ownerId }).from(T.photos).where(eq(T.photos.schoolId, sid));
      for (const ph of ps) photoOwners.add(`${ph.t}:${ph.o}`);
    }
    let reusedGuardians = 0;
    const guardianRows: (typeof T.guardians.$inferInsert)[] = [];
    const linkRows: (typeof T.studentGuardians.$inferInsert)[] = [];
    const studentRows: (typeof T.students.$inferInsert)[] = [];
    const photoRows: (typeof T.photos.$inferInsert)[] = [];
    const missingPhotos: string[] = [];
    const addPhoto = (ownerType: "STUDENT" | "GUARDIAN", ownerId: string, name?: string | null) => {
      if (!name || photoOwners.has(`${ownerType}:${ownerId}`) || photoRows.some((p) => p.ownerType === ownerType && p.ownerId === ownerId)) return;
      const data = opts.readPhoto(name);
      if (!data) { missingPhotos.push(name); return; }
      photoRows.push({ id: newId("ph"), schoolId: sid, ownerType, ownerId, mimeType: "image/jpeg", size: data.length, data });
    };
    const ids = new Map<string, string>();
    for (const s of incoming) {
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
        if (!gid && add) {
          gid = existingGuardian.get(personKey(g.fullName.trim(), g.phone)) || undefined;
          if (gid) { guardianId.set(g.key, gid); reusedGuardians++; }
        }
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
    if (add) { // continue after the highest enrollment number already issued this year
      const nums = await tx.select({ no: T.enrollments.enrollmentNumber }).from(T.enrollments).where(eq(T.enrollments.schoolId, sid));
      for (const r of nums) { const m = new RegExp(`^EN${yy}-(\\d+)$`).exec(r.no); if (m) n = Math.max(n, Number(m[1])); }
      const [ctr] = await tx.select().from(T.counters).where(and(eq(T.counters.schoolId, sid), eq(T.counters.key, `enrollment:${year.id}`)));
      if (ctr) n = Math.max(n, ctr.value);
    }
    const enrollRows: (typeof T.enrollments.$inferInsert)[] = [];
    for (const [cls, sec] of [...sectionOf.entries()].sort((a, b) => a[0] - b[0])) {
      const inClass = incoming.filter((s) => s.currentClass === cls).sort((a, b) => a.fullName.localeCompare(b.fullName));
      let roll0 = 0, already = 0;
      if (add) {
        const cur = await tx.select({ roll: T.enrollments.rollNumber }).from(T.enrollments)
          .where(and(eq(T.enrollments.sectionId, sec.id), eq(T.enrollments.status, "ACTIVE")));
        already = cur.length;
        roll0 = cur.reduce((m, r) => Math.max(m, r.roll), 0);
      }
      inClass.forEach((s, i) => {
        const start = s.admissionDate && s.admissionDate > year.startDate && s.admissionDate <= year.endDate ? s.admissionDate : year.startDate;
        enrollRows.push({
          id: newId("enr"), schoolId: sid, studentId: ids.get(s.ref)!, academicYearId: year.id, gradeId: sec.gradeId, sectionId: sec.id,
          enrollmentNumber: `EN${yy}-${String(++n).padStart(4, "0")}`, rollNumber: roll0 + i + 1, startDate: start, status: "ACTIVE",
        });
      });
      if (already + inClass.length > sec.capacity) await tx.update(T.sections).set({ capacity: already + inClass.length }).where(eq(T.sections.id, sec.id));
    }
    await chunks(enrollRows, 500, (c) => tx.insert(T.enrollments).values(c));
    await tx.insert(T.counters).values({ schoolId: sid, key: `enrollment:${year.id}`, value: n })
      .onConflictDoUpdate({ target: [T.counters.schoolId, T.counters.key], set: { value: n } });

    await tx.insert(T.auditEvents).values({
      id: newId("au"), schoolId: sid, actor: "Data import", action: "CREATE", entity: "student",
      summary: (add
        ? `Added ${studentRows.length} students from admission forms, kept the existing ones (${guardianRows.length} new guardians, ${reusedGuardians} existing guardians linked, ${photoRows.length} photos)`
        : `Replaced ${old.length} students with ${studentRows.length} from admission forms (${guardianRows.length} guardians, ${photoRows.length} photos)`)
        + (rotated.length ? `; rotated ${rotated.length} demo password(s)` : "") + (deactivated ? `; deactivated ${deactivated} linked account(s)` : ""),
    });
    return {
      removedStudents: old.length, skippedExisting: skipped, reusedGuardians, students: studentRows.length, guardians: guardianRows.length, links: linkRows.length,
      photos: photoRows.length, missingPhotos, enrollments: enrollRows.length, deactivatedAccounts: deactivated,
    };
  });
  return { ...summary, rotated };
}

/** CLI entry: npm run db:import-forms -- <dir> --replace-all-students|--add-new-students [--rotate-demo-passwords] [--credentials-out <file>] */
export async function runImportCli(db: Db, args: string[]) {
  const dir = args.find((a) => !a.startsWith("--"));
  if (!dir || !existsSync(join(dir, "students.json"))) throw new Error("usage: import-forms <bundle-dir> --replace-all-students|--add-new-students [--rotate-demo-passwords] [--credentials-out <file>]");
  const replace = args.includes("--replace-all-students"), addNew = args.includes("--add-new-students");
  if (replace === addNew) throw new Error("Choose one: --add-new-students (keep existing students, add the new forms) or --replace-all-students (remove ALL students first).");
  const outIdx = args.indexOf("--credentials-out");
  const credOut = outIdx >= 0 ? args[outIdx + 1] : join(".data", `rotated-passwords-${new Date().toISOString().slice(0, 10)}.txt`);
  const bundle = loadBundle(dir);
  const demo = [...new Set(["Aasiom@2026", process.env.SEED_DEMO_PASSWORD ?? ""].filter(Boolean))];
  const r = await importAdmissionForms(db, bundle, {
    demoPasswords: demo,
    rotateDemoPasswords: args.includes("--rotate-demo-passwords"),
    mode: addNew ? "add" : "replace",
    readPhoto: (name) => {
      const p = join(dir, "photos", name.replace(/[^\w.-]/g, ""));
      return existsSync(p) ? readFileSync(p) : null;
    },
  });
  if (addNew) console.log(`Kept the existing students (${r.skippedExisting} of the bundle were already loaded). Added ${r.students} students, ${r.guardians} new guardians (${r.reusedGuardians} existing guardians linked as siblings), ${r.photos} photos, ${r.enrollments} enrollments.`);
  else console.log(`Removed ${r.removedStudents} students. Loaded ${r.students} students, ${r.guardians} guardians, ${r.photos} photos, ${r.enrollments} enrollments.`);
  if (bundle.school) {
    const sc = bundle.school;
    const [school] = await db.select().from(T.schools).orderBy(asc(T.schools.createdAt)).limit(1);
    const set: Partial<typeof T.schools.$inferInsert> = {};
    if (sc.name?.trim()) set.name = sc.name.trim().slice(0, 120);
    if (sc.code && /^[A-Za-z0-9-]{2,20}$/.test(sc.code)) set.code = sc.code.toUpperCase();
    if (Object.keys(set).length) await db.update(T.schools).set(set).where(eq(T.schools.id, school.id));
    if (sc.address?.trim()) {
      await db.insert(T.schoolProfile).values({ schoolId: school.id, address: sc.address.trim().slice(0, 300) })
        .onConflictDoUpdate({ target: T.schoolProfile.schoolId, set: { address: sc.address.trim().slice(0, 300) } });
    }
    console.log(`School set to "${set.name ?? school.name}" (${set.code ?? school.code}).`);
  }
  if (r.deactivatedAccounts) console.log(`Deactivated ${r.deactivatedAccounts} parent/student account(s) that were linked to the removed students.`);
  if (r.missingPhotos.length) console.log(`Photos named in the bundle but not found: ${r.missingPhotos.length}`);
  if (r.rotated.length) {
    writeFileSync(credOut, `New passwords set ${new Date().toISOString()} (the old demo password no longer works)\n\n`
      + r.rotated.map((a) => `${a.role.padEnd(12)} ${a.email.padEnd(28)} ${a.password}`).join("\n") + "\n", { mode: 0o600 });
    chmodSync(credOut, 0o600);
    console.log(`Rotated ${r.rotated.length} demo password(s). New passwords written to ${credOut} — store them safely and delete the file.`);
  }
}
