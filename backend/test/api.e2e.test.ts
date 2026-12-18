import "reflect-metadata";
import { after as afterAll, before as beforeAll, describe, it } from "node:test";
import { expect } from "expect";
import type { INestApplication } from "@nestjs/common";
import { sql } from "drizzle-orm";
import request from "supertest";
import { createApp } from "../src/app.factory";
import { loadConfig } from "../src/config";
import { openDatabase, type DbHandle } from "../src/database/db";
import { seed } from "../src/database/seed/seed";

const ORIGIN = "http://localhost:3000";
const PASSWORD = "Test-pass-2026";
let app: INestApplication;
let handle: DbHandle;
let parentKids: string[] = [];

/** Signs in and returns a helper that sends the session cookie and allowed Origin. */
async function as(email: string) {
  const res = await request(app.getHttpServer()).post("/api/v1/auth/session").set("Origin", ORIGIN).send({ email, password: PASSWORD });
  expect(res.status).toBe(200);
  const cookie = (res.headers["set-cookie"] as unknown as string[])[0].split(";")[0];
  const http = app.getHttpServer();
  return {
    user: res.body,
    get: (p: string) => request(http).get("/api/v1" + p).set("Cookie", cookie),
    post: (p: string, b?: object) => request(http).post("/api/v1" + p).set("Cookie", cookie).set("Origin", ORIGIN).send(b),
    patch: (p: string, b?: object) => request(http).patch("/api/v1" + p).set("Cookie", cookie).set("Origin", ORIGIN).send(b),
    del: (p: string) => request(http).delete("/api/v1" + p).set("Cookie", cookie).set("Origin", ORIGIN),
    raw: { cookie },
  };
}

beforeAll(async () => {
  handle = await openDatabase("pglite:memory");
  await handle.migrate();
  await seed(handle.db, { password: PASSWORD, attendanceDays: 5 });
  app = await createApp(handle.db, loadConfig({ corsOrigins: [ORIGIN], cookieSecure: false }), { logger: false });
  await app.init();
});
afterAll(async () => {
  await app?.close();
  await handle?.close();
});

describe("authentication", () => {
  it("serves health without a session and rejects everything else", async () => {
    await request(app.getHttpServer()).get("/api/v1/health").expect(200);
    const r = await request(app.getHttpServer()).get("/api/v1/students");
    expect(r.status).toBe(401);
    expect(r.body.code).toBe("UNAUTHENTICATED");
  });

  it("signs in with an httpOnly SameSite=Strict cookie and returns the session user", async () => {
    const res = await request(app.getHttpServer()).post("/api/v1/auth/session").send({ email: "rakesh.joshi@aasiom.in", password: PASSWORD, role: "TEACHER" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ role: "TEACHER", linkedIds: ["st-004"], name: "Rakesh Joshi" });
    const cookie = (res.headers["set-cookie"] as unknown as string[])[0];
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
  });

  it("rejects a wrong password or a role the account does not hold with one generic message", async () => {
    const bad = await request(app.getHttpServer()).post("/api/v1/auth/session").send({ email: "office@aasiom.in", password: "nope" });
    const role = await request(app.getHttpServer()).post("/api/v1/auth/session").send({ email: "office@aasiom.in", password: PASSWORD, role: "SCHOOL_ADMIN" });
    expect(bad.status).toBe(401);
    expect(role.status).toBe(401);
    expect(bad.body.message).toBe(role.body.message);
  });

  it("stops sign-ins from unknown devices after 10 failures", async () => {
    const email = "accounts@aasiom.in";
    for (let i = 0; i < 10; i++) await request(app.getHttpServer()).post("/api/v1/auth/session").send({ email, password: "wrong" }).expect(401);
    const locked = await request(app.getHttpServer()).post("/api/v1/auth/session").send({ email, password: PASSWORD });
    expect(locked.status).toBe(429);
  });

  it("revokes the session on sign-out and audits both events", async () => {
    const s = await as("office@aasiom.in");
    await s.get("/auth/me").expect(200);
    await s.del("/auth/session").expect(204);
    await s.get("/auth/me").expect(401);
    const admin = await as("admin@aasiom.in");
    const audit = (await admin.get("/audit-events")).body as { action: string; actor: string }[];
    expect(audit.some((a) => a.action === "LOGOUT" && a.actor === "Ganesh Phadtare")).toBe(true);
    expect(audit.some((a) => a.action === "LOGIN" && a.actor === "Ganesh Phadtare")).toBe(true);
  });

  it("blocks cookie-authenticated writes from a foreign or missing Origin (CSRF)", async () => {
    const s = await as("admin@aasiom.in");
    const r = await request(app.getHttpServer()).post("/api/v1/notices").set("Cookie", s.raw.cookie).set("Origin", "https://evil.example")
      .send({ title: "x", body: "y", category: "GENERAL", audience: ["ALL"] });
    expect(r.status).toBe(403);
    const none = await request(app.getHttpServer()).post("/api/v1/notices").set("Cookie", s.raw.cookie).send({ title: "x", body: "y", category: "GENERAL", audience: ["ALL"] });
    expect(none.status).toBe(403);
  });
});

