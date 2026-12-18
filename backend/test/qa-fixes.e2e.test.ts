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
import { hashPassword } from "../src/modules/auth/password";
import { currentStep, totpAt } from "../src/modules/auth/totp";

/** Behaviour added in the December 2026 QA pass: no fake saves, honest empty data. */
const ORIGIN = "http://localhost:3000";
const PASSWORD = "Test-pass-2026";
let app: INestApplication;
let handle: DbHandle;
let config: ReturnType<typeof loadConfig>;

async function as(email: string, password = PASSWORD) {
  const res = await request(app.getHttpServer()).post("/api/v1/auth/session").set("Origin", ORIGIN).send({ email, password });
  expect(res.status).toBe(200);
  const cookie = (res.headers["set-cookie"] as unknown as string[])[0].split(";")[0];
  const http = app.getHttpServer();
  return {
    user: res.body,
    get: (p: string) => request(http).get("/api/v1" + p).set("Cookie", cookie),
    post: (p: string, b?: object) => request(http).post("/api/v1" + p).set("Cookie", cookie).set("Origin", ORIGIN).send(b),
    put: (p: string, b?: object) => request(http).put("/api/v1" + p).set("Cookie", cookie).set("Origin", ORIGIN).send(b),
    patch: (p: string, b?: object) => request(http).patch("/api/v1" + p).set("Cookie", cookie).set("Origin", ORIGIN).send(b),
  };
}
const login = (email: string, password: string) => request(app.getHttpServer()).post("/api/v1/auth/session").set("Origin", ORIGIN).send({ email, password });

beforeAll(async () => {
  handle = await openDatabase("pglite:memory");
  await handle.migrate();
  await seed(handle.db, { password: PASSWORD, attendanceDays: 5 });
  config = loadConfig({ corsOrigins: [ORIGIN], cookieSecure: false });
  app = await createApp(handle.db, config, { logger: false });
  await app.init();
});
afterAll(async () => {
  await app?.close();
  await handle?.close();
});

describe("QA: sign-in and passwords", () => {
  it("signs in without choosing a role", async () => {
    const r = await login("office@aasiom.in", PASSWORD);
    expect(r.status).toBe(200);
    expect(r.body.role).toBe("STAFF");
  });

  it("changes the user's own password and signs out their other sessions", async () => {
    const first = await as("student@aasiom.in"), second = await as("student@aasiom.in");
    expect((await first.post("/auth/password", { currentPassword: "wrong-one", newPassword: "New-pass-2026!" })).status).toBe(400);
    expect((await first.post("/auth/password", { currentPassword: PASSWORD, newPassword: PASSWORD })).status).toBe(400);
    expect((await first.post("/auth/password", { currentPassword: PASSWORD, newPassword: "short" })).status).toBe(400);
    expect((await first.post("/auth/password", { currentPassword: PASSWORD, newPassword: "New-pass-2026!" })).status).toBe(204);
    expect((await first.get("/auth/me")).status).toBe(200);
    expect((await second.get("/auth/me")).status).toBe(401);
    expect((await login("student@aasiom.in", PASSWORD)).status).toBe(401);
    expect((await login("student@aasiom.in", "New-pass-2026!")).status).toBe(200);
  });
});

