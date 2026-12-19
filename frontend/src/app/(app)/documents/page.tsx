"use client";
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Award, ClipboardCheck, FileBadge, IdCard, LogOut, Printer, ScrollText, Search, Wallet } from "lucide-react";
import { api, photoUrl, type StudentRow } from "@/lib/api";
import type { SchoolProfile } from "@/lib/types";
import { useAuth } from "@/lib/auth";
import { useApi, useDebounced, useAcademicYear } from "@/lib/hooks";
import { cn, dateInWords, fmtDate, marathiDigits, money, todayIso } from "@/lib/utils";
import { Avatar, Badge, Button, Card, Input, PageHeader, Skeleton } from "@/components/ui";
import { LogoMark } from "@/components/layout/Logo";
import { SCHOOL } from "@/lib/school";
import { RECORD, RECORD_ORDER, type RecordKey } from "@/lib/studentRecord";
import { AadhaarButton, groupAadhaar, useAadhaar } from "@/components/office/student";

const DOCS = [
  { id: "id", label: "Student ID card", icon: IdCard, desc: "Photo ID with emergency contact" },
  { id: "bonafide", label: "Bonafide certificate", icon: ScrollText, desc: "Proof of current enrollment" },
  { id: "attendance", label: "Attendance certificate (उपस्थिती दाखला)", icon: ClipboardCheck, desc: "Previous year's attendance, in Marathi" },
  { id: "lc", label: "Leaving certificate", icon: LogOut, desc: "Transfer / leaving certificate" },
  { id: "form15a", label: "Form 15A + caste scrutiny letter", icon: FileBadge, desc: "Std 11th / 12th Science, two pages" },
  { id: "character", label: "Character certificate", icon: Award, desc: "Conduct & behaviour" },
  { id: "demand", label: "Fee demand letter", icon: Wallet, desc: "Outstanding dues notice" },
] as const;
type DocId = (typeof DOCS)[number]["id"];
type CertKind = Exclude<DocId, "id">;

/** Comes from the student's record; what is typed here changes only this print. */
type Extra = Record<string, string>;
const FIELDS: Partial<Record<CertKind, { key: string; label: string; placeholder?: string }[]>> = {
  bonafide: [{ key: "caste", label: "Caste" }],
  attendance: [{ key: "prevClass", label: "Class last year (2025-26)" }, { key: "pct", label: "Attendance more than", placeholder: "75%" }],
  form15a: [{ key: "std", label: "Standard", placeholder: "12th" }, { key: "faculty", label: "Faculty", placeholder: "Science" }, { key: "gr", label: "General register no." }, { key: "caste", label: "Caste as per general register" }],
  lc: [
    ...(["gr", "saral", "aadhaar", "pen", "nationality", "tongue", "caste"] as const).map((key) => ({ key, label: RECORD[key].label })),
    { key: "progress", label: "Progress", placeholder: "Good" }, { key: "conduct", label: "Conduct", placeholder: "Good" },
    { key: "leaving", label: "Date of leaving school", placeholder: "DD/MM/YYYY" }, { key: "reason", label: "Reason of leaving school", placeholder: "Parents wish" }, { key: "promoted", label: "Promoted to" },
  ],
};

export default function DocumentsPage() { return <Suspense><Documents /></Suspense>; }

