"use client";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Award, ClipboardCheck, IdCard, LogOut, Printer, ScrollText, Search, Wallet } from "lucide-react";
import { api, photoUrl, type StudentRow } from "@/lib/api";
import type { SchoolProfile } from "@/lib/types";
import { useApi, useDebounced, useAcademicYear } from "@/lib/hooks";
import { cn, fmtDate, money, todayIso } from "@/lib/utils";
import { Avatar, Badge, Button, Card, Input, PageHeader, Skeleton } from "@/components/ui";
import { LogoMark } from "@/components/layout/Logo";

const DOCS = [
  { id: "id", label: "Student ID card", icon: IdCard, desc: "Photo ID with emergency contact" },
  { id: "bonafide", label: "Bonafide certificate", icon: ScrollText, desc: "Proof of current enrollment" },
  { id: "attendance", label: "75% attendance certificate", icon: ClipboardCheck, desc: "Eligibility for examinations" },
  { id: "lc", label: "Leaving certificate", icon: LogOut, desc: "Requires approval · fee link pending (SQ-DOC-01)" },
  { id: "character", label: "Character certificate", icon: Award, desc: "Conduct & behaviour" },
  { id: "demand", label: "Fee demand letter", icon: Wallet, desc: "Outstanding dues notice" },
] as const;
type DocId = (typeof DOCS)[number]["id"];

export default function DocumentsPage() { return <Suspense><Documents /></Suspense>; }