describe("QA: fees", () => {
  it("refuses an online payment by a parent (no gateway yet)", async () => {
    const parent = await as("parent@mail.com");
    const kid = parent.user.linkedIds[0] as string;
    await handle.db.execute(sql`insert into fee_invoices (id, school_id, student_id, installment, due_date, amount, concession, paid, status) values ('inv-qa-pay', 'sch-aasiom', ${kid}, 'QA due', '2027-01-31', 3000, 0, 0, 'PENDING')`);
    const inv = (await parent.get(`/students/${kid}/profile`)).body.invoices.find((i: { amount: number; concession: number; paid: number }) => i.amount - i.concession - i.paid > 0);
    expect(inv).toBeTruthy();
    const r = await parent.post("/fees/payments", { invoiceId: inv.id, amount: 100, mode: "UPI", reference: "412345678901" });
    expect(r.status).toBe(403);
    expect(String(r.body.message)).toMatch(/school office/i);
  });

  it("bills a class: preview first, then create, and never twice", async () => {
    const acc = await as("accounts@aasiom.in"), teacher = await as("rakesh.joshi@aasiom.in");
    const grade = (await acc.get("/academics/structure")).body.grades.find((g: { name: string }) => g.name === "Class 4");
    const body = { gradeId: grade.id, annualAmount: 10001, installments: [{ name: "QA Term A", dueDate: "2027-01-15" }, { name: "QA Term B", dueDate: "2027-02-15" }] };
    expect((await teacher.post("/fees/invoices/generate", body)).status).toBe(403);
    expect((await acc.post("/fees/invoices/generate", { ...body, installments: [{ name: "Same", dueDate: "2027-01-01" }, { name: "same", dueDate: "2027-02-01" }] })).status).toBe(400);
    const dry = (await acc.post("/fees/invoices/generate", { ...body, dryRun: true })).body;
    expect(dry.students).toBeGreaterThan(0);
    expect(dry.perInstallment).toEqual([5001, 5000]);
    expect(dry.invoices).toBe(dry.students * 2);
    const before = Number(((await handle.db.execute(sql`select count(*) as n from fee_invoices where installment like 'QA Term%'`)) as unknown as { rows: { n: string }[] }).rows[0].n);
    expect(before).toBe(0);
    const made = (await acc.post("/fees/invoices/generate", body)).body;
    expect(made.invoices).toBe(dry.invoices);
    const again = (await acc.post("/fees/invoices/generate", body)).body;
    expect(again.invoices).toBe(0);
    expect(again.skipped).toBe(dry.invoices);
  });

  it("adds and edits a fee item", async () => {
    const acc = await as("accounts@aasiom.in");
    const c = (await acc.post("/fees/components", { name: "Lab fee", amount: 1200, frequency: "ANNUAL", optional: true })).body;
    expect(c.id).toBeTruthy();
    expect((await acc.patch(`/fees/components/${c.id}`, { amount: 1500 })).body.amount).toBe(1500);
  });
});

describe("QA: staff, library, exams, settings", () => {
  it("decides a leave request and its linked approval together", async () => {
    const principal = await as("principal@aasiom.in");
    const lv = (await principal.get("/staff/leaves")).body.find((l: { id: string }) => l.id === "lv-1");
    expect(lv.status).toBe("PENDING");
    expect(lv.approvalId).toBe("ap-1");
    expect((await principal.post("/staff/leaves/lv-1/decision", { decision: "APPROVED" })).status).toBe(201);
    expect((await principal.post("/staff/leaves/lv-1/decision", { decision: "REJECTED" })).status).toBe(409);
    const ap = (await principal.get("/approvals")).body.find((a: { id: string }) => a.id === "ap-1");
    expect(ap.status).toBe("APPROVED");
  });

  it("issues a book by title (first free copy) and returns it", async () => {
    const office = await as("office@aasiom.in");
    const copies = (await office.get("/library/copies")).body as { bookId: string; status: string; accessionNo: string }[];
    const free = copies.find((c) => c.status === "AVAILABLE")!;
    const stu = (await office.get("/students?pageSize=50")).body.items.map((s: { id: string }) => s.id) as string[];
    const loan = await office.post("/library/loans", { bookId: free.bookId, studentId: stu[30] });
    expect(loan.status).toBe(201);
    const issues = (await office.get("/library/issues")).body as { accessionNo?: string; returnedOn?: string | null }[];
    expect(issues.some((i) => i.accessionNo && !i.returnedOn)).toBe(true);
    expect((await office.post("/library/loans", { studentId: stu[30] })).status).toBe(400);
  });

  it("schedules an exam, opens marks entry and publishes; foundational classes are refused", async () => {
    const principal = await as("principal@aasiom.in"), teacher = await as("rakesh.joshi@aasiom.in");
    const st = (await principal.get("/academics/structure")).body;
    const g = (n: string) => st.grades.find((x: { name: string }) => x.name === n).id;
    const subs = st.subjects.slice(0, 2).map((x: { id: string }) => x.id);
    expect((await principal.post("/exams", { name: "QA Test", term: "Term 2", startDate: "2027-01-10", endDate: "2027-01-12", maxMarks: 20, gradeIds: [g("Class 1")], subjectIds: subs })).status).toBe(400);
    const ex = (await principal.post("/exams", { name: "QA Test", term: "Term 2", startDate: "2027-01-10", endDate: "2027-01-12", maxMarks: 20, gradeIds: [g("Class 7")], subjectIds: subs })).body;
    expect(ex.status).toBe("SCHEDULED");
    expect((await teacher.patch(`/exams/${ex.id}`, { status: "PUBLISHED" })).status).toBe(403);
    expect((await principal.patch(`/exams/${ex.id}`, { status: "MARKS_ENTRY" })).body.status).toBe("MARKS_ENTRY");
    expect((await principal.patch(`/exams/${ex.id}`, { status: "PUBLISHED" })).body.status).toBe("PUBLISHED");
  });

  it("lets every role read the school identity and the admin rename the school", async () => {
    const admin = await as("admin@aasiom.in"), parent = await as("parent@mail.com");
    expect((await admin.put("/settings/school", { name: "International Olympiad School" })).body.name).toBe("International Olympiad School");
    expect((await parent.get("/settings/school")).body.name).toBe("International Olympiad School");
    expect((await parent.put("/settings/school", { name: "Hacked" })).status).toBe(403);
  });
});

