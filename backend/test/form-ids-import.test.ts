import "reflect-metadata";
import { after as afterAll, before as beforeAll, describe, it } from "node:test";
import { expect } from "expect";
import { eq } from "drizzle-orm";
import { decryptAadhaar, validAadhaar } from "../src/common/aadhaar";
import { openDatabase, type DbHandle } from "../src/database/db";
import { importFormIds, type FormIdsPlan } from "../src/database/import-form-ids";
import * as T from "../src/database/schema";
import { seed } from "../src/database/seed/seed";

const KEY = "test-aadhaar-key-0123456789";
let handle: DbHandle;
/** Made-up numbers with a correct check digit. */
const num = (first11: string) => { for (let d = 0; d < 10; d++) if (validAadhaar(first11 + d)) return first11 + d; throw new Error("no check digit"); };
const spoil = (n: string) => n.slice(0, 5) + ((Number(n[5]) + 1) % 10) + n.slice(6);

beforeAll(async () => { handle = await openDatabase("pglite:memory"); await handle.migrate(); await seed(handle.db, { password: "Test-pass-2026", attendanceDays: 1 }); });
afterAll(async () => { await handle?.close(); });

describe("caste and Aadhaar from the admission forms", () => {
  it("saves only sure numbers, encrypted, fills only empty fields and is safe to run twice", async () => {
    const db = handle.db;
    const links = await db.select({ s: T.students, g: T.guardians }).from(T.studentGuardians)
      .innerJoin(T.students, eq(T.students.id, T.studentGuardians.studentId)).innerJoin(T.guardians, eq(T.guardians.id, T.studentGuardians.guardianId))
      .where(eq(T.studentGuardians.relationship, "FATHER"));
    const [a, b, c] = links.filter((l, i) => links.findIndex((x) => x.s.id === l.s.id) === i && links.filter((x) => x.g.id === l.g.id).length === 1);
    const n = { a: num("23456789012"), father: num("34567890123"), b: num("45678901234"), c: num("56789012345") };
    for (const [i, x] of [a, b, c].entries()) {
      await db.update(T.students).set({ sourceRef: `test.pdf, page ${i + 1}`, aadhaarLast4: i === 0 ? n.a.slice(-4) : i === 1 ? "0000" : "1111", aadhaarEnc: null, caste: i === 1 ? "Already typed" : null }).where(eq(T.students.id, x.s.id));
      await db.update(T.guardians).set({ aadhaarLast4: null, aadhaarEnc: null }).where(eq(T.guardians.id, x.g.id));
    }
    const plan: FormIdsPlan = { version: 1, source: "test", forms: [
      { ref: "test.pdf, page 1", name: a.s.fullName, caste: "Maratha", category: "Open", student: n.a, father: n.father },
      { ref: "test.pdf, page 2", name: b.s.fullName, caste: "Mali", student: n.b, father: spoil(n.father) }, // last 4 differ; wrong check digit
      { ref: "test.pdf, page 3", name: c.s.fullName, student: n.c, confirmed: ["student"] }, // read again: the record was wrong
      { ref: "test.pdf, page 99", name: "Nobody", student: n.a },
    ] };
    const student = async (id: string) => (await db.select().from(T.students).where(eq(T.students.id, id)))[0];

    await expect(importFormIds(db, plan, { apply: true, aadhaarKey: "" })).rejects.toThrow(/AADHAAR_KEY/);
    await expect(importFormIds(db, { ...plan, forms: [{ ...plan.forms[0], name: "Someone Else" }] }, { apply: true, aadhaarKey: KEY })).rejects.toThrow(/not the name/);

    const dry = await importFormIds(db, plan, { apply: false, aadhaarKey: KEY });
    expect((await student(a.s.id)).aadhaarEnc).toBeNull();
    const r = await importFormIds(db, plan, { apply: true, aadhaarKey: KEY });
    expect(r).toEqual(dry);
    expect(r).toMatchObject({ castes: 1, categories: 1, studentNumbers: 2, parentNumbers: 1 });
    expect(r.forOffice).toHaveLength(3);
    expect(r.forOffice.join()).not.toMatch(/\d{12}/);

    const sa = await student(a.s.id), sb = await student(b.s.id), sc = await student(c.s.id);
    expect(sa.aadhaarEnc).not.toContain(n.a);
    expect(decryptAadhaar(sa.aadhaarEnc!, KEY, sa.id)).toBe(n.a);
    expect([sb.caste, sb.aadhaarEnc, sb.aadhaarLast4]).toEqual(["Already typed", null, "0000"]);
    expect(sc.aadhaarLast4).toBe(n.c.slice(-4));
    const [g] = await db.select().from(T.guardians).where(eq(T.guardians.id, a.g.id));
    expect(decryptAadhaar(g.aadhaarEnc!, KEY, g.id)).toBe(n.father);

    expect(await importFormIds(db, plan, { apply: true, aadhaarKey: KEY })).toMatchObject({ castes: 0, categories: 0, studentNumbers: 0, parentNumbers: 0 });
    await expect(importFormIds(db, plan, { apply: true, aadhaarKey: "another-key-0123456789" })).rejects.toThrow(/not the key/);
  });
});
