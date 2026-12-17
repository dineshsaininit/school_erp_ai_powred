import "reflect-metadata";
import { after as afterAll, before as beforeAll, describe, it } from "node:test";
import { expect } from "expect";
import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { createApp } from "../src/app.factory";
import { loadConfig } from "../src/config";
import { openDatabase, type DbHandle } from "../src/database/db";
import { importAdmissionForms, type FormBundle, validateBundle } from "../src/database/import-forms";
import { seed } from "../src/database/seed/seed";

const ORIGIN = "http://localhost:3000";
const PASSWORD = "Test-pass-2026";
// A tiny JPEG header is enough: the API stores and returns bytes as they are.
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);

const father = { key: "jagdish|9156957111", relationship: "FATHER" as const, fullName: "Jagdish Ajit Chougule", phone: "9156957111", occupation: "Farmer", qualification: "10th", isPrimary: true, photo: "f.jpg" };
const mother = { key: "ashwini|9156957111", relationship: "MOTHER" as const, fullName: "Ashwini Jagdish Chougule", phone: "9156957111", occupation: "Housewife", qualification: "12th", isPrimary: false, aadhaarLast4: "1234" };
const bundle: FormBundle = {
  format: "aasiom-admission-forms/1",
  students: [
    { ref: "3/61", sourceRef: "3 St Class.pdf, page 61", admissionNumber: "IOS-0001", currentClass: 3, fullName: "Shivanya Jagdish Chougule", gender: "F",
      dateOfBirth: "2017-12-18", placeOfBirth: "Jaysingpur", address: "Chougule Mala, A/P Umalwad", city: "Umalwad", previousSchool: "S.P. Vidyaniketan, Jainapur",
      motherName: "Ashwini", admittedClass: "1st", formNumber: "220", admissionDate: "2024-06-05", remarks: "Check against the paper form: father's phone.",
      aadhaarLast4: "4321", photo: "c1.jpg", guardians: [father, mother] },
    { ref: "3/80", sourceRef: "3 St Class.pdf, page 80", admissionNumber: "IOS-0002", currentClass: 3, fullName: "Shivam Jagdish Chougule", gender: "M",
      dateOfBirth: "2017-12-18", address: "Chougule Mala, A/P Umalwad", city: "Umalwad", guardians: [father, mother] },
    { ref: "1/1", sourceRef: "1 St Class.pdf, page 1", admissionNumber: "IOS-0003", currentClass: 1, fullName: "Ojas Shital Patil", gender: "M",
      dateOfBirth: "2019-11-13", address: "Satai Wada, Nimshirgaon", city: "Nimshirgaon", admissionDate: "2026-06-20",
      guardians: [{ key: "shital|7709955856", relationship: "FATHER", fullName: "Shital Ajit Patil", phone: "7709955856", isPrimary: true }] },
  ],
};
const photos: Record<string, Buffer> = { "c1.jpg": JPEG, "f.jpg": JPEG };

let app: INestApplication;
let handle: DbHandle;
let adminPassword = "";

