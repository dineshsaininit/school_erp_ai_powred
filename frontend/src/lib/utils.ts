import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
export const money = (n: number) => inr.format(n);
export const compactMoney = (n: number) =>
  n >= 1e7 ? `₹${+(n / 1e7).toFixed(2)}Cr` : n >= 1e5 ? `₹${+(n / 1e5).toFixed(1)}L` : n >= 1e3 ? `₹${+(n / 1e3).toFixed(1)}k` : `₹${n}`;
export const num = (n: number) => n.toLocaleString("en-IN");

export const fmtDate = (s?: string, opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }) =>
  s ? new Date(s.length === 10 ? s + "T00:00:00" : s).toLocaleDateString("en-IN", opts) : "—";
export const fmtTime = (s: string) => new Date(s).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
/** The demo dataset is anchored on 7 Nov 2026; with the real backend "today" is the school's date (Asia/Kolkata). */
const DEMO_TODAY = "2026-11-07";
const demoMode = () => process.env.NEXT_PUBLIC_USE_MOCK === "true" || (!process.env.NEXT_PUBLIC_API_BASE_URL && process.env.NEXT_PUBLIC_USE_MOCK !== "false");
const ist = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", ...o });
export const todayIso = () => (demoMode() ? DEMO_TODAY : ist({ year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()));
export const addDaysIso = (s: string, n: number) => { const d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** 0 = Monday … 6 = Sunday, for today in the school's timezone. */
export const todayWeekday = () => (new Date(todayIso() + "T00:00:00Z").getUTCDay() + 6) % 7;
export const greeting = () => {
  const h = demoMode() ? 9 : Number(ist({ hour: "numeric", hourCycle: "h23" }).format(new Date()));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};
export const longToday = () => fmtDate(todayIso(), { weekday: "long", day: "numeric", month: "long", year: "numeric" });
export const ageFrom = (dob: string, today = todayIso()) => {
  if (!dob) return undefined;
  const a = new Date(dob), t = new Date(today);
  return t.getFullYear() - a.getFullYear() - (t < new Date(t.getFullYear(), a.getMonth(), a.getDate()) ? 1 : 0);
};
export const initials = (name: string) =>
  name.replace(/^(Dr|Mr|Mrs|Ms)\.?\s+/i, "").split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();

export const relativeDays = (date: string, today = todayIso()) => {
  const d = Math.round((new Date(date).getTime() - new Date(today).getTime()) / 86400000);
  if (d === 0) return "Today";
  if (d === 1) return "Tomorrow";
  if (d === -1) return "Yesterday";
  return d > 0 ? `in ${d} days` : `${-d} days ago`;
};

export function downloadCsv(filename: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const keys = Object.keys(rows[0]);
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = [keys.join(","), ...rows.map((r) => keys.map((k) => esc(r[k])).join(","))].join("\n");
  const url = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  a.click();
  URL.revokeObjectURL(url);
}