describe("authorisation and record scoping", () => {
  it("denies routes outside a role's permissions", async () => {
    const teacher = await as("rakesh.joshi@aasiom.in");
    await teacher.get("/audit-events").expect(403);
    await teacher.get("/fees/summary").expect(403);
    const parent = await as("parent@mail.com");
    await parent.get("/staff").expect(403);
    await parent.get("/approvals").expect(403);
  });

  it("limits a parent to their linked children", async () => {
    const parent = await as("parent@mail.com");
    parentKids = parent.user.linkedIds;
    expect(parentKids).toHaveLength(2);
    const list = await parent.get("/students?pageSize=100");
    expect(list.body.total).toBe(2);
    await parent.get(`/students/${parentKids[0]}/profile`).expect(200);
    const other = await parent.get("/students/stu-0001/profile");
    expect(other.status).toBe(403);
    const inv = await parent.get("/fees/invoices?pageSize=100");
    expect(inv.body.items.length).toBeGreaterThan(0);
    expect(inv.body.items.every((i: { studentId: string }) => parentKids.includes(i.studentId))).toBe(true);
  });

  it("shows notices only for the caller's audience", async () => {
    const parent = await as("parent@mail.com");
    const notices = (await parent.get("/notices")).body as { audience: string[] }[];
    expect(notices.length).toBeGreaterThan(0);
    expect(notices.every((n) => n.audience.includes("ALL") || n.audience.includes("PARENTS"))).toBe(true);
  });

  it("limits a teacher to assigned sections and hides salaries", async () => {
    const teacher = await as("rakesh.joshi@aasiom.in");
    const me = (await teacher.get("/staff/st-004")).body;
    const mySections: string[] = me.assignments.filter((a: { status: string }) => a.status === "ACTIVE").map((a: { sectionId: string }) => a.sectionId);
    const list = await teacher.get("/students?pageSize=5000");
    expect(list.body.items.every((s: { enrollment: { sectionId: string } }) => mySections.includes(s.enrollment.sectionId))).toBe(true);
    await teacher.get("/staff/st-001").expect(403);
    const staff = (await teacher.get("/staff")).body as Record<string, unknown>[];
    expect(staff.every((s) => !("monthlySalary" in s))).toBe(true);
    const other = ["sec-0-A", "sec-1-A", "sec-2-A"].find((s) => !mySections.includes(s))!;
    await teacher.get(`/attendance/sections/${other}?date=2026-11-06`).expect(403);
  });
});