function Documents() {
  const params = useSearchParams();
  const [doc, setDoc] = useState<DocId>((params.get("doc") as DocId) || "bonafide");
  const [q, setQ] = useState("");
  const [sid, setSid] = useState(params.get("student") ?? "");
  const [purpose, setPurpose] = useState("Scholarship application");
  const [extra, setExtra] = useState<Extra>({});
  const dq = useDebounced(q);
  const results = useApi(() => api.students.list({ q: dq, pageSize: 8 }), [dq]);
  useEffect(() => { if (!sid && results.data?.items[0]) setSid(results.data.items[0].id); }, [results.data, sid]);
  useEffect(() => setExtra({}), [sid]); // never carry one child's typed details over to another
  const s = useApi(() => (sid ? api.students.get(sid) : Promise.resolve(null)), [sid]);
  const school = useApi(() => api.admin.school());
  const fields = doc === "id" ? undefined : FIELDS[doc];
  const uid = useAadhaar(sid);
  const { user } = useAuth();
  const office = user?.role === "SCHOOL_ADMIN" || user?.role === "STAFF";
  const prof = s.data && s.data.id === sid ? s.data : null; // never print the previous child while the next one loads
  const dues = prof ? prof.invoices.reduce((a, i) => a + Math.max(0, i.amount - i.concession - i.paid), 0) : 0;
  const block = !prof ? "" : doc === "lc" && dues > 0 ? `Fees of ${money(dues)} are pending. The leaving certificate can be printed only after all fees are paid.`
    : doc === "bonafide" && !prof.hasPhoto ? "The bonafide certificate needs the student's photo. Add it on the student's page, under Documents." : "";

  return (
    <>
      <PageHeader title="Document Printing" subtitle="Generate certificates and ID cards from live student records"
        actions={<><Button disabled={!prof || !!block} onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button></>} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[300px_minmax(0,1fr)]">
        <div className="no-print space-y-4">
          <Card className="p-2">
            {DOCS.map((d) => (
              <button key={d.id} onClick={() => setDoc(d.id)} className={cn("flex w-full items-center gap-3 rounded-xl p-3 text-left transition", doc === d.id ? "bg-primary-soft" : "hover:bg-surface-2")}>
                <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-lg", doc === d.id ? "bg-primary text-primary-fg" : "bg-surface-2 text-muted")}><d.icon className="h-4 w-4" /></span>
                <div className="min-w-0"><p className={cn("text-sm font-semibold", doc === d.id && "text-primary")}>{d.label}</p><p className="truncate text-[11px] text-subtle">{d.desc}</p></div>
              </button>
            ))}
          </Card>
          <Card className="p-4">
            <Input icon={<Search className="h-4 w-4" />} placeholder="Find student…" value={q} onChange={(e) => setQ(e.target.value)} />
            <ul className="mt-3 space-y-1">
              {results.data?.items.map((r: StudentRow) => (
                <li key={r.id}><button onClick={() => setSid(r.id)} className={cn("flex w-full items-center gap-2.5 rounded-xl p-2 text-left", sid === r.id ? "bg-primary-soft" : "hover:bg-surface-2")}><Avatar name={r.fullName} size={30} /><div className="min-w-0"><p className="truncate text-sm font-medium">{r.fullName}</p><p className="text-[11px] text-subtle">{r.className}</p></div></button></li>
              ))}
            </ul>
            {doc === "character" && <div className="mt-3"><p className="label">Purpose</p><Input value={purpose} onChange={(e) => setPurpose(e.target.value)} /></div>}
          </Card>
          {fields && (
            <Card className="p-4">
              <p className="text-sm font-semibold">Details to print</p>
              <p className="mb-3 text-[11px] text-subtle">Filled in from the student's record. What you type here changes only this print; to change the record, use Edit on the student's page.</p>
              {doc === "lc" && office && prof?.hasFullAadhaar && <div className="mb-3"><AadhaarButton a={uid} /></div>}
              <div className="space-y-2.5">
                {fields.map((f) => <div key={f.key}><p className="label">{f.label}</p><Input value={extra[f.key] ?? ""} placeholder={f.placeholder ?? (f.key === "aadhaar" && uid.full?.student ? groupAadhaar(uid.full.student) : defaultFor(doc as CertKind, f.key, prof))} onChange={(e) => setExtra({ ...extra, [f.key]: e.target.value })} /></div>)}
              </div>
            </Card>
          )}
        </div>

        <div className="rounded-2xl border bg-[repeating-linear-gradient(45deg,rgb(var(--surface-2)),rgb(var(--surface-2))_10px,rgb(var(--bg))_10px,rgb(var(--bg))_20px)] p-4 sm:p-8">
          {block && <div className="no-print mx-auto mb-4 max-w-3xl rounded-xl border border-danger/40 bg-danger-soft px-4 py-3 text-sm font-medium text-danger">{block} {prof && <Link className="underline" href={`/students/${prof.id}`}>Open student</Link>}</div>}
          <div className={cn(block && "no-print pointer-events-none select-none opacity-40")}>
            {!prof ? <Skeleton className="mx-auto h-[600px] max-w-3xl" /> : doc === "id" ? <IdCardDoc s={prof} sch={school.data} /> : <Certificate kind={doc} s={prof} purpose={purpose} sch={school.data} extra={uid.full?.student ? { aadhaar: groupAadhaar(uid.full.student), ...Object.fromEntries(Object.entries(extra).filter(([, x]) => x.trim())) } : extra} />}
          </div>
        </div>
      </div>
    </>
  );
}

