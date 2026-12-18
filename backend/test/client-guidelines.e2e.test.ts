import "reflect-metadata";
import { after as afterAll, before as beforeAll, describe, it } from "node:test";
import { expect } from "expect";
import type { INestApplication } from "@nestjs/common";
import { sql } from "drizzle-orm";
import request from "supertest";
import { createApp } from "../src/app.factory";
import { decryptAadhaar, encryptAadhaar, validAadhaar } from "../src/common/aadhaar";
import { todayIn } from "../src/common/util";
import { loadConfig } from "../src/config";
import { openDatabase, type DbHandle } from "../src/database/db";
import { seed } from "../src/database/seed/seed";
import { FeeRemindersService } from "../src/modules/fees/fee-reminders.service";

const ORIGIN = "http://localhost:3000", PASSWORD = "Test-pass-2026", KEY = "test-key-for-aadhaar-only";
/** UIDAI's published test number. */
const UID = "999941057058";
let app: INestApplication, handle: DbHandle;

async function as(email: string) {
  const res = await request(app.getHttpServer()).post("/api/v1/auth/session").set("Origin", ORIGIN).send({ email, password: PASSWORD });
  expect(res.status).toBe(200);
  const cookie = (res.headers["set-cookie"] as unknown as string[])[0].split(";")[0], http = app.getHttpServer();
  const go = (m: "get" | "post" | "patch" | "put" | "delete") => (p: string, b?: object) => {
    const r = request(http)[m]("/api/v1" + p).set("Cookie", cookie).set("Origin", ORIGIN);
    return b ? r.send(b) : r;
  };
  return { get: go("get"), post: go("post"), patch: go("patch"), put: go("put"), del: go("delete") };
}
const rowsOf = async (q: ReturnType<typeof sql>) => ((await handle.db.execute(q)) as unknown as { rows: Record<string, unknown>[] }).rows;
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

beforeAll(async () => {
  handle = await openDatabase("pglite:memory");
  await handle.migrate();
  await seed(handle.db, { password: PASSWORD, attendanceDays: 2 });
  app = await createApp(handle.db, loadConfig({ corsOrigins: [ORIGIN], cookieSecure: false, aadhaarKey: KEY, aiScheduler: false }), { logger: false });
  await app.init();
});
afterAll(async () => { await app?.close(); await handle?.close(); });

async function newStudent(admin: Awaited<ReturnType<typeof as>>, adm: string, extra: object = {}) {
  const sec = (await admin.get("/academics/structure")).body.sections[0].id;
  const r = await admin.post("/students", { fullName: `Guideline Child ${adm}`, admissionNumber: adm, gender: "F", sectionId: sec, guardianName: "Parent Name", guardianPhone: "9000000009", relationship: "FATHER", ...extra });
  expect(r.status).toBe(201);
  return r.body;
}