describe("business rules", () => {
  it("saves attendance once per student and day, writing an audit row", async () => {
    const admin = await as("admin@aasiom.in");
    const date = "2026-11-02";
    const before = (await admin.get(`/attendance/sections/sec-12-A?date=${date}`)).body;
    const marks = Object.fromEntries(before.rows.map((r: { studentId: string }, i: number) => [r.studentId, i === 0 ? "A" : "P"]));
    await admin.post("/attendance/sections/sec-12-A", { date, marks }).expect(200);
    await admin.post("/attendance/sections/sec-12-A", { date, marks }).expect(200);
    const after = (await admin.get(`/attendance/sections/sec-12-A?date=${date}`)).body;
    expect(after.saved).toBe(true);
    expect(after.rows[0].mark).toBe("A");
    await admin.post("/attendance/sections/sec-12-A", { date: "2099-01-01", marks }).expect(400);
    await admin.post("/attendance/sections/sec-12-A", { date, marks: { "stu-0001": "P" } }).expect(400);
    const audit = (await admin.get("/audit-events")).body as { entity: string }[];
    expect(audit[0].entity).toBe("attendance");
  });

  it("collects fees with gap-free receipt numbers and refuses over-payment", async () => {
    const acc = await as("principal@aasiom.in"); // principal may read fees but not collect
    await acc.post("/fees/payments", { invoiceId: "x", amount: 1, mode: "CASH" }).expect(403);
    const admin = await as("admin@aasiom.in");
    const due = (await admin.get("/fees/invoices?status=OVERDUE&pageSize=1")).body.items[0];
    await admin.post("/fees/payments", { invoiceId: due.id, amount: due.balance + 1, mode: "CASH" }).expect(400);
    const p1 = (await admin.post("/fees/payments", { invoiceId: due.id, amount: 100, mode: "CASH" }).expect(201)).body;
    await admin.post("/fees/payments", { invoiceId: due.id, amount: 100, mode: "UPI" }).expect(400); // UPI needs its transaction number
    const p2 = (await admin.post("/fees/payments", { invoiceId: due.id, amount: 100, mode: "UPI", reference: "412345678901" }).expect(201)).body;
    expect(p2.reference).toBe("412345678901");
    expect(p1.reference).toBeUndefined();
    const n = (r: string) => Number(r.split("/").pop());
    expect(n(p2.receiptNo)).toBe(n(p1.receiptNo) + 1);
    const inv = (await admin.get(`/fees/invoices?q=${encodeURIComponent(due.admissionNumber)}&pageSize=10`)).body.items.find((i: { id: string }) => i.id === due.id);
    expect(inv.paid).toBe(due.paid + 200);
    expect(inv.status).toBe("PARTIAL");
  });

  it("never lets a parent record a payment: there is no verified payment gateway yet", async () => {
    const parent = await as("parent@mail.com");
    const admin = await as("admin@aasiom.in");
    await handle.db.execute(sql`insert into fee_invoices (id, school_id, student_id, installment, due_date, amount, concession, paid, status) values ('inv-parent-try', 'sch-aasiom', ${parentKids[0]}, 'Synthetic', '2027-01-31', 2000, 0, 0, 'PENDING')`);
    const other = (await admin.get("/fees/invoices?status=OVERDUE&pageSize=50")).body.items.find((i: { studentId: string }) => !parentKids.includes(i.studentId));
    await parent.post("/fees/payments", { invoiceId: other.id, amount: 10, mode: "UPI", reference: "12345678" }).expect(403);
    await parent.post("/fees/payments", { invoiceId: "inv-parent-try", amount: 10, mode: "UPI", reference: "12345678" }).expect(403);
    const after = (await admin.get(`/fees/invoices?studentId=${parentKids[0]}&pageSize=50`)).body.items.find((i: { id: string }) => i.id === "inv-parent-try");
    expect(after.paid).toBe(0);
  });

  it("validates marks and locks published exams", async () => {
    const admin = await as("admin@aasiom.in");
    const sheet = (await admin.get("/exams/ex-3/marks?sectionId=sec-12-A&subjectId=sub-MAT")).body;
    const sid = sheet.rows[0].studentId;
    await admin.patch("/exams/ex-3/marks", { subjectId: "sub-MAT", values: { [sid]: 26 } }).expect(400);
    await admin.patch("/exams/ex-3/marks", { subjectId: "sub-MAT", values: { [sid]: 24 } }).expect(200);
    const again = (await admin.get("/exams/ex-3/marks?sectionId=sec-12-A&subjectId=sub-MAT")).body;
    expect(again.rows[0].obtained).toBe(24);
    await admin.patch("/exams/ex-2/marks", { subjectId: "sub-MAT", values: { [sid]: 50 } }).expect(409);
  });

  it("admits a student atomically and rejects duplicate admission numbers", async () => {
    const office = await as("office@aasiom.in");
    const body = { fullName: "Test Student", admissionNumber: "AES/2026/9001", gender: "F", sectionId: "sec-4-A", guardianName: "Test Guardian", guardianPhone: "+91 9000000000", relationship: "MOTHER" };
    const r = await office.post("/students", body).expect(201);
    expect(r.body).toMatchObject({ className: "Class 2 - A", primaryGuardian: { name: "Test Guardian", relationship: "MOTHER" }, enrollment: { status: "ACTIVE" } });
    const dup = await office.post("/students", { ...body, admissionNumber: "aes/2026/9001" });
    expect(dup.status).toBe(409);
    await office.post("/students", { ...body, admissionNumber: "bad number!" }).expect(400);
    await office.post("/students", { ...body, admissionNumber: "AES/2026/9002", extra: 1 }).expect(400);
  });

  it("transfers a student by closing the old enrollment and opening the new one together", async () => {
    const admin = await as("admin@aasiom.in");
    await admin.post("/students/stu-0100/enrollments", { sectionId: "sec-4-B", startDate: "2026-11-01" }).expect(201);
    const ens = (await admin.get("/students/stu-0100/enrollments")).body as { status: string; sectionId: string; endDate?: string }[];
    expect(ens.filter((e) => e.status === "ACTIVE")).toHaveLength(1);
    expect(ens.find((e) => e.status === "ACTIVE")!.sectionId).toBe("sec-4-B");
    expect(ens.find((e) => e.status === "COMPLETED")!.endDate).toBe("2026-10-31");
    // the database refuses inactivating a student who is still enrolled
    const r = await admin.patch("/students/stu-0100", { status: "INACTIVE" });
    expect(r.status).toBe(409);
  });

  it("decides an approval once and updates the linked leave request", async () => {
    const principal = await as("principal@aasiom.in");
    await principal.post("/approvals/ap-1/decision", { decision: "APPROVED" }).expect(201);
    await principal.post("/approvals/ap-1/decision", { decision: "REJECTED" }).expect(409);
    const leaves = (await principal.get("/staff/leaves")).body as { id: string; status: string }[];
    expect(leaves.find((l) => l.id === "lv-1")!.status).toBe("APPROVED");
  });

  it("keeps the audit trail append-only", async () => {
    await expect(handle.db.execute(sql`update audit_events set summary = 'tampered'`)).rejects.toThrow();
    await expect(handle.db.execute(sql`delete from audit_events`)).rejects.toThrow();
  });

  it("creates user accounts with a password policy and lets them sign in", async () => {
    const admin = await as("admin@aasiom.in");
    await admin.post("/users", { email: "new.teacher@aasiom.in", fullName: "New Teacher", password: "short", role: "TEACHER", staffId: "st-010" }).expect(400);
    await admin.post("/users", { email: "new.teacher@aasiom.in", fullName: "New Teacher", password: PASSWORD, role: "TEACHER" }).expect(400);
    await admin.post("/users", { email: "new.teacher@aasiom.in", fullName: "New Teacher", password: PASSWORD, role: "TEACHER", staffId: "st-010" }).expect(201);
    const t = await as("new.teacher@aasiom.in");
    expect(t.user).toMatchObject({ role: "TEACHER", linkedIds: ["st-010"] });
  });
});

