/**
 * Fills caste, category and the full Aadhaar numbers (student, father, mother) read from the paper admission forms.
 *
 *   npm run db:import-form-ids -- <plan.json>            dry run: shows what would change, changes no record
 *   npm run db:import-form-ids -- <plan.json> --apply    makes the changes (one transaction; all or nothing)
 *
 * AADHAAR_KEY must be the same value the website's server uses, or the website cannot open the numbers.
 *
 * A number is saved only if its check digit is right and its last 4 digits agree with the record (or the plan lists
 * the field under "confirmed": the form was read again and the record's 4 digits were the wrong ones). Everything
 * else is listed for the office to type in from the paper. Only empty fields are filled, so a second run changes
 * nothing. The report never shows a full number. Students are found by form page and the name must match.
 */
import { readFileSync } from "node:fs";
import { and, eq, inArray } from "drizzle-orm";
import { decryptAadhaar, encryptAadhaar, validAadhaar } from "../common/aadhaar";
import { newId } from "../common/util";
import type { Db, Tx } from "./db";
import * as T from "./schema";

type Who = "student" | "father" | "mother";
export interface FormIdsPlan {
  version: 1;
  source: string;
  forms: { ref: string; name: string; caste?: string; category?: string; student?: string; father?: string; mother?: string; confirmed?: Who[] }[];
}
class DryRun extends Error {}
const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");

