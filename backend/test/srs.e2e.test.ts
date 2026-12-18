import "reflect-metadata";
import { after as afterAll, before as beforeAll, describe, it } from "node:test";
import { expect } from "expect";
import type { INestApplication } from "@nestjs/common";
import { sql } from "drizzle-orm";
import request from "supertest";
import { createApp } from "../src/app.factory";
import { loadConfig } from "../src/config";
import { openDatabase, type DbHandle } from "../src/database/db";
import { photos, schools } from "../src/database/schema";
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
    user: res.body,
    get: (p: string) => request(http).get("/api/v1" + p).set("Cookie", cookie),
    post: (p: string, b?: object) => request(http).post("/api/v1" + p).set("Cookie", cookie).set("Origin", ORIGIN).send(b),
    put: (p: string, b?: object) => request(http).put("/api/v1" + p).set("Cookie", cookie).set("Origin", ORIGIN).send(b),
    patch: (p: string, b?: object) => request(http).patch("/api/v1" + p).set("Cookie", cookie).set("Origin", ORIGIN).send(b),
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

describe("SRS v2.1: stage gate and screening", () => {
  it("refuses marks, ranked results and marks-based exams for Foundational classes", async () => {
    const admin = await as("admin@aasiom.in");
    const exam = { name: "Unit test", term: "T1", startDate: "2026-12-01", endDate: "2026-12-05", maxMarks: 25, subjectIds: ["sub-MAT"], gradeIds: ["g-3"] };
    expect((await admin.post("/exams", exam)).status).toBe(400);
    expect((await admin.get("/exams/ex-3/marks?sectionId=sec-3-A&subjectId=sub-MAT")).status).toBe(409);
    expect((await admin.get("/exams/ex-3/results?sectionId=sec-3-A")).status).toBe(409);
    expect((await admin.post("/exams", { ...exam, gradeIds: ["g-12"] })).status).toBe(201);
  });
  it("splits exams:write: teachers cannot create terms or publish", async () => {
    const teacher = await as("rakesh.joshi@aasiom.in");
    expect((await teacher.post("/exams", {})).status).toBe(403);
    expect((await teacher.patch("/exams/ex-3", { status: "PUBLISHED" })).status).toBe(403);
  });
  it("rejects a screening score and never returns one", async () => {
    const office = await as("office@aasiom.in");
    const base = { applicantName: "Test Child", gradeApplied: "Nursery", guardianName: "Test Parent", phone: "+91 9000000000", source: "WALK_IN" };
    expect((await office.post("/admissions", { ...base, score: 66 })).status).toBe(400);
    expect((await office.post("/admissions", base)).status).toBe(201);
    const list = (await office.get("/admissions")).body as Record<string, unknown>[];
    expect(list.every((a) => !("score" in a))).toBe(true);
  });
});

describe("SRS v2.1: Holistic Progress Card", () => {
  let cardId = "";
  it("runs observation, draft, submit, moderate with separation of duties", async () => {
    const admin = await as("admin@aasiom.in"), principal = await as("principal@aasiom.in");
    const cov = (await admin.get("/hpc/coverage?sectionId=sec-3-A&term=Term%201")).body;
    expect(cov.stage).toBe("FOUNDATIONAL");
    const learner = cov.learnersWithNoEvidence[0].id as string;
    const comps = (await admin.get("/hpc/competencies?stage=FOUNDATIONAL")).body as { id: string }[];
    expect((await admin.post("/hpc/observations", { studentId: learner, competencyId: "cmp-ps-1", term: "Term 1", mode: "LEVEL", level: "BEGINNER" })).status).toBe(400);
    expect((await admin.post("/hpc/observations", { studentId: learner, competencyId: comps[0].id, term: "Term 1", mode: "ANECDOTAL" })).status).toBe(400);
    const items = comps.map((c) => ({ studentId: learner, competencyId: c.id, term: "Term 1", mode: "LEVEL", level: "PROGRESSING", note: "Built a tower with a friend" }));
    expect((await admin.post("/hpc/observations/bulk", { items })).body.saved).toBe(comps.length);

    const card = (await admin.post("/hpc/cards", { studentId: learner, term: "Term 1", teacherSummary: "" })).body;
    cardId = card.id;
    expect(card.state).toBe("DRAFT");
    expect(JSON.stringify(card.snapshot)).not.toMatch(/rank|percentile|marks/i);
    expect((await admin.post(`/hpc/cards/${card.id}/publish`)).status).toBe(409);
    await admin.post(`/hpc/cards/${card.id}/submit`).expect(201);
    expect((await admin.post(`/hpc/cards/${card.id}/moderate`)).status).toBe(403);
    await principal.post(`/hpc/cards/${card.id}/moderate`).expect(201);
    expect((await admin.post(`/hpc/cards/${card.id}/publish`)).status).toBe(400);
  });

  it("keeps drafts hidden from families and templates immutable (new version only)", async () => {
    const admin = await as("admin@aasiom.in"), parent = await as("parent@mail.com");
    expect(cardId).not.toBe("");
    expect((await parent.get(`/hpc/cards/${cardId}`)).status).toBeGreaterThanOrEqual(403);
    expect((await parent.get("/hpc/cards")).body).toEqual([]);
    const t = (await admin.post("/hpc/templates", { stage: "FOUNDATIONAL" })).body;
    expect(t.version).toBe(2);
  });

  it("publishes once complete, then a correction supersedes it while the original stays retrievable", async () => {
    const admin = await as("admin@aasiom.in");
    await handle.db.execute(sql`update hpc_cards set teacher_summary = 'Curious and cooperative.' where id = ${cardId}`);
    expect((await admin.post(`/hpc/cards/${cardId}/publish`)).body.state).toBe("PUBLISHED");
    const fix = (await admin.post(`/hpc/cards/${cardId}/correct`, { reason: "Wrong level on C-1.1" })).body;
    expect(fix.version).toBe(2);
    expect(fix.state).toBe("DRAFT");
    expect((await admin.get(`/hpc/cards/${cardId}`)).body.state).toBe("CORRECTED");
  });

  it("lets parents give feedback on their own child only and keeps observation notes staff-only", async () => {
    const parent = await as("parent@mail.com");
    const kid = parent.user.linkedIds[0] as string;
    await parent.post("/hpc/parent-feedback", { studentId: kid, term: "Term 1", enjoys: "Drawing" }).expect(201);
    expect((await parent.post("/hpc/parent-feedback", { studentId: "st-001", term: "Term 1" })).status).toBe(403);
    expect((await parent.get(`/hpc/observations?studentId=${kid}`)).status).toBe(403);
  });
});