describe("homework files", () => {
  const pdf = Buffer.from("%PDF-1.4 test homework").toString("base64");

  it("lets teachers attach files and parents submit work for their own child only", async () => {
    const parent = await as("parent@mail.com");
    const kid = parent.user.linkedIds[0];
    const list = await parent.get("/homework").expect(200);
    const hw = list.body[0];
    expect(hw).toBeTruthy();

    // admin attaches a worksheet (admins are not limited by section)
    const admin = await as("admin@aasiom.in");
    const att = await admin.post(`/homework/${hw.id}/files`, { fileName: "worksheet.pdf", mimeType: "application/pdf", dataBase64: pdf }).expect(201);
    expect(att.body).toMatchObject({ kind: "ATTACHMENT", fileName: "worksheet.pdf", studentId: null });

    // parent submits on behalf of their child; another student's id is refused
    const sub = await parent.post(`/homework/${hw.id}/files`, { fileName: "answers.pdf", mimeType: "application/pdf", dataBase64: pdf, studentId: kid }).expect(201);
    expect(sub.body).toMatchObject({ kind: "SUBMISSION", studentId: kid });
    await parent.post(`/homework/${hw.id}/files`, { fileName: "x.pdf", mimeType: "application/pdf", dataBase64: pdf, studentId: "stu-0001-not-mine" }).expect(403);
    await parent.post(`/homework/${hw.id}/files`, { fileName: "evil.html", mimeType: "text/html", dataBase64: pdf, studentId: kid }).expect(400);

    // download is forced as an attachment with the original bytes
    const dl = await parent.get(`/homework/files/${att.body.id}`).buffer(true).expect(200);
    expect(dl.headers["content-disposition"]).toContain("attachment");
    expect(Buffer.from(dl.body).toString()).toContain("%PDF-1.4");

    // the parent sees the attachment and their submission; only the uploader can delete
    const files = await parent.get(`/homework/${hw.id}/files`).expect(200);
    expect(files.body.map((f: { kind: string }) => f.kind).sort()).toEqual(["ATTACHMENT", "SUBMISSION"]);
    await parent.del(`/homework/files/${att.body.id}`).expect(403);
    await parent.del(`/homework/files/${sub.body.id}`).expect(204);
  });
});