function Documents() {
  const params = useSearchParams();
  const [doc, setDoc] = useState<DocId>((params.get("doc") as DocId) || "bonafide");
  const [q, setQ] = useState("");
  const [sid, setSid] = useState(params.get("student") ?? "");
  const [purpose, setPurpose] = useState("Scholarship application");
  const dq = useDebounced(q);
  const results = useApi(() => api.students.list({ q: dq, pageSize: 8 }), [dq]);
  useEffect(() => { if (!sid && results.data?.items[0]) setSid(results.data.items[0].id); }, [results.data, sid]);
  const s = useApi(() => (sid ? api.students.get(sid) : Promise.resolve(null)), [sid]);
  const school = useApi(() => api.admin.school());

  return (
    <>
      <PageHeader title="Document Printing" subtitle="Generate certificates and ID cards from live student records"
        actions={<><Button onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button></>} />
      <div className="grid gap-4 xl:grid-cols-[300px_minmax(0,1fr)]">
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
            {(doc === "bonafide" || doc === "character") && <div className="mt-3"><p className="label">Purpose</p><Input value={purpose} onChange={(e) => setPurpose(e.target.value)} /></div>}
          </Card>
        </div>

        <div className="rounded-2xl border bg-[repeating-linear-gradient(45deg,rgb(var(--surface-2)),rgb(var(--surface-2))_10px,rgb(var(--bg))_10px,rgb(var(--bg))_20px)] p-4 sm:p-8">
          {!s.data ? <Skeleton className="mx-auto h-[600px] max-w-3xl" /> : doc === "id" ? <IdCardDoc s={s.data} sch={school.data} /> : <Certificate kind={doc} s={s.data} purpose={purpose} sch={school.data} />}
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

function Certificate({ kind, s, purpose, sch }: { kind: Exclude<DocId, "id">; s: Profile; purpose: string; sch?: SchoolProfile }) {
  const ay = useAcademicYear();
  const title = { bonafide: "Bonafide Certificate", attendance: "Attendance Certificate", lc: "School Leaving Certificate", character: "Character Certificate", demand: "Fee Demand Letter" }[kind];
  const he = s.gender === "M" ? "He" : "She", him = s.gender === "M" ? "him" : "her", his = s.gender === "M" ? "his" : "her", son = s.gender === "M" ? "son" : "daughter";
  const due = s.invoices.reduce((a, i) => a + Math.max(0, i.amount - i.concession - i.paid), 0);
  return (
    <div className="print-area relative mx-auto max-w-3xl overflow-hidden rounded-sm bg-white p-10 text-slate-800 shadow-2xl sm:p-14">
      <div className="pointer-events-none absolute inset-3 rounded-sm border-2 border-double border-[#13294b]/30" />
      <LogoMark className="pointer-events-none absolute left-1/2 top-1/2 h-72 w-72 -translate-x-1/2 -translate-y-1/2 opacity-[0.04]" />
      <div className="relative text-center">
        <LogoMark className="mx-auto h-16 w-16" />
        <p className="mt-3 font-display text-2xl font-extrabold text-[#13294b]">{sch?.name ?? "School"}</p>
        <p className="text-xs text-slate-500">{[sch?.address, /^\d{11}$/.test(sch?.udiseCode ?? "") ? `UDISE ${sch!.udiseCode}` : ""].filter(Boolean).join(" · ") || "Add the school address and UDISE code in Settings"}</p>
        <div className="mx-auto mt-5 inline-block border-y-2 border-[#13294b] px-6 py-1.5 font-display text-lg font-bold uppercase tracking-[0.2em] text-[#13294b]">{title}</div>
      </div>
      <div className="relative mt-6 flex justify-between text-xs text-slate-500"><span>Ref. No. {sch?.code ?? "SCH"}/{kind.toUpperCase()}/{todayIso().slice(0, 4)}/{s.admissionNumber.split("/").pop()}</span><span>Date: {fmtDate(todayIso(), { day: "numeric", month: "long", year: "numeric" })}</span></div>

      {kind === "lc" ? (
        <table className="relative mt-6 w-full text-sm">
          <tbody>{[
            ["1. Name of the student", s.fullName], ["2. Admission number", s.admissionNumber], ["3. Date of birth", fmtDate(s.dateOfBirth, { day: "numeric", month: "long", year: "numeric" })],
            ["4. Place of birth", s.placeOfBirth ?? "—"], ["5. Date of admission", fmtDate(s.admissionDate)], ["6. Class in which studying", s.className],
            ["7. Progress / Conduct", "Good / Good"], ["8. Date of leaving", "—"], ["9. Reason for leaving", "Parent’s request"], ["10. Fee clearance", due ? `Dues of ${money(due)} pending` : "No dues"],
          ].map(([k, v]) => <tr key={k} className="border-b border-dashed border-slate-200"><td className="py-2 pr-4 text-slate-500">{k}</td><td className="py-2 font-semibold">{v}</td></tr>)}</tbody>
        </table>
      ) : kind === "demand" ? (
        <div className="relative mt-8 space-y-4 text-[15px] leading-relaxed">
          <p>To,<br /><b>{s.primaryGuardian?.name}</b><br />{s.address}, {s.city}</p>
          <p><b>Subject:</b> Outstanding school fees of {s.fullName} ({s.className})</p>
          <p>Dear Parent, as per our records the following installments for the academic year {ay} are outstanding:</p>
          <table className="w-full border text-sm"><thead className="bg-slate-50"><tr><th className="border px-3 py-1.5 text-left">Installment</th><th className="border px-3 py-1.5 text-left">Due date</th><th className="border px-3 py-1.5 text-right">Balance</th></tr></thead>
            <tbody>{s.invoices.filter((i) => i.amount - i.concession - i.paid > 0).map((i) => <tr key={i.id}><td className="border px-3 py-1.5">{i.installment}</td><td className="border px-3 py-1.5">{fmtDate(i.dueDate)}</td><td className="border px-3 py-1.5 text-right">{money(i.amount - i.concession - i.paid)}</td></tr>)}
              <tr className="font-bold"><td className="border px-3 py-1.5" colSpan={2}>Total</td><td className="border px-3 py-1.5 text-right">{money(due)}</td></tr></tbody></table>
          <p>Kindly clear the dues at the earliest through the parent portal or at the accounts office. Please ignore this letter if already paid.</p>
        </div>
      ) : (
        <p className="relative mt-8 text-[15px] leading-loose">
          This is to certify that <b>{s.fullName}</b>, {son} of <b>{s.primaryGuardian?.name}</b>, bearing admission number <b>{s.admissionNumber}</b>, is a bonafide student of this school
          studying in <b>{s.className}</b> during the academic year <b>{ay}</b>. {his.charAt(0).toUpperCase() + his.slice(1)} date of birth as per the school register is <b>{fmtDate(s.dateOfBirth, { day: "numeric", month: "long", year: "numeric" })}</b>.
          {kind === "attendance" && s.attendanceMarked === false && <> No attendance has been recorded for {him} this academic year yet, so this certificate cannot state a percentage.</>}
          {kind === "attendance" && s.attendanceMarked !== false && <> {he} has attended <b>{s.attendancePct}%</b> of the working days up to the date of issue and {s.attendancePct >= 75 ? <>is <b>eligible</b></> : <>is <b>not yet eligible</b></>} to appear for the examinations as per the 75% attendance rule.</>}
          {kind === "character" && <> To the best of my knowledge {he.toLowerCase()} bears a <b>good moral character</b> and {his} conduct in the school has been satisfactory.</>}
          {(kind === "bonafide" || kind === "character") && <> This certificate is issued on request for the purpose of <b>{purpose}</b>.</>}
        </p>
      )}
      <div className="relative mt-16 flex items-end justify-between text-sm">
        <div className="grid h-20 w-20 place-items-center rounded-full border-2 border-dashed border-[#13294b]/40 text-center text-[9px] font-bold uppercase text-[#13294b]/50">School<br />seal</div>
        <div className="text-center"><div className="mb-1 h-10 w-44 border-b border-slate-400" /><p className="font-semibold">Principal</p><p className="text-xs text-slate-500">Mrs. Meera Kulkarni</p></div>
      </div>
      {kind === "lc" && <div className="relative mt-6"><Badge tone="warning">Draft — issuing requires principal approval</Badge></div>}
    </div>
  );
}