describe("QA: honest numbers with no data", () => {
  it("reports today's attendance as not marked when nothing was marked today", async () => {
    const admin = await as("admin@aasiom.in");
    await handle.db.execute(sql`delete from attendance_entries where date = (now() at time zone 'Asia/Kolkata')::date`);
    const d = (await admin.get("/dashboard/summary")).body;
    expect(d.attendanceToday).toBeNull();
    expect(typeof d.staffOnLeaveToday).toBe("number");
  });

  it("flags students with no attendance and no bills, and lists them in class order", async () => {
    const admin = await as("admin@aasiom.in");
    const kid = (await admin.get("/students?pageSize=1")).body.items[0];
    await handle.db.execute(sql`delete from attendance_entries where student_id = ${kid.id}`);
    await handle.db.execute(sql`delete from payments where student_id = ${kid.id}`);
    await handle.db.execute(sql`delete from fee_invoices where student_id = ${kid.id}`);
    const again = (await admin.get(`/students/${kid.id}`)).body;
    expect(again.attendanceMarked).toBe(false);
    expect(again.feeBilled).toBe(false);
    const all = (await admin.get("/students?pageSize=2000")).body.items as { className: string; enrollment?: { rollNumber: number; gradeId: string } }[];
    const order = (await admin.get("/academics/structure")).body.grades.reduce((m: Record<string, number>, x: { id: string; displayOrder: number }) => ({ ...m, [x.id]: x.displayOrder }), {});
    const keys = all.filter((s) => s.enrollment).map((s) => order[s.enrollment!.gradeId]);
    expect(keys).toEqual([...keys].sort((a, b) => a - b));
  });
});