/**
 * SRS v2.0 Phase 0 — stage-aware assessment and admission screening.
 * Foundational Stage (pre-primary to Class 2) is assessed by observation, not marks:
 * CBSE HPC Teacher Guide / NCF-FS 2022. Screening at admission is barred by RTE s.13.
 */
describe("stage-aware assessment", () => {
  const gradeNamed = async (admin: Awaited<ReturnType<typeof as>>, name: string) => {
    const gs = await admin.get("/academics/grades");
    expect(gs.status).toBe(200);
    const g = (gs.body as { id: string; name: string }[]).find((x) => x.name === name);
    expect(g).toBeDefined();
    return g!;
  };

  it("refuses to schedule a marks-based exam for a Foundational grade", async () => {
    const admin = await as("admin@aasiom.in");
    const nursery = await gradeNamed(admin, "Nursery");
    const subs = await admin.get("/subjects");
    const r = await admin.post("/exams", {
      name: "Unit Test 3", term: "Term 2", startDate: "2027-01-10", endDate: "2027-01-14",
      maxMarks: 25, subjectIds: [(subs.body as { id: string }[])[0].id], gradeIds: [nursery.id],
    });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/Foundational/);
  });

  it("still schedules an exam for a Secondary grade", async () => {
    const admin = await as("admin@aasiom.in");
    const ten = await gradeNamed(admin, "Class 10");
    const subs = await admin.get("/subjects");
    const r = await admin.post("/exams", {
      name: "Pre-Board", term: "Term 2", startDate: "2027-01-10", endDate: "2027-01-14",
      maxMarks: 80, subjectIds: [(subs.body as { id: string }[])[0].id], gradeIds: [ten.id],
    });
    expect(r.status).toBe(201);
  });

  it("refuses a ranked result sheet for a Foundational section", async () => {
    const admin = await as("admin@aasiom.in");
    const nurseryGrade = await gradeNamed(admin, "Nursery");
    const secs = await admin.get("/academics/sections");
    const nursery = (secs.body as { id: string; gradeId: string }[]).find((s) => s.gradeId === nurseryGrade.id);
    expect(nursery).toBeDefined();
    const exams = await admin.get("/exams");
    const exId = (exams.body as { id: string }[])[0].id;
    const r = await admin.get(`/exams/${exId}/results?sectionId=${nursery!.id}`);
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/observation/i);
  });

  it("separates marks entry from exam management and result publication", async () => {
    const teacher = await as("rakesh.joshi@aasiom.in");
    const subs = await teacher.get("/subjects");
    // A teacher may not schedule an exam...
    const create = await teacher.post("/exams", {
      name: "Teacher-made", term: "Term 2", startDate: "2027-02-01", endDate: "2027-02-02",
      maxMarks: 20, subjectIds: [(subs.body as { id: string }[])[0].id], gradeIds: ["x"],
    });
    expect(create.status).toBe(403);
    // ...nor publish results.
    const exams = await teacher.get("/exams");
    const exId = (exams.body as { id: string }[])[0].id;
    const publish = await teacher.patch(`/exams/${exId}`, { status: "PUBLISHED" });
    expect(publish.status).toBe(403);
  });
});

describe("admission screening", () => {
  it("refuses a screening score for a class the school has not opted in", async () => {
    const admin = await as("admin@aasiom.in");
    const r = await admin.post("/admissions", {
      applicantName: "Test Applicant", gradeApplied: "Nursery", guardianName: "Test Guardian",
      phone: "+91 9000000000", source: "WALK_IN", score: 72,
    });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/Screening scores are not recorded/);
  });

  it("accepts the same application without a score", async () => {
    const admin = await as("admin@aasiom.in");
    const r = await admin.post("/admissions", {
      applicantName: "Test Applicant", gradeApplied: "Nursery", guardianName: "Test Guardian",
      phone: "+91 9000000000", source: "WALK_IN",
    });
    expect(r.status).toBe(201);
    expect(r.body.score).toBeUndefined();
  });
});