describe("SRS v2.1: documents", () => {
  it("routes a request through verify, approve and issue; verifies publicly without the body; revokes", async () => {
    const parent = await as("parent@mail.com"), office = await as("office@aasiom.in"), principal = await as("principal@aasiom.in");
    const kid = parent.user.linkedIds[0] as string;
    const r = (await parent.post("/document-requests", { studentId: kid, typeCode: "BONAFIDE", purpose: "Passport application" })).body;
    expect(r.status).toBe("SUBMITTED");
    expect((await parent.post("/document-requests", { studentId: kid, typeCode: "BONAFIDE", purpose: "Again please" })).status).toBe(409);
    expect((await parent.post(`/document-requests/${r.id}/approve`)).status).toBe(403);
    expect((await principal.post(`/document-requests/${r.id}/approve`)).status).toBe(409);
    await office.post(`/document-requests/${r.id}/verify`, { decision: "VERIFIED" }).expect(201);
    await principal.post(`/document-requests/${r.id}/approve`).expect(201);
    const noPhoto = await principal.post(`/document-requests/${r.id}/issue`);
    expect([noPhoto.status, JSON.stringify(noPhoto.body)]).toEqual([409, expect.stringContaining("photo")]);
    await handle.db.insert(photos).values({ id: "ph-bonafide", schoolId: (await handle.db.select().from(schools))[0].id, ownerType: "STUDENT", ownerId: kid, mimeType: "image/png", size: 3, data: Buffer.from("png") });
    const issued = (await principal.post(`/document-requests/${r.id}/issue`)).body;
    expect(issued.issueNumber).toMatch(/^DOC-\d{4}-\d{6}$/);
    const pub = await request(app.getHttpServer()).get(`/api/v1/documents/verify/${issued.issueNumber}`);
    expect(pub.body).toMatchObject({ valid: true, type: "Bonafide certificate" });
    expect(Object.keys(pub.body).sort()).toEqual(["issueNumber", "issuedOn", "status", "type", "valid"]);
    await principal.post(`/document-requests/${r.id}/revoke`, { reason: "Issued in error" }).expect(201);
    expect((await request(app.getHttpServer()).get(`/api/v1/documents/verify/${issued.issueNumber}`)).body.valid).toBe(false);
  });

  it("holds an optional fee-gated document for dues and a leaving certificate until every fee is paid", async () => {
    const parent = await as("parent@mail.com"), office = await as("office@aasiom.in"), principal = await as("principal@aasiom.in");
    const kid = parent.user.linkedIds[1] as string;
    await handle.db.execute(sql`update document_types set fee_hold = true where code = 'CHARACTER'`);
    await handle.db.execute(sql`insert into fee_invoices (id, school_id, student_id, installment, due_date, amount, concession, paid, status) values ('inv-hold-1', 'sch-aasiom', ${kid}, 'Test', '2026-01-01', 5000, 0, 0, 'OVERDUE')`);
    const gated = (await parent.post("/document-requests", { studentId: kid, typeCode: "CHARACTER", purpose: "School transfer" })).body;
    await office.post(`/document-requests/${gated.id}/verify`, { decision: "VERIFIED" }).expect(201);
    expect((await principal.post(`/document-requests/${gated.id}/approve`)).body.status).toBe("AWAITING_CLEARANCE");
    const tc = (await parent.post("/document-requests", { studentId: kid, typeCode: "TC", purpose: "Moving to another school" })).body;
    await office.post(`/document-requests/${tc.id}/verify`, { decision: "VERIFIED" }).expect(201);
    expect((await principal.post(`/document-requests/${tc.id}/approve`)).body.status).toBe("AWAITING_CLEARANCE");
    await handle.db.execute(sql`update fee_invoices set paid = amount - concession, status = 'PAID' where student_id = ${kid}`);
    expect((await principal.post(`/document-requests/${tc.id}/approve`)).body.status).toBe("APPROVED");
    await handle.db.execute(sql`update fee_invoices set paid = 0, status = 'OVERDUE' where id = 'inv-hold-1'`);
    expect((await principal.post(`/document-requests/${tc.id}/issue`)).status).toBe(409);
    await handle.db.execute(sql`update fee_invoices set paid = amount - concession, status = 'PAID' where id = 'inv-hold-1'`);
    expect((await principal.post(`/document-requests/${tc.id}/issue`)).status).toBe(201);
  });
});