type Profile = NonNullable<Awaited<ReturnType<typeof api.students.get>>>;

function IdCardDoc({ s, sch }: { s: Profile; sch?: SchoolProfile }) {
  const ay = useAcademicYear();
  return (
    <div className="print-area mx-auto flex flex-wrap justify-center gap-6">
      {/* front */}
      <div className="w-full max-w-[300px] shrink-0 overflow-hidden rounded-2xl bg-white text-slate-900 shadow-2xl">
        <div className="relative bg-gradient-to-br from-[#13294b] to-[#3b5bdb] px-5 pb-14 pt-4 text-white">
          <div className="flex items-center gap-2"><LogoMark className="h-8 w-8" /><div><p className="text-[13px] font-extrabold leading-tight">{sch?.name ?? "School"}</p><p className="text-[9px] text-white/70">{ay && `AY ${ay}`}</p></div></div>
        </div>
        <div className="relative z-10 -mt-11 flex flex-col items-center px-5 pb-5">
          <Avatar name={s.fullName} src={photoUrl.student(s.id, s.hasPhoto)} size={88} className="ring-4 ring-white" />
          <p className="mt-2 text-center text-lg font-bold leading-tight">{s.fullName}</p>
          <span className="rounded-full bg-indigo-50 px-3 py-0.5 text-xs font-semibold text-indigo-700">{s.className}</span>
          <div className="mt-4 grid w-full grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
            {[["Adm. no.", s.admissionNumber], ["Roll no.", s.enrollment?.rollNumber], ["DOB", fmtDate(s.dateOfBirth)], ["Blood", s.bloodGroup]].map(([k, v]) => <div key={String(k)}><p className="text-slate-400">{k}</p><p className="font-semibold">{v}</p></div>)}
          </div>
        </div>
        <div className="h-2 bg-gradient-to-r from-sky-400 via-emerald-400 to-amber-400" />
      </div>
      {/* back */}
      <div className="flex w-full max-w-[300px] shrink-0 flex-col rounded-2xl bg-white p-5 text-slate-900 shadow-2xl">
        <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Emergency contact</p>
        <p className="mt-1 font-semibold">{s.primaryGuardian?.name} ({s.primaryGuardian?.relationship.toLowerCase()})</p>
        <p className="text-sm">{s.primaryGuardian?.phone}</p>
        <p className="mt-4 text-xs font-bold uppercase tracking-wider text-slate-400">Address</p>
        <p className="text-sm">{s.address}, {s.city}</p>
        <div className="mt-auto flex items-end justify-between pt-6">
          <div className="grid h-16 w-16 grid-cols-6 gap-px bg-white p-1 ring-1 ring-slate-200">{Array.from({ length: 36 }).map((_, i) => <span key={i} className={([...s.id].reduce((a, c) => a + c.charCodeAt(0), 0) * (i + 3)) % 3 ? "bg-slate-900" : "bg-white"} />)}</div>
          <div className="text-center text-[10px] text-slate-500"><div className="mb-1 h-8 w-24 border-b border-slate-300" />Principal</div>
        </div>
        <p className="mt-3 text-center text-[9px] text-slate-400">If found, please return to {sch?.name ?? "the school"}{sch?.address ? `, ${sch.address}` : ""}</p>
      </div>
    </div>
  );
}

/* ---------- school certificates (laid out like the school's own printed formats) ---------- */