describe("QA: wrong passwords cannot lock the owner out", () => {
  const post = (b: object, cookie?: string) => {
    const r = request(app.getHttpServer()).post("/api/v1/auth/session").set("Origin", ORIGIN);
    return (cookie ? r.set("Cookie", cookie) : r).send(b);
  };
  const deviceOf = (res: request.Response) => ((res.headers["set-cookie"] as unknown as string[]) ?? []).find((c) => c.startsWith("sos_device="))!.split(";")[0];

  it("lets the owner's known browser sign in while a stranger is blocked", async () => {
    const email = "principal@aasiom.in";
    const first = await post({ email, password: PASSWORD });
    expect(first.status).toBe(200);
    const device = deviceOf(first);
    expect(device).toMatch(/^sos_device=.+\..+\..+/);
    for (let i = 0; i < 10; i++) expect((await post({ email, password: "guess-" + i })).status).toBe(401);
    expect((await post({ email, password: PASSWORD })).status).toBe(429);              // stranger: blocked even with the right password
    expect((await post({ email, password: PASSWORD }, "sos_device=forged.value.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")).status).toBe(429); // forged cookie: ignored
    expect((await post({ email, password: PASSWORD }, device)).status).toBe(200);      // owner's browser: still fine
  });

  it("slows down only the known browser that keeps typing the wrong password", async () => {
    const email = "office@aasiom.in";
    const device = deviceOf(await post({ email, password: PASSWORD }));
    for (let i = 0; i < 5; i++) expect((await post({ email, password: "typo-" + i }, device)).status).toBe(401);
    expect((await post({ email, password: PASSWORD }, device)).status).toBe(429);
    expect((await post({ email, password: PASSWORD })).status).toBe(200);              // other devices are not affected
  });

  it("lifts the wait when the office sets a new password", async () => {
    const admin = await as("admin@aasiom.in");
    const users = (await admin.get("/users")).body as { id: string; email: string }[];
    const target = users.find((u) => u.email === "rakesh.joshi@aasiom.in")!;
    for (let i = 0; i < 10; i++) await post({ email: target.email, password: "nope-" + i });
    expect((await post({ email: target.email, password: PASSWORD })).status).toBe(429);
    expect((await admin.patch(`/users/${target.id}`, { password: "Office-Reset-2026!" })).status).toBe(200);
    expect((await post({ email: target.email, password: "Office-Reset-2026!" })).status).toBe(200);
  });

  it("limits wrong current passwords on the change-password form", async () => {
    const s = await as("accounts@aasiom.in").catch(() => null);
    const me = s ?? await as("admin@aasiom.in");
    for (let i = 0; i < 5; i++) expect((await me.post("/auth/password", { currentPassword: "bad-" + i, newPassword: "Whatever-2026!" })).status).toBe(400);
    expect((await me.post("/auth/password", { currentPassword: PASSWORD, newPassword: "Whatever-2026!" })).status).toBe(429);
  });
});

describe("QA: director's P0 containment items", () => {
  const pub = () => request(app.getHttpServer());
  const enquiry = (i: number) => ({ applicantName: `Child ${i} Test`, gradeApplied: "Class 1", guardianName: "Parent Test", phone: "+91 9000000100", note: i === 0 ? "Needs the school bus from Ankali" : undefined });

  it("saves a website enquiry with the parent's note and an unguessable reference; the lookup shows only the stage", async () => {
    const r = await pub().post("/api/v1/public/applications").set("Origin", ORIGIN).send(enquiry(0));
    expect(r.status).toBe(201);
    expect(r.body.referenceNo).toMatch(/^APP-\d{4}-\d{5}-[0-9A-F]{8}$/);
    const s = await pub().get(`/api/v1/public/applications/${r.body.referenceNo}`);
    expect(s.body).toEqual({ referenceNo: r.body.referenceNo, stage: "APPLICATION" });
    const guess = r.body.referenceNo.replace(/-[0-9A-F]{8}$/, "");
    expect((await pub().get(`/api/v1/public/applications/${guess}`)).status).toBe(404);
    const office = await as("office@aasiom.in");
    const row = (await office.get("/admissions")).body.find((a: { referenceNo?: string }) => a.referenceNo === r.body.referenceNo);
    expect(row.note).toBe("Needs the school bus from Ankali");
  });

  it("limits how many enquiries one visitor can send", async () => {
    const codes: number[] = [];
    for (let i = 1; i <= 6; i++) codes.push((await pub().post("/api/v1/public/applications").set("Origin", ORIGIN).set("X-Forwarded-For", "203.0.113.9").send(enquiry(i))).status);
    expect(codes.filter((c) => c === 201).length).toBeLessThanOrEqual(5);
    expect(codes.at(-1)).toBe(429);
  });

  it("refuses the published demo password on the live site", async () => {
    const admin = await as("admin@aasiom.in");
    const users = (await admin.get("/users")).body as { id: string; email: string }[];
    const u = users.find((x) => x.email === "student@aasiom.in")!;
    expect((await admin.patch(`/users/${u.id}`, { password: "Aasiom@2026" })).status).toBe(400); // cannot be set again
    await handle.db.execute(sql`update users set password_hash = ${await hashPassword("Aasiom@2026")} where id = ${u.id}`); // an old account that still has it
    config.nodeEnv = "production";
    try {
      const r = await pub().post("/api/v1/auth/session").set("Origin", ORIGIN).send({ email: u.email, password: "Aasiom@2026" });
      expect(r.status).toBe(401);
      expect(r.body.message).toMatch(/demo password/);
    } finally { config.nodeEnv = "test"; }
    expect((await pub().post("/api/v1/auth/session").set("Origin", ORIGIN).send({ email: u.email, password: "Aasiom@2026" })).status).toBe(200);
  });
});