describe("SRS v2.1: library copies", () => {
  it("lends a copy once, enforces limits and condition, and derives availability", async () => {
    const office = await as("office@aasiom.in");
    const copies = (await office.get("/library/copies")).body as { qrCode: string; status: string }[];
    const free = copies.filter((c) => c.status === "AVAILABLE");
    const stu = (await office.get("/students?pageSize=5")).body.items.map((s: { id: string }) => s.id) as string[];
    expect((await office.post("/library/loans", { code: free[0].qrCode, studentId: stu[0] })).status).toBe(201);
    expect((await office.post("/library/loans", { code: free[0].qrCode, studentId: stu[1] })).status).toBe(409);
    await office.post("/library/loans", { code: free[1].qrCode, studentId: stu[0] }).expect(201);
    await office.post("/library/loans", { code: free[2].qrCode, studentId: stu[0] }).expect(201);
    expect((await office.post("/library/loans", { code: free[3].qrCode, studentId: stu[0] })).status).toBe(409);
    const ret = await office.post("/library/loans/return", { code: free[0].qrCode, condition: "DAMAGED" });
    expect(ret.body.daysLate).toBe(0);
    expect((await office.post("/library/loans", { code: free[0].qrCode, studentId: stu[2] })).status).toBe(409);
    expect((await office.post("/library/loans/return", { code: free[0].qrCode })).status).toBe(409);
  });
});

describe("SRS v2.1: settings and public admissions", () => {
  it("persists the school identity and master data, restricted by permission", async () => {
    const admin = await as("admin@aasiom.in"), teacher = await as("rakesh.joshi@aasiom.in");
    expect((await admin.get("/settings/school")).body.identityComplete).toBe(false);
    expect((await admin.post("/settings/masters/category", { value: "Test" })).status).toBe(201);
    // Every role may read the school's name and address (certificates, report cards); only settings:write may change it.
    expect((await teacher.get("/settings/school")).status).toBe(200);
    expect((await teacher.put("/settings/school", { address: "Somewhere else, Jaysingpur" })).status).toBe(403);
    expect((await admin.put("/settings/school", { udiseCode: "123", affiliationNo: "1", address: "x" })).status).toBe(400);
    const good = await admin.put("/settings/school", { udiseCode: "27250000001", affiliationNo: "1130123", address: "Main Road, Jaysingpur, Maharashtra 416101" });
    expect(good.body.identityComplete).toBe(true);
    expect((await admin.get("/settings/school")).body.identityComplete).toBe(true);
    expect(((await admin.get("/settings/masters/category")).body as { value: string }[]).some((m) => m.value === "Test")).toBe(true);
  });
  it("accepts a public RTE application with no Aadhaar and no age proof, and exposes status by reference", async () => {
    const http = request(app.getHttpServer());
    const r = await http.post("/api/v1/public/applications").send({ applicantName: "Asha Patil", gradeApplied: "Nursery", guardianName: "R Patil", phone: "+91 9000000001", route: "RTE" });
    expect(r.status).toBe(201);
    expect(r.body.ageProofStatus).toBe("EXCEPTION_PATH");
    expect(r.body.screeningScoreAllowed).toBe(false);
    expect((await request(app.getHttpServer()).post("/api/v1/public/applications").send({ applicantName: "A B", gradeApplied: "Nursery", guardianName: "C D", phone: "+91 9000000001", aadhaar: "1234" })).status).toBe(400);
    const s = await request(app.getHttpServer()).get(`/api/v1/public/applications/${r.body.referenceNo}`);
    expect(s.body).toEqual({ referenceNo: r.body.referenceNo, stage: "APPLICATION" });
    expect(r.body.referenceNo).toMatch(/^APP-\d{4}-\d{5}-[0-9A-F]{8}$/);
  });
});