describe("client guidelines: student record", () => {
  it("keeps caste, GR and PEN numbers, and refuses a repeated GR number", async () => {
    const admin = await as("admin@aasiom.in");
    const s = await newStudent(admin, "CG-1", { caste: "Maratha", casteCategory: "OPEN", grNumber: "GR-101", penNumber: "12345678901", previousSchool: "ZP School" });
    expect(s).toMatchObject({ caste: "Maratha", grNumber: "GR-101", penNumber: "12345678901", previousSchool: "ZP School", isStaffWard: false });
    const t = await newStudent(admin, "CG-2");
    expect((await admin.patch(`/students/${t.id}`, { grNumber: "gr-101" })).status).toBe(409);
    expect((await admin.patch(`/students/${t.id}`, { penNumber: "123" })).status).toBe(400);
    // The Leaving Certificate's own fields are kept on the record.
    const lc = { studentIdNumber: "2026272001", nationality: "Indian", motherTongue: "Marathi" };
    expect((await admin.patch(`/students/${t.id}`, lc)).status).toBe(200);
    expect((await admin.get(`/students/${t.id}/profile`)).body).toMatchObject(lc);
    expect((await admin.patch(`/students/${t.id}`, { motherTongue: null })).body.motherTongue).toBeUndefined();
  });

  it("encrypts full Aadhaar, hides it everywhere, shows it only to the office and logs each look", async () => {
    expect(validAadhaar(UID)).toBe(true);
    expect(validAadhaar("999941057059")).toBe(false);
    expect(() => decryptAadhaar(encryptAadhaar(UID, KEY, "a"), KEY, "b")).toThrow();
    const admin = await as("admin@aasiom.in"), office = await as("office@aasiom.in"), teacher = await as("rakesh.joshi@aasiom.in");
    const s = await newStudent(admin, "CG-3");
    expect((await office.put(`/students/${s.id}/aadhaar`, { aadhaar: "123412341234" })).status).toBe(400);
    expect((await office.put(`/students/${s.id}/aadhaar`, { aadhaar: "9999 4105 7058" })).body).toEqual({ aadhaarLast4: "7058" });
    const gid = (await admin.get(`/students/${s.id}/profile`)).body.guardians[0].guardianId;
    expect((await office.put(`/students/${s.id}/guardians/${gid}/aadhaar`, { aadhaar: UID })).status).toBe(200);
    const [raw] = await rowsOf(sql`select aadhaar_enc as e from students where id = ${s.id}`);
    expect(String(raw.e)).toMatch(/^v1\./);
    expect(String(raw.e)).not.toContain(UID);
    for (const p of [`/students/${s.id}/profile`, `/students/${s.id}`, "/guardians?q=Parent", `/guardians/${gid}`]) {
      const r = await admin.get(p), text = JSON.stringify(r.body);
      expect(r.status).toBe(200);
      expect(text).not.toContain(UID); expect(text).not.toContain("aadhaarEnc"); expect(text).not.toContain("v1.");
    }
    expect((await teacher.get(`/students/${s.id}/aadhaar`)).status).toBe(403);
    expect((await office.get(`/students/${s.id}/aadhaar`)).body).toEqual({ student: UID, guardians: { [gid]: UID } });
    expect((await rowsOf(sql`select 1 as x from audit_events where entity = 'aadhaar' and action = 'PRINT' and entity_id = ${s.id}`)).length).toBe(1);
    expect((await admin.patch(`/students/${s.id}`, { aadhaarLast4: "1111" })).status).toBe(200);
    expect((await office.get(`/students/${s.id}/aadhaar`)).body.student).toBe(null);
  });

  it("tracks the document checklist, custom documents and photos", async () => {
    const admin = await as("admin@aasiom.in"), office = await as("office@aasiom.in"), parent = await as("parent@mail.com");
    const s = await newStudent(admin, "CG-4");
    const file = { fileName: "birth.png", mimeType: "image/png", dataBase64: PNG };
    expect((await office.post(`/students/${s.id}/documents`, { kind: "BIRTH_CERTIFICATE", file: { ...file, mimeType: "application/pdf" } })).status).toBe(400);
    expect((await office.post(`/students/${s.id}/documents`, { kind: "BIRTH_CERTIFICATE", originalSeen: true, file })).status).toBe(201);
    expect((await office.post(`/students/${s.id}/documents`, { kind: "BIRTH_CERTIFICATE", originalSeen: true })).status).toBe(201); // replaces
    expect((await office.post(`/students/${s.id}/documents`, { kind: "OTHER", originalSeen: true })).status).toBe(400);
    const o = (await office.post(`/students/${s.id}/documents`, { kind: "OTHER", label: "Income certificate", file })).body;
    const list = (await office.get(`/students/${s.id}/documents`)).body;
    expect(list.checklist.find((c: { kind: string }) => c.kind === "BIRTH_CERTIFICATE").document).toMatchObject({ originalSeen: true, fileName: null });
    expect(list.others).toHaveLength(1);
    expect(list.photos[0].present).toBe(false);
    expect((await office.put(`/students/${s.id}/photo`, { mimeType: "image/png", dataBase64: PNG })).status).toBe(200);
    expect((await office.get(`/students/${s.id}/documents`)).body.photos[0].present).toBe(true);
    expect((await office.get(`/students/${s.id}/documents/${o.id}/file`)).headers["content-disposition"]).toMatch(/^attachment/);
    expect((await parent.get(`/students/${s.id}/documents`)).status).toBe(403);
    expect((await office.del(`/students/${s.id}/documents/${o.id}`)).status).toBe(200);
  });
});