const gradeNo = (className: string) => Number(/Class\s*(\d+)/i.exec(className)?.[1] ?? NaN);
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
const roman = (n: number) => ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"][n] ?? String(n);
const classOnly = (className: string) => className.replace(/\s*-\s*[A-Z0-9]+$/i, "");
const mrClass = (className: string) => { const n = gradeNo(className); return Number.isNaN(n) ? classOnly(className) : `इ. ${marathiDigits(n)} वी`; };
const prevClassOf = (className: string) => {
  const c = classOnly(className), n = gradeNo(c);
  if (!Number.isNaN(n)) return n > 1 ? `Class ${n - 1}` : "Sr. KG";
  return { "Sr. KG": "Jr. KG", "Jr. KG": "Nursery", Nursery: "Play Group" }[c] ?? "";
};
const dmy = (iso?: string) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split("-").reverse().join("/") : "");

/** What a typed-in field falls back to when left empty (shown as the placeholder too). */
function defaultFor(kind: CertKind, key: string, s?: Profile | null): string {
  if (!s) return "";
  const n = gradeNo(s.className);
  switch (key) {
    case "gr": return s.grNumber ?? s.admissionNumber;
    case "pen": return s.penNumber ?? "";
    case "saral": return s.studentIdNumber ?? "";
    case "caste": return kind === "lc" ? [s.caste, s.casteCategory].filter(Boolean).join(", ") : s.caste ?? "";
    case "prevClass": return kind === "attendance" ? mrClass(prevClassOf(s.className)) : "";
    case "pct": return "75%";
    case "std": return Number.isNaN(n) ? "12th" : ordinal(n);
    case "faculty": return "Science";
    case "nationality": return s.nationality ?? "Indian";
    case "tongue": return s.motherTongue ?? "Marathi";
    case "progress": case "conduct": return "Good";
    case "reason": return "Parents wish";
    case "promoted": return Number.isNaN(n) ? "" : `STD- ${roman(n + 1)}`;
    case "aadhaar": return s.aadhaarLast4 ? `XXXX XXXX ${s.aadhaarLast4}` : "";
    default: return "";
  }
}

/** Letterhead used on every certificate, as on the school's printed Leaving Certificate. */
function Letterhead({ sch, year }: { sch?: SchoolProfile; year?: string }) {
  const L = SCHOOL.letterhead;
  const udise = /^\d{11}$/.test(sch?.udiseCode ?? "") ? sch!.udiseCode : L.udise;
  return (
    <div className="flex items-center gap-4 border-b-2 border-slate-800 pb-3">
      <LogoMark className="h-20 w-20 shrink-0" />
      <div className="flex-1 text-center">
        <p className="text-[11px] font-semibold uppercase tracking-wide">{L.society}</p>
        <p className="font-display text-2xl font-extrabold uppercase leading-tight text-[#13294b]">{sch?.name ?? SCHOOL.name}</p>
        <p className="text-[11px] leading-snug">{L.address} &nbsp;UDISE NO – {udise}</p>
        <p className="text-[11px]">Mail – {L.email} &nbsp;•&nbsp; Mob. {L.mobile}</p>
        {year && <p className="mt-0.5 text-xs font-semibold">Academic Year : {year}</p>}
      </div>
    </div>
  );
}

function Signatures({ clerk, date }: { clerk?: boolean; date?: string }) {
  return (
    <div className="mt-14 flex items-end justify-between text-sm print:mt-8">
      <div>{date && <p>Date: {date}</p>}{clerk && <div className="mt-6 text-center"><div className="mb-1 h-8 w-28 border-b border-slate-400" /><p className="font-semibold">CLERK</p></div>}</div>
      <div className="grid h-20 w-20 place-items-center rounded-full border-2 border-dashed border-slate-300 text-center text-[9px] font-bold uppercase text-slate-300">School<br />seal</div>
      <div className="text-center"><div className="mb-1 h-10 w-44 border-b border-slate-400" />{SCHOOL.letterhead.signatory.map((l, i) => <p key={l} className={i === 0 ? "font-semibold" : "text-xs"}>{l}</p>)}</div>
    </div>
  );
}

const Page = ({ children, last = true }: { children: React.ReactNode; last?: boolean }) => (
  <div className={cn("print-page relative mx-auto max-w-3xl bg-white p-10 text-slate-900 shadow-2xl sm:p-12 print:max-w-none print:p-7", !last && "mb-8 [break-after:page] print:mb-0")}>
    <div className="pointer-events-none absolute inset-3 border border-slate-400 print:inset-0" />
    <div className="relative">{children}</div>
  </div>
);