describe("QA: two-step sign-in, mobile-number sign-in and bulk parent logins", () => {
  const signIn = (b: object) => request(app.getHttpServer()).post("/api/v1/auth/session").set("Origin", ORIGIN).send(b);

  it("turns on two-step sign-in, asks for the code, refuses wrong or reused codes, accepts a recovery code once", async () => {
    const acc = await as("accounts@aasiom.in").catch(async () => as("admin@aasiom.in"));
    const email = acc.user.email as string;
    const pw = PASSWORD;
    const setup = (await acc.post("/auth/two-step/setup")).body;
    expect(setup.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(setup.otpauthUrl).toMatch(/^otpauth:\/\/totp\//);
    expect((await acc.post("/auth/two-step/enable", { code: "000000" })).status).toBe(400);
    const en = await acc.post("/auth/two-step/enable", { code: totpAt(setup.secret, currentStep()) });
    expect(en.status).toBe(201);
    expect(en.body.recoveryCodes).toHaveLength(10);

    const noCode = await signIn({ email, password: pw });
    expect(noCode.status).toBe(401);
    expect(noCode.body.code).toBe("OTP_REQUIRED");
    expect((await signIn({ email, password: pw, otp: "123456" })).body.code).toBe("OTP_INVALID");
    expect((await signIn({ email, password: pw, otp: totpAt(setup.secret, currentStep()) })).status).toBe(401); // already used at setup
    expect((await signIn({ email, password: pw, otp: totpAt(setup.secret, currentStep() + 1) })).status).toBe(200);
    const rc = en.body.recoveryCodes[0] as string;
    expect((await signIn({ email, password: pw, otp: rc.toLowerCase() })).status).toBe(200);
    expect((await signIn({ email, password: pw, otp: rc })).status).toBe(401);      // single use

    // Lost phone: the office turns it off; the password alone works again.
    const admin = await as("admin@aasiom.in");
    const u = ((await admin.get("/users")).body as { id: string; email: string; twoStep: boolean }[]).find((x) => x.email === email)!;
    expect(u.twoStep).toBe(true);
    await admin.patch(`/users/${u.id}`, { resetTwoStep: true }).expect(200);
    expect((await signIn({ email, password: pw })).status).toBe(200);
  });

  it("keeps wrong-password counts in the database, so a restart does not reset them", async () => {
    const before = Number(((await handle.db.execute(sql`select count(*) as n from login_failures`)) as unknown as { rows: { n: string }[] }).rows[0].n);
    await signIn({ email: "nobody-here@example.in", password: "wrong-1" });
    const after = Number(((await handle.db.execute(sql`select count(*) as n from login_failures`)) as unknown as { rows: { n: string }[] }).rows[0].n);
    expect(after).toBe(before + 1);
  });

  it("creates parent logins for every family, prints slips once, and parents sign in with their mobile number", async () => {
    const admin = await as("admin@aasiom.in");
    const dry = (await admin.post("/users/parents/bulk", { dryRun: true })).body;
    expect(dry.families).toBeGreaterThan(10);
    expect(dry.newAccounts).toBeGreaterThan(0);
    expect(dry.slips).toEqual([]);
    const made = (await admin.post("/users/parents/bulk", {})).body;
    expect(made.slips.length).toBe(dry.newAccounts);
    const slip = made.slips[0] as { phone: string; password: string; children: string[] };
    expect(slip.phone).toMatch(/^[6-9]\d{9}$/);
    expect(slip.password).toMatch(/^(?=.*[a-z])(?=.*\d)[a-z2-9]{10}$/);
    // Nothing new the second time.
    expect((await admin.post("/users/parents/bulk", { dryRun: true })).body.newAccounts).toBe(0);

    // Parent signs in with the mobile number (any common format), must set their own password first.
    const r = await signIn({ email: `+91 ${slip.phone.slice(0, 5)} ${slip.phone.slice(5)}`, password: slip.password });
    expect(r.status).toBe(200);
    expect(r.body.role).toBe("PARENT");
    expect(r.body.mustChangePassword).toBe(true);
    const cookie = (r.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("sos_session="))!.split(";")[0];
    const get = (p: string) => request(app.getHttpServer()).get("/api/v1" + p).set("Cookie", cookie);
    expect((await get("/students")).status).toBe(403);
    await request(app.getHttpServer()).post("/api/v1/auth/password").set("Cookie", cookie).set("Origin", ORIGIN)
      .send({ currentPassword: slip.password, newPassword: "Family-own-2026" }).expect(204);
    const kids = (await get("/students")).body.items as { fullName: string }[];
    expect(kids.length).toBe(slip.children.length);
  });

  it("refuses a mobile number already used by another account", async () => {
    const admin = await as("admin@aasiom.in");
    const parentPhone = ((await admin.get("/users")).body as { phone?: string; role: string }[]).find((u) => u.role === "PARENT" && u.phone)!.phone!;
    const r = await admin.post("/users", { phone: parentPhone, fullName: "Someone Else", password: "Another-pass-2026", role: "STAFF" });
    expect(r.status).toBe(409);
  });
});

describe("QA: the short memory for speed never shows outdated answers", () => {
  const signOut = (cookie: string) => request(app.getHttpServer()).delete("/api/v1/auth/session").set("Cookie", cookie).set("Origin", ORIGIN);
  const me = (cookie: string) => request(app.getHttpServer()).get("/api/v1/auth/me").set("Cookie", cookie);

  it("asks the database fewer questions the second time", async () => {
    const admin = await as("admin@aasiom.in");
    await admin.get("/homework").expect(200);
    const client = (handle.db as unknown as { session: { client: { query: (...a: unknown[]) => unknown } } }).session.client;
    const real = client.query; let n = 0;
    client.query = function (...a: unknown[]) { n++; return real.apply(client, a); };
    try { await admin.get("/auth/me").expect(200); expect(n).toBe(0); await admin.get("/homework").expect(200); } finally { client.query = real; }
    expect(n).toBeLessThanOrEqual(4);
  });

  it("ends a session at once on sign-out", async () => {
    const r = await login("accounts@aasiom.in", PASSWORD);
    const cookie = (r.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("sos_session="))!.split(";")[0];
    expect((await me(cookie)).status).toBe(200);
    await signOut(cookie);
    expect((await me(cookie)).status).toBe(401);
  });

  it("applies a new role and a blocked account to people who are already signed in", async () => {
    const admin = await as("admin@aasiom.in");
    const made = await admin.post("/users", { email: "temp.clerk@example.in", fullName: "Temp Clerk", password: "Clerk-pass-2026", role: "PRINCIPAL" });
    expect(made.status).toBeLessThan(300);
    const clerk = await as("temp.clerk@example.in", "Clerk-pass-2026").catch(() => null);
    const id = ((await admin.get("/users")).body as { id: string; email: string }[]).find((u) => u.email === "temp.clerk@example.in")!.id;
    expect(clerk).toBeTruthy();
    await handle.db.execute(sql`update users set must_change_password = false where id = ${id}`);
    await admin.patch(`/users/${id}`, { title: "Clerk" }).expect(200);
    expect((await clerk!.get("/audit-events")).status).toBe(200);
    await admin.patch(`/users/${id}`, { status: "INACTIVE" }).expect(200);
    expect((await clerk!.get("/auth/me")).status).toBe(401);
  });

  it("shows a renamed subject straight away", async () => {
    const admin = await as("admin@aasiom.in");
    const sec = (await admin.get("/academics/structure")).body.sections.find((s: { id: string }) => s.id === "sec-10-A") ?? (await admin.get("/academics/structure")).body.sections[0];
    const before = (await admin.get(`/timetable/sections/${sec.id}`)).body as { subjectId: string; subject: string }[];
    expect(before.length).toBeGreaterThan(0);
    const { subjectId, subject } = before[0];
    await admin.patch(`/subjects/${subjectId}`, { name: "Renamed Subject" }).expect(200);
    const after = (await admin.get(`/timetable/sections/${sec.id}`)).body as { subjectId: string; subject: string }[];
    expect(after.find((t) => t.subjectId === subjectId)!.subject).toBe("Renamed Subject");
    await admin.patch(`/subjects/${subjectId}`, { name: subject }).expect(200);
  });
});
