/**
 * HTTP implementation of the same contract as mock.ts, against the NestJS
 * backend under /api/v1.
 *
 *  ✔ = served by the backend in ../../../../backend (NestJS, /api/v1)
 *
 * Where the UI needs a "view model" (e.g. a student row with class name and
 * fee due), the backend can either return it directly or you can compose it
 * here from several calls. See INTEGRATION.md.
 */
import type { Api } from "./mock";
import { remembered, sessionEnded, writing } from "./remember";

const BASE = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "").replace(/\/$/, "") + "/api/v1";

/** URL of a binary resource (e.g. a photo) for <img src>; the session cookie goes along on same-site requests. */
export const mediaUrl = (path: string) => BASE + path;

export class ApiError extends Error {
  constructor(public status: number, message: string, public body?: unknown) { super(message); }
}

function request<T>(method: string, path: string, opts: { query?: object; body?: unknown } = {}): Promise<T> {
  const url = new URL(BASE + path, typeof window === "undefined" ? "http://localhost" : window.location.origin);
  for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== "" && v !== null) url.searchParams.set(k, String(v));
  const send = () => exchange<T>(method, path, url, opts.body);
  return method === "GET" ? remembered(url.href, send) : writing(send);
}

async function exchange<T>(method: string, path: string, url: URL, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: "include", // backend issues an httpOnly SameSite=Strict session cookie
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && path !== "/auth/session") sessionEnded();
  const data = res.status === 204 ? undefined : await res.json().catch(() => undefined);
  if (!res.ok) throw new ApiError(res.status, (data as { message?: string })?.message ?? res.statusText, data);
  return data as T;
}
const get = <T,>(p: string, query?: object) => request<T>("GET", p, { query });
const post = <T,>(p: string, body?: unknown) => request<T>("POST", p, { body });
const patch = <T,>(p: string, body?: unknown) => request<T>("PATCH", p, { body });
const del = <T,>(p: string) => request<T>("DELETE", p);

type R<F extends (...a: never[]) => unknown> = Awaited<ReturnType<F>>;