function Certificate({ kind, s, purpose, sch, extra }: { kind: CertKind; s: Profile; purpose: string; sch?: SchoolProfile; extra: Extra }) {
  const ay = useAcademicYear();
  const v = (key: string) => (extra[key]?.trim() || defaultFor(kind, key, s));
  const blank = (x: string, w = "w-40") => (x ? <b className="border-b border-dotted border-slate-500 px-1">{x}</b> : <span className={cn("inline-block border-b border-dotted border-slate-500 align-bottom", w)} />);
  const girl = s.gender === "F";
  const today = dmy(todayIso());
  const due = s.invoices.reduce((a, i) => a + Math.max(0, i.amount - i.concession - i.paid), 0);
  const year = ay || "";

  if (kind === "form15a") {
    const mrYear = marathiDigits(year.replace(/^(\d{4})-(\d{2})$/, (_, a, b) => `${a} -${a.slice(0, 2)}${b}`));
    const enYear = year.replace(/^(\d{4})-(\d{2})$/, (_, a, b) => `${a} -${a.slice(0, 2)}${b}`);
    return (
      <div className="print-area">
        <Page last={false}>
          <Letterhead sch={sch} />
          <p className="mt-10 text-center text-xl font-bold">Form 15A</p>
          <p className="mt-6 text-[15px] leading-loose">
            This is to certify that {girl ? "Kum" : "Shri"} {blank(s.fullName)} is student of this school / College in Year {enYear} and {girl ? "she" : "he"} is studying in std {blank(v("std"), "w-16")} {v("faculty").toLowerCase()} faculty.
            {" "}{girl ? "Her" : "His"} name and other information is as per mentioned at number {blank(v("gr"), "w-16")} in general register. And the Caste stated as per our general register is {blank(v("caste"))}.
          </p>
          <p className="mt-12 text-sm">Place :- {SCHOOL.letterhead.place}</p>
          <p className="mt-2 text-sm">Date : {today}</p>
          <Signatures />
        </Page>
        <Page>
          <Letterhead sch={sch} />
          <p className="mt-6 text-right text-sm">तारीख : {marathiDigits(today)}</p>
          <p className="mt-6 text-[15px] leading-relaxed">प्रति,<br />जिल्हा जात प्रमाणपत्र पडताळणी समिती,<br />सामाजिक न्याय भवन, जुना बुधगांव रोड, सांगली,<br />ता. मिरज, जि. सांगली. पिन ४१६ ४१६.</p>
          <p className="mt-6 text-[15px]">विषय :- जात प्रमाणपत्र पडताळणी प्रस्तावाबाबत.</p>
          <p className="mt-6 text-[15px]">महोदय,</p>
          <p className="mt-3 text-[15px] leading-loose">
            उपरोक्त विषयास अनुसरुन या शाळेतील {girl ? "विद्यार्थीनी" : "विद्यार्थी"} {blank(s.fullName)} शैक्षणिक वर्ष {mrYear} मध्ये इ. {blank(marathiDigits(v("std").replace(/\D/g, "")), "w-10")} वी {v("faculty") === "Science" ? "सायन्स" : v("faculty")}मध्ये शिकत असून, आमच्या शाळेच्या जनरल रजिस्टर अनुक्रमांक {blank(v("gr"), "w-16")} मध्ये {girl ? "तिच्या" : "त्याच्या"} जातीची नोंद {blank(v("caste"))} अशी नोंद आहे. सदर {girl ? "विद्यार्थीनीचा" : "विद्यार्थ्याचा"} जात पडताळणीबाबतचा प्रस्ताव पुढील कार्यवाहीसाठी आपणाकडे पाठवून देत आहे. तरी त्याचा स्वीकार व्हावा ही विनंती.
          </p>
          <p className="mt-10 text-[15px]">कळावे,</p>
          <div className="mt-6 text-right text-[15px]"><p>आपला विश्वासू,</p><div className="ml-auto mt-10 h-px w-44 bg-slate-400" />{SCHOOL.letterhead.signatory.map((l, i) => <p key={l} className={i === 0 ? "font-semibold" : "text-xs"}>{l}</p>)}</div>
        </Page>
      </div>
    );
  }

  if (kind === "lc") {
    const n = gradeNo(s.className);
    const std = Number.isNaN(n) ? classOnly(s.className) : `STD- ${roman(n)}`;
    const value: Record<RecordKey, string> = {
      gr: v("gr"), saral: v("saral"), aadhaar: v("aadhaar"), pen: v("pen"), name: s.fullName, mother: s.motherName ?? "", nationality: v("nationality"), tongue: v("tongue"), caste: v("caste"),
      dob: dmy(s.dateOfBirth), birthplace: s.placeOfBirth ?? "", lastSchool: s.previousSchool ?? "", admittedIn: s.admittedClass ?? "", admittedOn: dmy(s.admissionDate), studying: std,
    };
    // The certificate adds its own lines between the record's: the date of birth in words, and how the student left.
    const before: Partial<Record<RecordKey, [string, string][]>> = {
      birthplace: [["DATE OF BIRTH (IN WORDS)", dateInWords(s.dateOfBirth)]],
      studying: [["PROGRESS", v("progress")], ["CONDUCT", v("conduct")], ["DATE OF LEAVING SCHOOL", v("leaving")]],
    };
    const rows: [string, string][] = [
      ...RECORD_ORDER.flatMap((k): [string, string][] => [...(before[k] ?? []), [RECORD[k].print, value[k]]]),
      ["REASON OF LEAVING SCHOOL", v("reason")], ["PROMOTED TO", v("promoted")],
    ];
    return (
      <div className="print-area"><Page>
        <Letterhead sch={sch} />
        <p className="mt-5 font-display text-xl font-bold">TRANSFER/LEAVING CERTIFICATE</p>
        <p className="mt-2 text-[13px]"><b>Note:</b> No change in any entry in this certificate shall be made except by the authority issuing it & any infringement of this requirement is liable to involve the imposition of penalty such as the rustication.</p>
        <table className="mt-5 w-full border-collapse text-[13px]">
          <tbody>{rows.map(([k, val]) => <tr key={k}><td className="w-[42%] border border-slate-700 px-2 py-1.5 print:py-[3px]">{k}</td><td className="border border-slate-700 px-2 py-1.5 font-semibold uppercase print:py-[3px]">{val || "\u00a0"}</td></tr>)}</tbody>
        </table>
        <p className="mt-2 text-center text-[13px] font-semibold">Certified that above information is in accordance with the School General Register.</p>
        <Signatures clerk date={today} />
      </Page></div>
    );
  }

  if (kind === "attendance") {
    const prevYear = /^(\d{4})-/.test(year) ? `${Number(year.slice(0, 4)) - 1}` : "";
    const yr = (y: string) => marathiDigits(`${y} - ${Number(y) + 1}`);
    return (
      <div className="print-area"><Page>
        <Letterhead sch={sch} />
        <p className="mt-10 text-center text-xl font-bold">उपस्थिती दाखला</p>
        <p className="mt-4 text-right text-sm font-semibold">दिनांक :- {marathiDigits(today)}</p>
        <p className="mt-8 text-[16px] leading-[2.4]">
          {girl ? "कुमारी" : "कुमार"} {blank(s.fullName)} {girl ? "ही" : "हा"} सन {year && yr(year.slice(0, 4))} साली {blank(mrClass(s.className), "w-20")} या वर्गात शिकत असून मागील वर्षी सन {prevYear && yr(prevYear)} साली {blank(v("prevClass"), "w-20")} मध्ये शिकत {girl ? "होती" : "होता"}. त्यावेळेला {girl ? "तिची" : "त्याची"} शाळेत {blank(marathiDigits(v("pct")), "w-16")} पेक्षा जास्त उपस्थिती होती.
        </p>
        <p className="text-[16px] leading-[2.4]">हा दाखला त्यांच्या मागणीवरून देण्यात आला आहे.</p>
        <Signatures />
      </Page></div>
    );
  }

  if (kind === "bonafide") {
    return (
      <div className="print-area"><Page>
        <Letterhead sch={sch} year={year && year.replace(/^(\d{4})-(\d{2})$/, (_, a, b) => `${a}-${a.slice(0, 2)}${b}`)} />
        <p className="mt-4 text-right text-sm font-semibold">Date: {today}</p>
        {s.hasPhoto && <img src={photoUrl.student(s.id, s.hasPhoto)} alt={s.fullName} className="float-right ml-5 mt-2 h-32 w-[6.5rem] border border-slate-500 object-cover" />}
        <p className="mt-6 text-center text-lg font-bold">BONAFIDE CERTIFICATE</p>
        <p className="mt-6 text-[15px] leading-[2.3]">
          This is to certify that {girl ? "Miss" : "Mast."} {blank(s.fullName)} is a student of our school studying in {blank(classOnly(s.className), "w-24")} class during the academic year {year.replace(/^(\d{4})-(\d{2})$/, (_, a, b) => `${a}-${a.slice(0, 2)}${b}`)}.
          {" "}{girl ? "Her" : "His"} birth date according to school register is {blank(dmy(s.dateOfBirth))}.
        </p>
        <p className="mt-2 text-[15px]">To the best of my knowledge and belief {girl ? "she bears" : "he bears"} a good moral character.</p>
        <p className="clear-both pt-10 text-sm">Caste : {v("caste")}</p>
        <p className="mt-2 text-sm">Place : {SCHOOL.letterhead.place}</p>
        <Signatures />
      </Page></div>
    );
  }

  // character certificate and fee demand letter
  const he = girl ? "She" : "He", his = girl ? "her" : "his", son = girl ? "daughter" : "son";
  return (
    <div className="print-area"><Page>
      <Letterhead sch={sch} />
      <div className="mt-4 flex justify-between text-xs text-slate-600"><span>Ref. No. {sch?.code ?? "SCH"}/{kind.toUpperCase()}/{todayIso().slice(0, 4)}/{s.admissionNumber.split("/").pop()}</span><span>Date: {today}</span></div>
      <p className="mt-6 text-center text-lg font-bold uppercase">{kind === "demand" ? "Fee Demand Letter" : "Character Certificate"}</p>
      {kind === "demand" ? (
        <div className="mt-6 space-y-4 text-[15px] leading-relaxed">
          <p>To,<br /><b>{s.primaryGuardian?.name}</b><br />{s.address}, {s.city}</p>
          <p><b>Subject:</b> Outstanding school fees of {s.fullName} ({s.className})</p>
          <p>Dear Parent, as per our records the following fees are outstanding:</p>
          <table className="w-full border text-sm"><thead className="bg-slate-50"><tr><th className="border px-3 py-1.5 text-left">Fee</th><th className="border px-3 py-1.5 text-left">Due date</th><th className="border px-3 py-1.5 text-right">Balance</th></tr></thead>
            <tbody>{s.invoices.filter((i) => i.amount - i.concession - i.paid > 0).map((i) => <tr key={i.id}><td className="border px-3 py-1.5">{i.installment}</td><td className="border px-3 py-1.5">{fmtDate(i.dueDate)}</td><td className="border px-3 py-1.5 text-right">{money(i.amount - i.concession - i.paid)}</td></tr>)}
              <tr className="font-bold"><td className="border px-3 py-1.5" colSpan={2}>Total</td><td className="border px-3 py-1.5 text-right">{money(due)}</td></tr></tbody></table>
          <p>Kindly clear the dues at the earliest at the school office. Please ignore this letter if already paid.</p>
        </div>
      ) : (
        <p className="mt-6 text-[15px] leading-loose">
          This is to certify that <b>{s.fullName}</b>, {son} of <b>{s.primaryGuardian?.name}</b>, bearing admission number <b>{s.admissionNumber}</b>, is a bonafide student of this school
          studying in <b>{classOnly(s.className)}</b> during the academic year <b>{year}</b>. To the best of my knowledge {he.toLowerCase()} bears a <b>good moral character</b> and {his} conduct in the school has been satisfactory.
          {" "}This certificate is issued on request for the purpose of <b>{purpose}</b>.
        </p>
      )}
      <Signatures />
    </Page></div>
  );
}
