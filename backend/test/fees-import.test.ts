import "reflect-metadata";
import { after as afterAll, before as beforeAll, describe, it } from "node:test";
import { expect } from "expect";
import type { INestApplication } from "@nestjs/common";
import { and, eq } from "drizzle-orm";
import request from "supertest";
import { createApp } from "../src/app.factory";
import { loadConfig } from "../src/config";
import { openDatabase, type DbHandle } from "../src/database/db";
import { importFees, type FeePlan } from "../src/database/import-fees";
import * as T from "../src/database/schema";
import { seed } from "../src/database/seed/seed";

const ORIGIN = "http://localhost:3000";
const PASSWORD = "Test-pass-2026";
let app: INestApplication;
let handle: DbHandle;

async function as(email: string) {
  const res = await request(app.getHttpServer()).post("/api/v1/auth/session").set("Origin", ORIGIN).send({ email, password: PASSWORD });
  expect(res.status).toBe(200);
  const cookie = (res.headers["set-cookie"] as unknown as string[])[0].split(";")[0];
  const http = app.getHttpServer();
  return {
    get: (p: string) => request(http).get("/api/v1" + p).set("Cookie", cookie),
    post: (p: string, b?: object) => request(http).post("/api/v1" + p).set("Cookie", cookie).set("Origin", ORIGIN).send(b),
  };
}

beforeAll(async () => {
  handle = await openDatabase("pglite:memory");
  await handle.migrate();
  await seed(handle.db, { password: PASSWORD, attendanceDays: 2 });
  app = await createApp(handle.db, loadConfig({ corsOrigins: [ORIGIN], cookieSecure: false }), { logger: false });
  await app.init();
});
afterAll(async () => { await app?.close(); await handle?.close(); });

describe("fee register import", () => {
  it("imports past-year history and new students, keeps this year's totals separate, and gives a correct receipt", async () => {
    const db = handle.db;
    const [cur] = await db.select().from(T.academicYears).where(eq(T.academicYears.isCurrent, true));
    const [grade] = await db.select().from(T.grades).where(eq(T.grades.academicYearId, cur.id)).limit(1);
    const [st] = await db.select({ adm: T.students.admissionNumber, id: T.students.id }).from(T.students).limit(1);
    const base: FeePlan = {
      version: 1, source: "test sheets", academicYears: [{ label: "2019-20", startDate: "2019-06-10", endDate: "2020-04-30" }], addClasses: [],
      newStudents: [{ key: "new:1", fullName: "Testa Ramesh Kulkarni", gender: "F", className: grade.name, remarks: "from test",
        guardian: { fullName: "Ramesh Kulkarni", relationship: "FATHER", phone: "9000000001", altPhone: null } }],
      invoices: [
        { student: { adm: st.adm }, year: "2019-20", installment: "Annual fee 2019-20", dueDate: "2020-04-30", amount: 20000, concession: 1000, paid: 15000, note: "teacher's ward discount ₹1,000" },
        { student: { new: "new:1" }, year: cur.label, installment: `Annual fee ${cur.label}`, dueDate: cur.endDate, amount: 12000, concession: 0, paid: 2000, note: "" },
      ],
      phoneFills: [],
    };
    const admin = await as("admin@aasiom.in");
    const before = (await admin.get("/fees/summary")).body;

    // the seeded current-year bills have payments, so "replace" must refuse and change nothing
    await expect(importFees(db, { ...base, replaceUnpaidInvoicesOfYear: cur.label }, { apply: true })).rejects.toThrow(/money recorded/);
    expect((await db.select().from(T.academicYears).where(eq(T.academicYears.label, "2019-20"))).length).toBe(0);

    const dry = await importFees(db, base, { apply: false });
    expect(dry).toMatchObject({ yearsAdded: 1, studentsAdded: 1, invoicesAdded: 2 });
    expect((await db.select().from(T.academicYears).where(eq(T.academicYears.label, "2019-20"))).length).toBe(0);

    expect(await importFees(db, base, { apply: true })).toMatchObject({ yearsAdded: 1, studentsAdded: 1, guardiansAdded: 1, enrollments: 1, invoicesAdded: 2 });
    expect(await importFees(db, base, { apply: true })).toMatchObject({ yearsAdded: 0, studentsAdded: 0, studentsAlreadyThere: 1, invoicesAdded: 0, invoicesAlreadyThere: 2 });

    const after = (await admin.get("/fees/summary")).body;
    expect(after.billed - before.billed).toBe(12000); // the 2019-20 history is not this year's billing
    expect(after.pastDues - (before.pastDues ?? 0)).toBe(4000);
    expect(after.year).toBe(cur.label);

    // pay part of the old due and open the receipt
    const [old] = await db.select().from(T.feeInvoices).where(and(eq(T.feeInvoices.studentId, st.id), eq(T.feeInvoices.installment, "Annual fee 2019-20")));
    const pay = await admin.post("/fees/payments", { invoiceId: old.id, amount: 1500, mode: "UPI", reference: "UPI1234567" });
    expect(pay.status).toBe(201);
    const r = await admin.get(`/fees/payments/${pay.body.id}/receipt`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ academicYear: "2019-20", paidBefore: 15000, paidOutside: 15000, balanceAfter: 2500, amount: 1500,
      invoice: { amount: 20000, concession: 1000, net: 19000, note: "teacher's ward discount ₹1,000" } });

    // a parent cannot open another family's receipt
    const parent = await as("parent@mail.com");
    const mine = (await parent.get("/fees/payments")).body.items.map((x: { studentId: string }) => x.studentId);
    if (!mine.includes(st.id)) expect((await parent.get(`/fees/payments/${pay.body.id}/receipt`)).status).toBe(403);
  });
});
