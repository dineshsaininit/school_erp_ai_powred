/**
 * Client for the SRS v2.1 endpoints (HPC, document requests, library circulation, settings).
 * These exist only on the real backend, so they bypass the mock/http split in ./api.
 */
import { USE_MOCK } from "./api";
import { remembered, sessionEnded, writing } from "./api/remember";

const BASE = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "").replace(/\/$/, "") + "/api/v1";

export class SrsError extends Error { constructor(public status: number, message: string) { super(message); } }

async function call<T>(method: string, path: string, body?: unknown, query?: Record<string, string | undefined>): Promise<T> {
  if (USE_MOCK) throw new SrsError(0, "This module needs the live backend. Run with NEXT_PUBLIC_USE_MOCK=false.");
  const url = new URL(BASE + path, window.location.origin);
  for (const [k, v] of Object.entries(query ?? {})) if (v) url.searchParams.set(k, v);
  const send = () => exchange<T>(method, url, body);
  return method === "GET" ? remembered(url.href, send) : writing(send);
}
async function exchange<T>(method: string, url: URL, body?: unknown): Promise<T> {
  const res = await fetch(url, { method, credentials: "include", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  if (res.status === 401) sessionEnded();
  const data = await res.json().catch(() => undefined);
  if (!res.ok) throw new SrsError(res.status, (data as { message?: string })?.message ?? res.statusText);
  return data as T;
}

export type Level = "BEGINNER" | "PROGRESSING" | "PROFICIENT";
export interface Competency { id: string; stage: string; domain: string; code: string; text: string }
export interface Coverage {
  stage: string; term: string; learners: number; roster: { id: string; name: string }[];
  competencies: (Competency & { observed: number; withoutEvidence: { id: string; name: string }[] })[];
  learnersWithNoEvidence: { id: string; name: string }[];
}
export interface Card {
  id: string; studentId: string; term: string; stage: string; version: number; templateVersion: number;
  state: "DRAFT" | "SUBMITTED" | "MODERATED" | "PUBLISHED" | "CORRECTED"; teacherSummary: string; correctionReason?: string | null;
  snapshot: {
    learner: { name: string }; term: string; levels: Record<Level, { en: string; mr: string }>;
    competencies: { id: string; code: string; domain: string; text: string; level: Level | null; evidence: number }[];
    attendance: { workingDays: number; attended: number; percent: number };
    parentFeedback: "NOT_SUBMITTED" | { enjoys: string; support: string; share: string };
  };
}
export interface DocRequest {
  id: string; studentId: string; student?: string; typeCode: string; type: string; purpose: string; status: string;
  issueNumber: string | null; history: { at: string; by: string; action: string; note?: string }[]; createdAt: string;
}
export interface DocType { code: string; name: string; protected: boolean; feeHold: boolean }
export interface Section { id: string; label: string; strength: number }

export const srs = {
  sections: () => call<{ sections: Section[] }>("GET", "/academics/structure").then((r) => r.sections),
  competencies: (stage: string) => call<Competency[]>("GET", "/hpc/competencies", undefined, { stage }),
  coverage: (sectionId: string, term: string) => call<Coverage>("GET", "/hpc/coverage", undefined, { sectionId, term }),
  observe: (items: object[]) => call<{ saved: number }>("POST", "/hpc/observations/bulk", { items }),
  cards: (studentId?: string) => call<Card[]>("GET", "/hpc/cards", undefined, { studentId }),
  compile: (studentId: string, term: string, teacherSummary: string) => call<Card>("POST", "/hpc/cards", { studentId, term, teacherSummary }),
  cardAction: (id: string, action: "submit" | "moderate" | "publish") => call<Card>("POST", `/hpc/cards/${id}/${action}`),
  setSummary: (id: string, teacherSummary: string) => call("POST", `/hpc/cards/${id}/summary`, { teacherSummary }),
  correct: (id: string, reason: string) => call<Card>("POST", `/hpc/cards/${id}/correct`, { reason }),
  feedback: (b: { studentId: string; term: string; enjoys: string; support: string; share: string }) => call("POST", "/hpc/parent-feedback", b),
  docTypes: () => call<DocType[]>("GET", "/document-types"),
  docRequests: () => call<DocRequest[]>("GET", "/document-requests"),
  requestDoc: (b: { studentId: string; typeCode: string; purpose: string }) => call<DocRequest>("POST", "/document-requests", b),
  docAction: (id: string, action: "approve" | "issue" | "cancel") => call<DocRequest>("POST", `/document-requests/${id}/${action}`),
  docVerify: (id: string, decision: "VERIFIED" | "NEEDS_INFO" | "REJECTED", note?: string) => call<DocRequest>("POST", `/document-requests/${id}/verify`, { decision, note }),
  docRevoke: (id: string, reason: string) => call<DocRequest>("POST", `/document-requests/${id}/revoke`, { reason }),
};