describe("client guidelines: fees", () => {
  it("bills a late admission with custom installments, gives staff children 35%, edits, and protects paid money", async () => {
    const admin = await as("admin@aasiom.in");
    const s = await newStudent(admin, "CG-5");
    const item = (installment: string, amount: number) => ({ installment, dueDate: "2027-01-31", amount });
    expect((await admin.post("/fees/invoices", { studentId: s.id, items: [item("Tuition part 1", 7000), item("Tuition part 2", 3001)] })).status).toBe(201);
    expect((await admin.post("/fees/invoices", { studentId: s.id, items: [item("tuition PART 1", 5)] })).status).toBe(409);
    expect((await admin.post(`/fees/students/${s.id}/staff-ward`, { isStaffWard: true })).body).toEqual({ updated: 2, skipped: 0, percent: 35 });
    const list = (await admin.get(`/fees/invoices?studentId=${s.id}`)).body.items as { id: string; amount: number; concession: number; guardianPhone: string }[];
    expect(list.map((i) => i.concession).sort((a, b) => a - b)).toEqual([1050, 2450]);
    expect(list[0].guardianPhone).toBe("9000000009");
    const one = list.find((i) => i.amount === 7000)!, two = list.find((i) => i.amount === 3001)!;
    const pay = await admin.post("/fees/payments", { invoiceId: one.id, amount: 1234, mode: "CASH" }); // any amount; the rest stays pending
    expect(pay.status).toBe(201);
    expect((await admin.get(`/fees/payments/${pay.body.id}/receipt`)).body).toMatchObject({ amount: 1234, balanceAfter: 4550 - 1234 });
    expect((await admin.patch(`/fees/invoices/${one.id}`, { amount: 1000, concession: 0 })).status).toBe(400);
    expect((await admin.del(`/fees/invoices/${one.id}`)).status).toBe(409);
    expect((await admin.patch(`/fees/invoices/${one.id}`, { amount: 1234, concession: 0 })).body.status).toBe("PAID");
    expect((await admin.del(`/fees/invoices/${two.id}`)).status).toBe(200);
  });

  it("bills a class with chosen installment amounts and reports dues class by class", async () => {
    const admin = await as("admin@aasiom.in");
    const st = (await admin.get("/academics/structure")).body, gradeId = st.sections[0].gradeId;
    const b = { gradeId, annualAmount: 10000, installments: [{ name: "Custom A", dueDate: "2027-01-31", amount: 7000 }, { name: "Custom B", dueDate: "2027-02-28", amount: 3000 }] };
    expect((await admin.post("/fees/invoices/generate", { ...b, annualAmount: 9999 })).status).toBe(400);
    const r = (await admin.post("/fees/invoices/generate", b)).body;
    expect(r).toMatchObject({ perInstallment: [7000, 3000], staffWards: 1, staffWardPercent: 35 });
    const ward = await rowsOf(sql`select i.concession from fee_invoices i join students s on s.id = i.student_id where s.is_staff_ward and i.installment = 'Custom A'`);
    expect(ward).toEqual([{ concession: 2450 }]);
    const row = (await admin.get("/fees/summary")).body.byGrade.find((x: { gradeId: string }) => x.gradeId === gradeId);
    expect(row.pending).toBe(row.billed - row.collected);
    const inClass = (await admin.get(`/fees/invoices?gradeId=${gradeId}&pageSize=10000`)).body.items as { balance: number }[];
    expect(inClass.reduce((a, i) => a + i.balance, 0)).toBe(row.pending + row.pastDues);
  });

  it("messages parents of overdue students once, and the automatic run obeys the switch", async () => {
    const admin = await as("admin@aasiom.in"), parent = await as("parent@mail.com");
    const kid = String((await rowsOf(sql`select l.student_id as s from user_student_links l join users u on u.id = l.user_id where u.email = 'parent@mail.com' limit 1`))[0].s);
    expect((await admin.post("/fees/invoices", { studentId: kid, items: [{ installment: "Overdue test", dueDate: "2026-06-30", amount: 500 }] })).status).toBe(201);
    const count = async () => Number((await rowsOf(sql`select count(*)::int as n from family_messages where kind = 'FEE_OVERDUE'`))[0].n);
    const dry = (await admin.post("/fees/overdue-messages", { dryRun: true })).body;
    expect(dry.messages).toBeGreaterThan(0);
    expect(await count()).toBe(0);
    const svc = app.get(FeeRemindersService);
    await svc.daily(); expect(await count()).toBe(0); // off by default
    expect((await admin.put("/settings/school", { autoFeeReminders: true })).status).toBe(200);
    await svc.daily(); expect(await count()).toBe(dry.messages);
    await svc.daily(); expect(await count()).toBe(dry.messages); // not again within the week
    expect((await parent.get("/ai/family/messages")).body.some((m: { body: string }) => m.body.includes("Overdue test"))).toBe(true);
    expect((await parent.post("/fees/overdue-messages", {})).status).toBe(403);
  });

  it("saves the bank account for parents to see and checks its format", async () => {
    const admin = await as("admin@aasiom.in"), parent = await as("parent@mail.com");
    expect((await admin.put("/settings/school", { bankIfsc: "BAD" })).status).toBe(400);
    expect((await admin.put("/settings/school", { bankName: "Test Bank", bankAccountNo: "123456789012", bankIfsc: "test0001234", upiId: "school@testbank" })).status).toBe(200);
    expect((await parent.get("/settings/school")).body).toMatchObject({ bankIfsc: "TEST0001234", upiId: "school@testbank", staffWardPercent: 35 });
  });
});