export const httpApi: Api = {
  auth: {
    signIn: (email, password, role, otp) => post("/auth/session", { email, password, ...(role ? { role } : {}), ...(otp ? { otp } : {}) }),            // ✔ credential sign-in
    demoUsers: async () => { throw new Error("Demo users are only available in mock mode"); },
    // 401 here means "signed out", so call fetch directly instead of request() (which redirects to /login).
    me: async () => {
      const res = await fetch(BASE + "/auth/me", { credentials: "include" });
      if (res.ok) return res.json();
      if (res.status === 401 || res.status === 403) return null;
      throw new ApiError(res.status, res.statusText); // the server is restarting: that is not "signed out"
    },
    signOut: () => del("/auth/session"),                                                                // ✔
  },
  academics: {
    structure: () => get<R<Api["academics"]["structure"]>>("/academics/structure"),                    // ✔
  },
  students: {
    list: (p) => get("/students", p),                                                                   // ✔
    get: (id) => get(`/students/${id}/profile`),                                                         // ✔ (+ fees/results/attendance ✚)
    create: (input) => post("/students", input),                                                         // ✔ then POST /students/:id/enrollments ✔
  },
  staff: {
    list: (p) => get("/staff", p),                                                                       // ✔
    get: (id) => get(`/staff/${id}`),                                                                    // ✔
    departments: () => get("/departments"),                                                              // ✔
    designations: () => get("/designations"),                                                            // ✔
    leaves: () => get("/staff/leaves"),                                                                  // ✔
  },
  attendance: {
    roster: (sectionId, date) => get(`/attendance/sections/${sectionId}`, { date }),                     // ✔
    save: (sectionId, date, marks) => post(`/attendance/sections/${sectionId}`, { date, marks }),        // ✔
    overview: () => get("/attendance/overview"),                                                         // ✔
  },
  fees: {
    summary: () => get("/fees/summary"),                                                                 // ✔
    invoices: (p) => get("/fees/invoices", p),                                                           // ✔
    payments: (p) => get("/fees/payments", p),                                                           // ✔
    components: () => get("/fees/components"),                                                           // ✔
    collect: (input) => post("/fees/payments", input),                                                   // ✔
    receipt: (paymentId) => get(`/fees/payments/${encodeURIComponent(paymentId)}/receipt`),             // ✔
  },
  exams: {
    list: () => get("/exams"),                                                                           // ✔
    sheet: (examId, sectionId, subjectId) => get(`/exams/${examId}/marks`, { sectionId, subjectId }),    // ✔
    saveMarks: (examId, subjectId, values) => patch(`/exams/${examId}/marks`, { subjectId, values }),     // ✔
    results: (examId, sectionId) => get(`/exams/${examId}/results`, { sectionId }),                      // ✔
  },
  timetable: {
    forSection: (sectionId) => get(`/timetable/sections/${sectionId}`),                                  // ✔
    forStaff: (staffId) => get(`/timetable/staff/${staffId}`),                                           // ✔
  },
  homework: {
    list: (p) => get("/homework", p),                                                                    // ✔
    create: (h) => post("/homework", h),                                                                 // ✔
    files: (id) => get(`/homework/${id}/files`),                                                         // ✔
    upload: (id, u) => post(`/homework/${id}/files`, u),                                                 // ✔
    download: async (fileId) => {                                                                        // ✔
      const res = await fetch(`${BASE}/homework/files/${fileId}`, { credentials: "include" });
      if (!res.ok) throw new ApiError(res.status, "Download failed");
      return res.blob();
    },
    removeFile: (fileId) => del(`/homework/files/${fileId}`),                                            // ✔
  },
  notices: { list: () => get("/notices"), create: (n) => post("/notices", n) },                          // ✔
  approvals: {
    list: () => get("/approvals"),                                                                       // ✔
    decide: (id, decision, note) => post(`/approvals/${id}/decision`, { decision, ...(note?.trim() ? { note: note.trim() } : {}) }),                           // ✔
  },
  admissions: {
    apply: (a) => post("/public/applications", a),
    list: () => get("/admissions"),                                                                      // ✔
    move: (id, stage) => patch(`/admissions/${id}`, { stage }),                                          // ✔
    create: (a) => post("/admissions", a),                                                               // ✔
  },
  calendar: { events: () => get("/calendar/events") },                                                   // ✔ NEW-ADM-02
  library: { books: () => get("/library/books"), issues: () => get("/library/issues") },                 // ✔
  transport: { routes: () => get("/transport/routes") },                                                 // ✔
  admin: {
    changePassword: (currentPassword, newPassword) => post("/auth/password", { currentPassword, newPassword }),
    twoStepSetup: () => post("/auth/two-step/setup", {}),
    twoStepEnable: (code) => post("/auth/two-step/enable", { code }),
    twoStepDisable: (password, code) => post("/auth/two-step/disable", { password, code }),
    bulkParents: (b) => post("/users/parents/bulk", b),
    createEvent: (ev) => post("/calendar/events", ev),
    createStaff: (input) => post("/staff", input),
    decideLeave: (id, decision) => post(`/staff/leaves/${id}/decision`, { decision }),
    issueBook: (i) => post("/library/loans", i),
    returnBook: (code) => post("/library/loans/return", { code }),
    setPeriod: (sectionId, day, period, subjectId, staffId) => request("PUT", `/timetable/sections/${sectionId}/${day}/${period}`, { body: { subjectId, staffId: staffId ?? null } }),
    createYear: (y) => post("/academics/years", y),
    createGrade: (g) => post("/academics/grades", g),
    createSection: (sct) => post("/academics/sections", sct),
    createSubject: (sub) => post("/subjects", sub),
    school: () => get("/settings/school"),
    saveSchool: (p) => request("PUT", "/settings/school", { body: p }),
    masters: (type) => get(`/settings/masters/${type}`),
    roles: () => get("/settings/roles"),
    addMaster: (type, value) => post(`/settings/masters/${type}`, { value }),
    removeMaster: (type, id) => del(`/settings/masters/${type}/${id}`),
    users: () => get("/users"),
    createUser: (u) => post("/users", u),
    updateUser: (id, p) => patch(`/users/${id}`, p),
    addFeeComponent: (c) => post("/fees/components", c),
    editFeeComponent: (id, c) => patch(`/fees/components/${id}`, c),
    billStudents: (b) => post("/fees/invoices/generate", b),
    createExam: (b) => post("/exams", b),
    setExamStatus: (id, status) => patch(`/exams/${id}`, { status }),
  },
  audit: { list: () => get("/audit-events") },                                                           // ✔ audit read
  dashboard: { summary: () => get("/dashboard/summary") },                                               // ✔
};
