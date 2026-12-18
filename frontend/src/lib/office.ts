/** Client for the school-office endpoints added from the client's guidelines (Dec 2026). Backend only, like ./srs. */
import { USE_MOCK } from "./api";
import { remembered, sessionEnded, writing } from "./api/remember";
import type { FeeInvoice } from "./types";

const BASE = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "").replace(/\/$/, "") + "/api/v1";

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (USE_MOCK) throw new Error("This needs the live system; it is not part of the demo.");
  const send = () => exchange<T>(method, path, body);
  return method === "GET" ? remembered(BASE + path, send) : writing(send);
}
async function exchange<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(BASE + path, { method, credentials: "include", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  if (res.status === 401) sessionEnded();
  const data = await res.json().catch(() => undefined);
  if (!res.ok) throw Object.assign(new Error((data as { message?: string })?.message ?? res.statusText), { status: res.status });
  return data as T;
}
const e = encodeURIComponent;

export type PayMode = "CASH" | "UPI" | "CARD" | "CHEQUE" | "NET_BANKING";
export const PAY_MODES: [PayMode, string][] = [["CASH", "Cash"], ["UPI", "UPI"], ["NET_BANKING", "Bank transfer"], ["CHEQUE", "Cheque"], ["CARD", "Card"]];
export const payModeLabel = (m?: string | null) => PAY_MODES.find(([v]) => v === m)?.[1] ?? "—";

export interface ClassDues { gradeId: string; name: string; students: number; billed: number; concession: number; collected: number; pending: number; pastDues: number; overdue: number; studentsWithDues: number }
export interface FeeItem { installment: string; dueDate: string; amount: number }
export interface ReminderCount { overdueStudents: number; messages: number; sentRecently: number; withoutParentLogin: number; everyDays: number }
export interface StudentDoc { id: string; kind: string; label: string; originalSeen: boolean; fileName: string | null; size: number | null; addedBy: string; createdAt: string }
export interface StudentDocs {
  stage: string; photos: { who: string; name: string; guardianId: string | null; present: boolean }[];
  checklist: { kind: string; label: string; required: boolean; document: StudentDoc | null }[]; others: StudentDoc[];
}
export interface Upload { mimeType: string; dataBase64: string }
export interface StudentPatch {
  fullName?: string; dateOfBirth?: string | null; gender?: "M" | "F"; bloodGroup?: string | null; address?: string | null; city?: string | null; placeOfBirth?: string | null; motherName?: string | null;
  caste?: string | null; casteCategory?: string | null; previousSchool?: string | null; grNumber?: string | null; penNumber?: string | null; studentIdNumber?: string | null; nationality?: string | null; motherTongue?: string | null; status?: "ACTIVE" | "INACTIVE"; isStaffWard?: boolean;
}
export interface GuardianInput { fullName?: string; phone?: string | null; altPhone?: string | null; occupation?: string | null; qualification?: string | null; email?: string | null }
export interface Expense { id: string; date: string; category: string; description: string; quantity: number | null; amount: number; mode: PayMode; reference: string | null; paidTo: string | null; student: string | null; voidReason: string | null; addedBy: string }
export interface Salary { id: string; staffId: string; name: string; code: string; designation: string | null; month: string; gross: number; allowances: number; deductions: number; net: number; note: string | null; paidOn: string | null; mode: PayMode | null; reference: string | null; paidBy: string | null }

export const office = {
  classDues: () => call<{ byGrade: ClassDues[] }>("GET", "/fees/summary").then((r) => r.byGrade),
  addFee: (b: { studentId: string; items: FeeItem[]; staffConcession?: boolean; note?: string }) => call<FeeInvoice[]>("POST", "/fees/invoices", b),
  editFee: (id: string, b: Partial<FeeItem> & { concession?: number; note?: string | null }) => call<FeeInvoice>("PATCH", `/fees/invoices/${e(id)}`, b),
  removeFee: (id: string) => call("DELETE", `/fees/invoices/${e(id)}`),
  removeFeeItem: (id: string) => call("DELETE", `/fees/components/${e(id)}`),
  staffWard: (studentId: string, isStaffWard: boolean) => call<{ updated: number; skipped: number; percent: number }>("POST", `/fees/students/${e(studentId)}/staff-ward`, { isStaffWard }),
  remind: (dryRun: boolean) => call<ReminderCount>("POST", "/fees/overdue-messages", { dryRun }),

  patchStudent: (id: string, b: StudentPatch) => call("PATCH", `/students/${e(id)}`, b),
  addGuardian: (id: string, b: { fullName: string; phone?: string; relationship: string }) => call<{ guardianId?: string; id?: string }>("POST", `/students/${e(id)}/guardians`, b),
  patchGuardian: (gid: string, b: GuardianInput) => call("PATCH", `/guardians/${e(gid)}`, b),
  documents: (id: string) => call<StudentDocs>("GET", `/students/${e(id)}/documents`),
  addDocument: (id: string, b: { kind: string; label?: string; originalSeen: boolean; file?: Upload & { fileName: string } }) => call("POST", `/students/${e(id)}/documents`, b),
  removeDocument: (id: string, docId: string) => call("DELETE", `/students/${e(id)}/documents/${e(docId)}`),
  documentUrl: (id: string, docId: string) => `${BASE}/students/${e(id)}/documents/${e(docId)}/file`,
  savePhoto: (id: string, guardianId: string | null, b: Upload) => call("PUT", `/students/${e(id)}${guardianId ? `/guardians/${e(guardianId)}` : ""}/photo`, b),
  aadhaar: (id: string) => call<{ student: string | null; guardians: Record<string, string | null> }>("GET", `/students/${e(id)}/aadhaar`),
  saveAadhaar: (id: string, guardianId: string | null, aadhaar: string) => call("PUT", `/students/${e(id)}${guardianId ? `/guardians/${e(guardianId)}` : ""}/aadhaar`, { aadhaar }),

  expenses: (from: string, to: string) => call<{ items: Expense[]; total: number; byCategory: { category: string; amount: number }[] }>("GET", `/expenses?from=${from}&to=${to}`),
  addExpense: (b: { date: string; category: string; description?: string; quantity?: number; amount: number; mode: PayMode; reference?: string; paidTo?: string; studentId?: string }) => call("POST", "/expenses", b),
  cancelExpense: (id: string, reason: string) => call("POST", `/expenses/${e(id)}/cancel`, { reason }),
  salaries: (q: { month: string } | { staffId: string }) => call<Salary[]>("GET", `/salaries?${new URLSearchParams(q as Record<string, string>)}`),
  prepareSalaries: (month: string) => call<{ added: number; withoutSalary: number }>("POST", "/salaries/prepare", { month }),
  editSalary: (id: string, b: { gross?: number; allowances?: number; deductions?: number; note?: string | null }) => call("PATCH", `/salaries/${e(id)}`, b),
  paySalary: (id: string, b: { paidOn: string; mode: PayMode; reference?: string }) => call("POST", `/salaries/${e(id)}/pay`, b),
  patchStaff: (id: string, b: object) => call("PATCH", `/staff/${e(id)}`, b),
};

const toBase64 = (b: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] ?? ""); r.onerror = () => no(new Error("The file could not be read")); r.readAsDataURL(b); });