export async function importFormIds(db: Db, plan: FormIdsPlan, opts: { apply: boolean; aadhaarKey: string }) {
  if (plan.version !== 1 || !Array.isArray(plan.forms)) throw new Error("Unknown plan version; nothing was changed.");
  if (opts.aadhaarKey.length < 16) throw new Error("Set AADHAAR_KEY (16 characters or more, the same value as on the website's server) first. Nothing was changed.");
  const out = { forms: plan.forms.length, castes: 0, categories: 0, studentNumbers: 0, parentNumbers: 0, alreadyThere: 0, forOffice: [] as string[] };
  try {
    await db.transaction(async (tx: Tx) => {
      const schools = await tx.select().from(T.schools);
      if (schools.length !== 1) throw new Error(`Expected one school in the database, found ${schools.length}`);
      const sid = schools[0].id;
      const students = new Map<string, typeof T.students.$inferSelect>();
      for (const s of await tx.select().from(T.students).where(eq(T.students.schoolId, sid))) if (s.sourceRef) students.set(s.sourceRef, s);

      // One wrong name means the plan belongs to other data: stop before anything changes.
      const wrong = plan.forms.filter((f) => students.has(f.ref) && norm(students.get(f.ref)!.fullName) !== norm(f.name));
      if (wrong.length) throw new Error(`The name on ${wrong.length} form(s) is not the name in the database (first: ${wrong[0].ref}). Nothing was changed.`);

      const links = await tx.select({ studentId: T.studentGuardians.studentId, rel: T.studentGuardians.relationship, g: T.guardians })
        .from(T.studentGuardians).innerJoin(T.guardians, eq(T.guardians.id, T.studentGuardians.guardianId)).where(eq(T.guardians.schoolId, sid));
      const parentOf = new Map(links.map((l) => [`${l.studentId} ${l.rel}`, l.g]));

      /** Brothers and sisters share a parent record, so the same parent can be on several forms. */
      const parents = new Map<string, { g: typeof T.guardians.$inferSelect; reads: { n: string; confirmed: boolean; where: string }[] }>();
      const problem = (n: string, last4: string | null, confirmed: boolean) =>
        !validAadhaar(n) ? "the number on the form has a wrong or unclear digit"
          : last4 && n.slice(-4) !== last4 && !confirmed ? "the last 4 digits in the record are different" : null;

      for (const f of plan.forms) {
        const s = students.get(f.ref);
        const where = `${f.ref} (${f.name})`;
        if (!s) { out.forOffice.push(`${where}: no student for this form`); continue; }
        const set: Partial<typeof T.students.$inferInsert> = {};
        if (f.caste && !s.caste) { set.caste = f.caste; out.castes++; }
        if (f.category && !s.casteCategory) { set.casteCategory = f.category; out.categories++; }
        if (f.student) {
          const p = problem(f.student, s.aadhaarLast4, !!f.confirmed?.includes("student"));
          if (s.aadhaarEnc) out.alreadyThere++;
          else if (p) out.forOffice.push(`${where}, student's Aadhaar: ${p}`);
          else { set.aadhaarEnc = encryptAadhaar(f.student, opts.aadhaarKey, s.id); set.aadhaarLast4 = f.student.slice(-4); out.studentNumbers++; }
        }
        if (Object.keys(set).length) await tx.update(T.students).set(set).where(and(eq(T.students.id, s.id), eq(T.students.schoolId, sid)));
        for (const who of ["father", "mother"] as const) {
          const n = f[who]; if (!n) continue;
          const g = parentOf.get(`${s.id} ${who.toUpperCase()}`);
          if (!g) { out.forOffice.push(`${where}, ${who}'s Aadhaar: this parent is not in the record`); continue; }
          const e = parents.get(g.id) ?? { g, reads: [] };
          e.reads.push({ n, confirmed: !!f.confirmed?.includes(who), where: `${where}, ${who}'s Aadhaar` });
          parents.set(g.id, e);
        }
      }
      for (const { g, reads } of parents.values()) {
        if (g.aadhaarEnc) { out.alreadyThere++; continue; }
        const good = reads.filter((r) => !problem(r.n, g.aadhaarLast4, r.confirmed));
        if (!good.length) { out.forOffice.push(...reads.map((r) => `${r.where}: ${problem(r.n, g.aadhaarLast4, r.confirmed)}`)); continue; }
        if (new Set(good.map((r) => r.n)).size > 1) { out.forOffice.push(`${good.map((r) => r.where).join(" / ")}: the forms show different numbers for the same parent`); continue; }
        await tx.update(T.guardians).set({ aadhaarEnc: encryptAadhaar(good[0].n, opts.aadhaarKey, g.id), aadhaarLast4: good[0].n.slice(-4) })
          .where(and(eq(T.guardians.id, g.id), eq(T.guardians.schoolId, sid)));
        out.parentNumbers++;
      }

      // Numbers already stored must open with this key: two keys in one database would make some unreadable.
      const sealed = await tx.select({ id: T.students.id, enc: T.students.aadhaarEnc }).from(T.students).where(inArray(T.students.id, [...students.values()].map((s) => s.id)));
      for (const s of sealed) if (s.enc) try { decryptAadhaar(s.enc, opts.aadhaarKey, s.id); } catch {
        throw new Error("AADHAAR_KEY is not the key that numbers already in the database were saved with. Nothing was changed."); }

      if (out.castes + out.categories + out.studentNumbers + out.parentNumbers) await tx.insert(T.auditEvents).values({ id: newId("au"), schoolId: sid, actor: "Data import", action: "UPDATE", entity: "student",
        summary: `Admission form details (${plan.source}): ${out.castes} castes, ${out.studentNumbers} student and ${out.parentNumbers} parent Aadhaar numbers (encrypted)` });
      if (!opts.apply) throw new DryRun();
    });
  } catch (e) {
    if (!(e instanceof DryRun)) throw e;
  }
  return out;
}

export async function runImportFormIdsCli(db: Db, args: string[], aadhaarKey: string) {
  const file = args.find((a) => !a.startsWith("--"));
  if (!file) throw new Error("usage: npm run db:import-form-ids -- <plan.json> [--apply]");
  const apply = args.includes("--apply");
  const r = await importFormIds(db, JSON.parse(readFileSync(file, "utf8")) as FormIdsPlan, { apply, aadhaarKey });
  console.log(`${apply ? "Done" : "Dry run (no record changed; add --apply to make these changes)"}:
  forms ........................ ${r.forms}
  castes filled ................ ${r.castes}
  categories filled ............ ${r.categories}
  student Aadhaar saved ........ ${r.studentNumbers}
  parent Aadhaar saved ......... ${r.parentNumbers}
  already saved before ......... ${r.alreadyThere}
  left for the office .......... ${r.forOffice.length}${r.forOffice.map((l) => `\n    - ${l}`).join("")}`);
  return r;
}