async function as(email: string, password: string) {
  const res = await request(app.getHttpServer()).post("/api/v1/auth/session").set("Origin", ORIGIN).send({ email, password });
  expect(res.status).toBe(200);
  const cookie = (res.headers["set-cookie"] as unknown as string[])[0].split(";")[0];
  const http = app.getHttpServer();
  return {
    user: res.body,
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
afterAll(async () => {
  await app?.close();
  await handle?.close();
});

describe("admission form import", () => {
  it("rejects full Aadhaar numbers and other bad rows before touching the database", () => {
    const bad = structuredClone(bundle);
    bad.students[0].aadhaarLast4 = "123412341234";
    bad.students[1].guardians[1] = { ...mother, aadhaarLast4: "5678 1234 9999" };
    const errs = validateBundle(bad);
    expect(errs.join("\n")).toMatch(/Aadhaar must be stored as its last 4 digits only/);
    expect(errs.join("\n")).toMatch(/guardian Aadhaar must be its last 4 digits only/);
  });

  it("refuses to load real data while accounts still use the demo password", async () => {
    await expect(importAdmissionForms(handle.db, bundle, { demoPasswords: [PASSWORD], rotateDemoPasswords: false, readPhoto: (n) => photos[n] ?? null }))
      .rejects.toThrow(/still use the published demo password/);
    const admin = await as("admin@aasiom.in", PASSWORD);
    expect((await admin.get("/students?pageSize=1")).body.total).toBeGreaterThan(900); // nothing was changed
  });

  it("replaces the demo students, shares guardians between siblings and rotates demo passwords", async () => {
    const r = await importAdmissionForms(handle.db, bundle, { demoPasswords: [PASSWORD], rotateDemoPasswords: true, readPhoto: (n) => photos[n] ?? null });
    expect(r).toMatchObject({ students: 3, guardians: 3, links: 5, photos: 2, enrollments: 3, deactivatedAccounts: 2 });
    expect(r.removedStudents).toBeGreaterThan(900);
    expect(r.rotated.map((a) => a.email).sort()).toEqual(["accounts@aasiom.in", "admin@aasiom.in", "office@aasiom.in", "principal@aasiom.in", "rakesh.joshi@aasiom.in"]);
    adminPassword = r.rotated.find((a) => a.email === "admin@aasiom.in")!.password;
    const old = await request(app.getHttpServer()).post("/api/v1/auth/session").send({ email: "admin@aasiom.in", password: PASSWORD });
    expect(old.status).toBe(401);
    const parent = await request(app.getHttpServer()).post("/api/v1/auth/session").send({ email: "parent@mail.com", password: PASSWORD });
    expect(parent.status).toBe(401); // demo parent was linked to removed students
    const admin = await as("admin@aasiom.in", adminPassword);
    const books = (await admin.get("/library/books")).body as { copies: number; available: number }[];
    expect(books.length).toBeGreaterThan(0);
    expect(books.every((b) => b.available === b.copies)).toBe(true); // demo loans are gone
  });

  it("enrolls into section A of the class with roll numbers in name order", async () => {
    const admin = await as("admin@aasiom.in", adminPassword);
    const list = await admin.get("/students?pageSize=50");
    expect(list.body.total).toBe(3);
    const byName = Object.fromEntries(list.body.items.map((r: { fullName: string }) => [r.fullName, r]));
    expect(byName["Shivam Jagdish Chougule"]).toMatchObject({ className: "Class 3 - A", enrollment: { rollNumber: 1 } });
    expect(byName["Shivanya Jagdish Chougule"]).toMatchObject({ className: "Class 3 - A", enrollment: { rollNumber: 2 }, hasPhoto: true });
    expect(byName["Ojas Shital Patil"]).toMatchObject({ className: "Class 1 - A", enrollment: { startDate: "2026-06-20" }, hasPhoto: false });
  });

  it("searches every field on the form: guardian phone, village, school, date, names in any order", async () => {
    const admin = await as("admin@aasiom.in", adminPassword);
    const names = async (q: string) => (await admin.get(`/students?q=${encodeURIComponent(q)}`)).body.items.map((r: { fullName: string }) => r.fullName).sort();
    expect(await names("9156957111")).toEqual(["Shivam Jagdish Chougule", "Shivanya Jagdish Chougule"]);
    expect(await names("9156 957 111")).toHaveLength(2);
    expect(await names("chougule shivanya")).toEqual(["Shivanya Jagdish Chougule"]);
    expect(await names("Umalwad")).toHaveLength(2);
    expect(await names("Vidyaniketan")).toEqual(["Shivanya Jagdish Chougule"]);
    expect(await names("18/12/2017")).toHaveLength(2);
    expect(await names("Ashwini housewife")).toHaveLength(2);
    expect(await names("Nimshirgaon")).toEqual(["Ojas Shital Patil"]);
    expect(await names("Class 1")).toEqual(["Ojas Shital Patil"]); // "1" must not match inside phone numbers
    expect(await names("3rd std")).toEqual(["Shivam Jagdish Chougule", "Shivanya Jagdish Chougule"]);
    expect(await names("class 3 shivam")).toEqual(["Shivam Jagdish Chougule"]);
    expect(await names("Class 12")).toEqual([]); // a class number is the current class, not a date or address
    expect(await names("18")).toHaveLength(2); // a bare number still searches dates
    expect(await names("Dr. Shital")).toEqual(["Ojas Shital Patil"]);
    expect(await names("nobody-like-this")).toEqual([]);
  });

  it("shows form fields and office notes on the profile, and serves photos to people who may see the student", async () => {
    const admin = await as("admin@aasiom.in", adminPassword);
    const id = (await admin.get("/students?q=Shivanya")).body.items[0].id;
    const p = (await admin.get(`/students/${id}/profile`)).body;
    expect(p).toMatchObject({
      placeOfBirth: "Jaysingpur", previousSchool: "S.P. Vidyaniketan, Jainapur", motherName: "Ashwini", aadhaarLast4: "4321", admittedClass: "1st",
      formNumber: "220", sourceRef: "3 St Class.pdf, page 61", remarks: "Check against the paper form: father's phone.",
    });
    const dad = p.guardians.find((g: { relationship: string }) => g.relationship === "FATHER");
    const mum = p.guardians.find((g: { relationship: string }) => g.relationship === "MOTHER");
    expect(dad).toMatchObject({ isPrimary: true, hasPhoto: true, guardian: { qualification: "10th", occupation: "Farmer" } });
    expect(mum).toMatchObject({ hasPhoto: false, guardian: { aadhaarLast4: "1234" } });

    const img = await admin.get(`/students/${id}/photo`);
    expect(img.status).toBe(200);
    expect(img.headers["content-type"]).toBe("image/jpeg");
    expect(Buffer.compare(img.body as Buffer, JPEG)).toBe(0);
    await admin.get(`/students/${id}/guardians/${dad.guardianId}/photo`).expect(200);
    await admin.get(`/students/${id}/guardians/${mum.guardianId}/photo`).expect(404);

    // A parent account linked only to the Class 1 child cannot see the Chougule photos or office notes.
    const ojas = (await admin.get("/students?q=Ojas")).body.items[0].id;
    await admin.post("/users", { email: "shital.patil@example.in", fullName: "Shital Ajit Patil", password: "Parent-pass-2026", role: "PARENT", studentIds: [ojas] }).expect(201);
    const first = await as("shital.patil@example.in", "Parent-pass-2026");
    expect(first.user.mustChangePassword).toBe(true);                     // office-set password: change it first
    expect((await first.get("/students")).status).toBe(403);
    await first.post("/auth/password", { currentPassword: "Parent-pass-2026", newPassword: "Parent-own-2026" }).expect(204);
    const parent = first;
    expect((await parent.get("/auth/me")).body.mustChangePassword).toBeUndefined();
    expect((await parent.get(`/students/${id}/photo`)).status).toBe(403);
    expect((await parent.get(`/students/${id}/guardians/${dad.guardianId}/photo`)).status).toBe(403);
    const own = (await parent.get(`/students/${ojas}/profile`)).body;
    expect(own.sourceRef).toBeUndefined();
    expect((await parent.get("/students?q=9156957111")).body.total).toBe(0);
  });

  it("adds new forms without touching existing students, linking siblings to their existing guardians", async () => {
    const admin = await as("admin@aasiom.in", adminPassword);
    const ojas = (await admin.get("/students?q=Ojas")).body.items[0];
    const more = structuredClone(bundle);
    more.students.push(
      { ref: "6/1", sourceRef: "6th standard.pdf, page 1", admissionNumber: "IOS-0004", currentClass: 3, fullName: "Aarav Jagdish Chougule", gender: "M",
        dateOfBirth: "2016-01-02", address: "Chougule Mala, A/P Umalwad", city: "Umalwad", photo: "c1.jpg", guardians: [father, mother] },
      { ref: "6/2", sourceRef: "6th standard.pdf, page 2", admissionNumber: "IOS-0005", currentClass: 6, fullName: "Gargi Shital Chougule", gender: "F",
        dateOfBirth: "2015-06-11", address: "13th Lane, Jaysingpur", city: "Jaysingpur",
        guardians: [{ key: "shital|9881425123", relationship: "FATHER", fullName: "Shital Kuntinath Chougule", phone: "9881425123", isPrimary: true, photo: "f.jpg" }] },
    );
    const r = await importAdmissionForms(handle.db, more, { mode: "add", demoPasswords: [PASSWORD], rotateDemoPasswords: false, readPhoto: (n) => photos[n] ?? null });
    expect(r).toMatchObject({ removedStudents: 0, skippedExisting: 3, students: 2, guardians: 1, reusedGuardians: 2, enrollments: 2, photos: 2, rotated: [] });

    const list = (await admin.get("/students?pageSize=50")).body;
    expect(list.total).toBe(5);
    const byName = Object.fromEntries(list.items.map((x: { fullName: string }) => [x.fullName, x]));
    expect(byName["Ojas Shital Patil"].id).toBe(ojas.id); // existing record kept as it was
    expect(byName["Shivanya Jagdish Chougule"].enrollment.rollNumber).toBe(2);
    expect(byName["Aarav Jagdish Chougule"]).toMatchObject({ className: "Class 3 - A", enrollment: { rollNumber: 3 }, hasPhoto: true });
    expect(byName["Gargi Shital Chougule"]).toMatchObject({ className: "Class 6 - A", enrollment: { rollNumber: 1 } });
    expect(await (async () => (await admin.get("/students?q=9156957111")).body.total)()).toBe(3); // the new sibling shares the parents
    // the parent login made earlier still works and still sees only Ojas
    const parent = await as("shital.patil@example.in", "Parent-own-2026");
    expect((await parent.get("/students")).body.items.map((x: { fullName: string }) => x.fullName)).toEqual(["Ojas Shital Patil"]);

    // running it again adds nothing; an admission number that belongs to a different form stops the import
    const again = await importAdmissionForms(handle.db, more, { mode: "add", demoPasswords: [PASSWORD], rotateDemoPasswords: false, readPhoto: (n) => photos[n] ?? null });
    expect(again).toMatchObject({ skippedExisting: 5, students: 0 });
    const clash = structuredClone(more);
    clash.students[4] = { ...clash.students[4], sourceRef: "7th standard.pdf, page 9", fullName: "Someone Else" };
    await expect(importAdmissionForms(handle.db, clash, { mode: "add", demoPasswords: [PASSWORD], rotateDemoPasswords: false, readPhoto: () => null }))
      .rejects.toThrow(/Admission numbers already used by other students/);
    expect((await admin.get("/students?pageSize=1")).body.total).toBe(5);
  });
});