/** Shrinks a phone photo so it uploads quickly and stays within the server's limit. */
export async function imageUpload(file: File, maxSide: number): Promise<Upload> {
  const bmp = await createImageBitmap(file).catch(() => { throw new Error("This picture cannot be opened. Please use JPG or PNG."); });
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height)), c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const g = c.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.85));
  if (!blob) throw new Error("This picture could not be prepared");
  return { mimeType: "image/jpeg", dataBase64: await toBase64(blob) };
}
/** A scan: pictures are shrunk, PDFs go as they are (at most 5 MB). */
export async function documentUpload(file: File): Promise<Upload & { fileName: string }> {
  if (file.type === "application/pdf") {
    if (file.size > 5_000_000) throw new Error("This PDF is bigger than 5 MB. Please scan it at a lower quality.");
    return { fileName: file.name, mimeType: file.type, dataBase64: await toBase64(file) };
  }
  return { fileName: file.name.replace(/\.\w+$/, "") + ".jpg", ...(await imageUpload(file, 2000)) };
}

/** Opens WhatsApp with the message typed in; the office presses Send. */
export function whatsappLink(phone: string | undefined, text: string) {
  const d = (phone ?? "").replace(/\D/g, "").slice(-10);
  return /^[6-9]\d{9}$/.test(d) ? `https://wa.me/91${d}?text=${e(text)}` : undefined;
}