describe("client guidelines: attendance, expenses, salaries", () => {
  it("no longer accepts half day", async () => {
    const admin = await as("admin@aasiom.in"), s = await newStudent(admin, "CG-6");
    const url = `/attendance/sections/${s.enrollment.sectionId}`, date = todayIn();
    expect((await admin.post(url, { date, marks: { [s.id]: "H" } })).status).toBe(400);
    expect((await admin.post(url, { date, marks: { [s.id]: "L" } })).status).toBe(200);
  });

  it("records expenses, cancels a mistake without hiding it, and keeps others out", async () => {
    const acc = await as("accounts@aasiom.in"), teacher = await as("rakesh.joshi@aasiom.in"), d = todayIn();
    const e = await acc.post("/expenses", { date: d, category: "Notebooks", quantity: 40, amount: 1600, mode: "CASH" });
    expect(e.status).toBe(201);
    expect((await acc.post("/expenses", { date: d, category: "Books", amount: 900, mode: "UPI", reference: "UPI12345" })).status).toBe(201);
    expect((await acc.post(`/expenses/${e.body.id}/cancel`, { reason: "Entered twice" })).status).toBe(201);
    const l = (await acc.get(`/expenses?from=${d}&to=${d}`)).body;
    expect(l.total).toBe(900);
    expect(l.items).toHaveLength(2);
    expect((await teacher.get(`/expenses?from=${d}&to=${d}`)).status).toBe(403);
  });

  it("prepares a month's salaries once, applies deductions, and closes a paid salary", async () => {
    const acc = await as("accounts@aasiom.in"), principal = await as("principal@aasiom.in"), month = todayIn().slice(0, 7);
    expect((await acc.post("/salaries/prepare", { month })).body.added).toBeGreaterThan(0);
    expect((await acc.post("/salaries/prepare", { month })).body.added).toBe(0);
    const [s] = (await principal.get(`/salaries?month=${month}`)).body;
    expect((await principal.post(`/salaries/${s.id}/pay`, { paidOn: todayIn(), mode: "CASH" })).status).toBe(403);
    expect((await acc.patch(`/salaries/${s.id}`, { deductions: s.gross + 1 })).status).toBe(400);
    expect((await acc.patch(`/salaries/${s.id}`, { allowances: 500, deductions: 200 })).status).toBe(200);
    expect((await acc.post(`/salaries/${s.id}/pay`, { paidOn: todayIn(), mode: "NET_BANKING", reference: "NEFT0001" })).status).toBe(201);
    expect((await acc.patch(`/salaries/${s.id}`, { deductions: 0 })).status).toBe(409);
    expect((await acc.get(`/salaries?staffId=${s.staffId}`)).body[0].net).toBe(s.gross + 300);
  });
});
