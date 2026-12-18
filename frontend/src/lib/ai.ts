/**
 * Client for the AI assistant endpoints (/api/v1/ai/*). Like the other SRS modules these exist only on the real
 * backend, so they bypass the mock/http split in ./api. Every AI feature returns a DRAFT: nothing here
 * publishes anything; approval goes through ai.approve().
 */
import { USE_MOCK } from "./api";
import { remembered, sessionEnded, writing } from "./api/remember";

const BASE = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "").replace(/\/$/, "") + "/api/v1";

export class AiError extends Error { constructor(public status: number, message: string, public body?: { details?: { flags?: string[] } }) { super(message); } }

async function call<T>(method: string, path: string, body?: unknown, query?: Record<string, string | undefined>): Promise<T> {
  if (USE_MOCK) throw new AiError(0, "The AI assistant needs the live backend. Run with NEXT_PUBLIC_USE_MOCK=false.");
  const url = new URL(BASE + path, window.location.origin);
  for (const [k, v] of Object.entries(query ?? {})) if (v) url.searchParams.set(k, v);
  const send = () => exchange<T>(method, url, body);
  return method === "GET" ? remembered(url.href, send) : writing(send);
}
async function exchange<T>(method: string, url: URL, body?: unknown): Promise<T> {
  const res = await fetch(url, { method, credentials: "include", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  if (res.status === 401) sessionEnded();
  const data = await res.json().catch(() => undefined);
  if (!res.ok) throw new AiError(res.status, (data as { message?: string })?.message ?? res.statusText, data);
  return data as T;
}

export type Feature = "NARRATIVE" | "NOTICE" | "FEE_REMINDER" | "LESSON" | "TIMETABLE" | "ADMISSION_DOC";
export interface Draft {
  id: string; feature: Feature; title: string; language: string; source: "AI" | "TEMPLATE"; originalText: string; finalText: string | null;
  payload: Record<string, unknown>; dataUsed: string[]; flags: string[]; status: "DRAFT" | "APPROVED" | "REJECTED"; model: string | null;
  requestedByName: string; decidedByName: string | null; decidedAt: string | null; createdAt: string;
}
export interface Status {
  enabled: boolean; provider: string; model: string | null; usageThisMonth: number; monthlyLimit: number;
  features: { key: string; name: string; group: string; approver: string }[]; rules: string[];
}
export interface InboxItem { id: string; kind: "COVERAGE_NUDGE" | "ATTENDANCE_ALERT"; title: string; body: string; link: string | null; day: string; readAt: string | null }
export interface Coverage { term: string; sections: { sectionId: string; label: string; learners: number; learnersWithNoEvidence: { id: string; name: string }[]; gaps: { code: string; domain: string; missing: number }[]; message: string }[] }
export interface Suggestion { id: string; code: string; domain: string; text: string; score: number; by: "keywords" | "ai" }
export interface FeeFamily { studentId: string; name: string; section: string; outstanding: number; openInvoices: number; nextDue?: string; score: number; level: "HIGH" | "MEDIUM" | "LOW"; reasons: string[] }
export interface ReportResult { question: string; understoodAs: string; by: "rules" | "ai"; title: string; columns: string[]; rows: (string | number)[][]; chart?: { labelIndex: number; valueIndex: number; unit: string }; answer: string }
export interface DocCheck { field: string; status: "MATCH" | "DIFFERENT" | "NEW"; found: string; onFile: string }
export interface BookRec { id: string; title: string; author: string; category: string; score: number; reasons: string[] }
export interface TimetablePreview { sectionId: string; day: number; period: number; subject: string; code: string; teacher: string }

export interface Option { id: string; label: string }
export const ai = {
  /** Pick-lists for the forms: sections, subjects, a section's learners, applications. */
  lookups: () => call<{ sections: { id: string; label: string }[]; subjects: { id: string; name: string }[] }>("GET", "/academics/structure"),
  learners: (sectionId: string) => call<{ items: { id: string; fullName: string }[] }>("GET", "/students", undefined, { sectionId, pageSize: "200" }).then((r) => r.items),
  applications: () => call<{ id: string; applicantName: string; gradeApplied: string; stage: string }[]>("GET", "/admissions"),
  status: () => call<Status>("GET", "/ai/status"),
  drafts: (status?: string) => call<Draft[]>("GET", "/ai/drafts", undefined, { status }),
  approve: (id: string, b: { text?: string; textMr?: string; title?: string; acknowledgeFlags?: boolean; dueDate?: string; fields?: { dateOfBirth?: string; ageProof?: string } }) =>
    call<Draft & { effect: string }>("POST", `/ai/drafts/${id}/approve`, b),
  reject: (id: string, reason?: string) => call("POST", `/ai/drafts/${id}/reject`, { reason }),
  inbox: () => call<InboxItem[]>("GET", "/ai/inbox"),
  markRead: (id: string) => call("POST", `/ai/inbox/${id}/read`),
  usage: () => call<{ id: string; feature: string; role: string | null; provider: string; ok: boolean; dataUsed: string[]; note: string | null; createdAt: string }[]>("GET", "/ai/usage"),

  notice: (b: { instruction: string; category: string; audience: string }) => call<{ draft: Draft; note?: string }>("POST", "/ai/notices/draft", b),
  narrative: (b: { studentId: string; term: string }) => call<{ draft: Draft; note?: string; evidence: { competencies: number; notes: number } }>("POST", "/ai/hpc/narrative", b),
  suggest: (b: { studentId: string; note: string }) => call<{ suggestions: Suggestion[]; note: string }>("POST", "/ai/hpc/suggest-competency", b),
  coverage: (term?: string, sectionId?: string) => call<Coverage>("GET", "/ai/coverage", undefined, { term, sectionId }),
  runCoverage: (term?: string) => call<{ sent: number; skipped: number; term: string }>("POST", "/ai/coverage/run", { term }),
  attendance: (sectionId: string) => call<{ section: string; window: string; students: { studentId: string; name: string; findings: { kind: string; severity: string; detail: string }[] }[] }>("GET", "/ai/attendance/insights", undefined, { sectionId }),
  runAttendance: () => call<{ sent: number; skipped: number }>("POST", "/ai/attendance/alerts/run"),
  lesson: (b: { sectionId: string; subjectId: string; chapter: string; kind: string; minutes?: number; notes?: string; language?: string }) => call<{ draft: Draft; note?: string }>("POST", "/ai/lessons/draft", b),

  feeRisk: () => call<{ method: string; families: FeeFamily[] }>("GET", "/ai/fees/risk"),
  reminders: (b: { studentIds: string[]; tone: "gentle" | "firm" }) => call<{ drafts: (Draft & { studentName: string })[]; skipped: { studentId: string; reason: string }[]; note?: string }>("POST", "/ai/fees/reminders", b),
  checklist: (admissionId: string) => call<{ missing: string[] }>("GET", `/ai/admissions/${admissionId}/checklist`),
  readDocument: (admissionId: string, b: { fileName: string; mimeType: string; dataBase64: string }) =>
    call<{ available: boolean; note: string; missing: string[]; draft?: Draft; checks?: DocCheck[]; extracted?: { documentType: string; childName: string; dateOfBirth: string; guardianName: string; legible: boolean } }>("POST", `/ai/admissions/${admissionId}/read-document`, b),
  timetable: (b: { sectionIds: string[]; periods: number; days: number }) => call<{ draft: Draft; placed: number; demand: number; unplaced: string[]; preview: TimetablePreview[] }>("POST", "/ai/timetable/suggest", b),

  ask: (question: string) => call<ReportResult>("POST", "/ai/reports/ask", { question }),
  recommend: (studentId: string) => call<{ borrowedCount: number; recommendations: BookRec[]; note: string }>("GET", "/ai/library/recommend", undefined, { studentId }),
  parentAsk: (b: { question: string; studentId?: string; language: "auto" | "en" | "mr" }) => call<{ answer: string; intent: string | null; language: "en" | "mr"; child?: { id: string; name: string } }>("POST", "/ai/parent/ask", b),
  familyMessages: () => call<{ id: string; studentId: string; kind: string; title: string; body: string; createdAt: string }[]>("GET", "/ai/family/messages"),
  enquiryChat: async (message: string, history: { role: "user" | "assistant"; text: string }[]) => {
    const res = await fetch(`${BASE}/ai/admissions/enquiry-chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message, history: history.slice(-6) }) });
    const data = await res.json().catch(() => undefined);
    if (!res.ok) throw new AiError(res.status, (data as { message?: string })?.message ?? "Please try again later");
    return data as { answer: string };
  },
};

/** Reads a File as base64 (without the data: prefix). */
export const fileToBase64 = (f: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
  r.onerror = () => reject(new Error("Could not read the file"));
  r.readAsDataURL(f);
});
