"use client";
import Link from "next/link";
import { use, useState } from "react";
import {
  ArrowLeft, Baby, Cake, CalendarDays, ClipboardList, Droplet, FileText, Fingerprint, GraduationCap, Hash, IdCard, Mail, MapPin, MessageSquare, Pencil, Phone,
  Printer, School, ShieldX, UserRound,
} from "lucide-react";
import { api, photoUrl } from "@/lib/api";
import { useApi, useAcademicYear } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import { ageFrom, cn, fmtDate, money } from "@/lib/utils";
import { Avatar, Badge, Button, Card, CardHeader, EmptyState, ErrorState, Skeleton, Tabs } from "@/components/ui";
import { Bars, Legend, Ring, S, TrendLine } from "@/components/charts";
import { FeeStatusBadge as StatusBadge, gradeOf } from "@/components/ui/domain";

type Tab = "overview" | "guardians" | "academics" | "attendance" | "fees" | "history";

export default function StudentProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const ay = useAcademicYear();
  const { id } = use(params);
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>("overview");
  const p = useApi(() => api.students.get(id), [id]);
  const own = user?.role === "PARENT" || user?.role === "STUDENT";
  if (own && !user?.linkedIds?.includes(id)) return <Card><EmptyState icon={<ShieldX className="h-6 w-6" />} title="Not available" description="You can only view records of students linked to your account." /></Card>;
  if (p.error) return <ErrorState error={p.error} onRetry={p.reload} />;
  const s = p.data;
  if (!s) return <div className="space-y-4"><Skeleton className="h-56 rounded-2xl" /><Skeleton className="h-96 rounded-2xl" /></div>;
  const billed = s.invoices.reduce((a, i) => a + i.amount - i.concession, 0);
  const paid = s.invoices.reduce((a, i) => a + i.paid, 0);

  return (
    <>
      <Link href={own ? "/dashboard" : "/students"} className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-fg"><ArrowLeft className="h-4 w-4" /> {own ? "Dashboard" : "All students"}</Link>
      <Card className="overflow-hidden">
        <div className="relative h-28 bg-gradient-to-r from-[#16316a] via-[#3b5bdb] to-[#22a6b3]"><div className="grid-bg absolute inset-0 opacity-50" /></div>
        <div className="flex flex-col gap-4 px-6 pb-6 md:flex-row md:items-end">
          <Avatar name={s.fullName} size={96} className="-mt-12 ring-4" src={photoUrl.student(s.id, s.hasPhoto)} />
          <div className="flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-2xl font-bold">{s.fullName}</h1>
              <Badge tone={s.status === "ACTIVE" ? "success" : "neutral"} dot>{s.status === "ACTIVE" ? "Active" : "Inactive"}</Badge>
            </div>
            <p className="mt-1 text-sm text-muted">{s.className} · Roll no. {s.enrollment?.rollNumber} · Adm. no. {s.admissionNumber} · Enrollment {s.enrollment?.enrollmentNumber}</p>
          </div>
          {!own && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm"><MessageSquare className="h-4 w-4" /> Message guardian</Button>
              <Link href={`/documents?student=${s.id}&doc=id`}><Button variant="outline" size="sm"><IdCard className="h-4 w-4" /> ID card</Button></Link>
              <Link href={`/documents?student=${s.id}&doc=bonafide`}><Button variant="outline" size="sm"><Printer className="h-4 w-4" /> Certificate</Button></Link>
              {user?.role === "SCHOOL_ADMIN" && <Button size="sm"><Pencil className="h-4 w-4" /> Edit</Button>}
            </div>
          )}
        </div>
        <Tabs className="px-4" value={tab} onChange={setTab} items={[
          { value: "overview", label: "Overview" }, { value: "guardians", label: "Guardians", count: s.guardians.length },
          { value: "academics", label: "Academics" }, { value: "attendance", label: "Attendance" },
          { value: "fees", label: "Fees" }, { value: "history", label: "Enrollment history" },
        ]} />
      </Card>

      <div className="mt-4">
        {tab === "overview" && (
          <div className="grid gap-4 xl:grid-cols-3">
            <Card className="p-5">
              <h3 className="font-display font-semibold">Personal details</h3>
              <dl className="mt-4 space-y-3 text-sm">
                {[
                  [Cake, "Date of birth", s.dateOfBirth ? `${fmtDate(s.dateOfBirth)} (${ageFrom(s.dateOfBirth)} yrs)` : "—"],
                  [UserRound, "Gender", s.gender === "M" ? "Male" : "Female"],
                  [Droplet, "Blood group", s.bloodGroup],
                  [Baby, "Place of birth", s.placeOfBirth],
                  [UserRound, "Mother's name", s.motherName],
                  [Fingerprint, "Aadhaar (last 4 digits)", s.aadhaarLast4 && `XXXX XXXX ${s.aadhaarLast4}`],
                  [MapPin, "Address", s.city !== "—" && !s.address.toLowerCase().includes(s.city.toLowerCase()) ? `${s.address}, ${s.city}` : s.address],
                  [School, "Previous school", s.previousSchool],
                  [GraduationCap, "Class at admission", s.admittedClass],
                  [Hash, "Admission form no.", s.formNumber],
                  [CalendarDays, "Admitted on", fmtDate(s.admissionDate)],
                ].filter(([, , v]) => v !== undefined && v !== "").map(([I, k, v]) => {
                  const Icon = I as typeof Cake;
                  return (
                    <div key={k as string} className="flex gap-3">
                      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-subtle" />
                      <div><dt className="text-xs text-muted">{k as string}</dt><dd className="font-medium">{v as string}</dd></div>
                    </div>
                  );
                })}
              </dl>
              {(s.remarks || s.sourceRef) && (
                <div className="mt-5 rounded-xl border border-warning/40 bg-warning-soft/60 p-3 text-sm">
                  <p className="flex items-center gap-2 text-xs font-semibold text-warning"><ClipboardList className="h-4 w-4" /> Office notes (not shown to parents)</p>
                  {s.remarks && <p className="mt-1.5">{s.remarks}</p>}
                  {s.sourceRef && <p className="mt-1.5 text-xs text-muted">Source: {s.sourceRef}</p>}
                </div>
              )}
            </Card>
            <div className="grid gap-4 xl:col-span-2 sm:grid-cols-3">
              <Card className="flex flex-col items-center p-5 text-center">
                <Ring value={s.attendancePct} size={108} color={s.attendancePct >= 75 ? "rgb(var(--success))" : "rgb(var(--danger))"}><p className="font-display text-xl font-bold">{s.attendanceMarked === false ? "—" : `${Math.round(s.attendancePct)}%`}</p></Ring>
                <p className="mt-3 text-sm font-semibold">Attendance</p><p className="text-xs text-muted">{s.attendanceMarked === false ? "Not marked yet this year" : s.attendancePct >= 75 ? "Meets 75% rule" : "Below 75% — action needed"}</p>
              </Card>
              <Card className="flex flex-col items-center p-5 text-center">
                <Ring value={s.results.at(-1)?.pct ?? 0} size={108} color={S(7)}><p className="font-display text-xl font-bold">{s.results.at(-1)?.pct ?? "—"}%</p></Ring>
                <p className="mt-3 text-sm font-semibold">Last exam</p><p className="text-xs text-muted">{s.results.at(-1)?.exam.name ?? "No results"}</p>
              </Card>
              <Card className="flex flex-col items-center p-5 text-center">
                <Ring value={billed ? (100 * paid) / billed : 0} size={108} color={S(1)}><p className="font-display text-xl font-bold">{billed ? Math.round((100 * paid) / billed) : 0}%</p></Ring>
                <p className="mt-3 text-sm font-semibold">Fees paid</p><p className="text-xs text-muted">{money(paid)} of {money(billed)}</p>
              </Card>
              <Card className="sm:col-span-3">
                <CardHeader title="Performance trend" subtitle="Overall % across published exams" />
                <div className="px-3 pb-4 pt-2">
                  {s.results.length ? <TrendLine data={s.results.map((r) => ({ exam: r.exam.name, pct: r.pct }))} x="exam" yDomain={[0, 100]} format={(v) => `${v}%`} height={200} series={[{ key: "pct", label: "Overall", color: S(1) }]} />
                    : <p className="py-10 text-center text-sm text-muted">No published results yet.</p>}
                </div>
              </Card>
            </div>
          </div>
        )}

        {tab === "guardians" && (
          <div className="grid gap-4 md:grid-cols-2">
            {s.guardians.map((g) => (
              <Card key={g.guardianId} className="p-5">
                <div className="flex items-start gap-4">
                  <Avatar name={g.guardian.fullName} size={52} src={photoUrl.guardian(s.id, g.guardianId, g.hasPhoto)} />
                  <div className="flex-1">
                    <div className="flex flex-wrap items-center gap-2"><p className="font-semibold">{g.guardian.fullName}</p><Badge tone="info">{g.relationship.toLowerCase()}</Badge>{g.isPrimary && <Badge tone="primary">Primary contact</Badge>}</div>
                    <p className="text-sm text-muted">{[g.guardian.occupation, g.guardian.qualification].filter(Boolean).join(" · ")}</p>
                    <div className="mt-3 space-y-1.5 text-sm">
                      <p className="flex items-center gap-2"><Phone className="h-4 w-4 text-subtle" /> {g.guardian.phone ?? "—"}{g.guardian.altPhone && <span className="text-muted"> · {g.guardian.altPhone}</span>}</p>
                      <p className="flex items-center gap-2"><Mail className="h-4 w-4 text-subtle" /> {g.guardian.email ?? "—"}</p>
                      {g.guardian.aadhaarLast4 && <p className="flex items-center gap-2"><Fingerprint className="h-4 w-4 text-subtle" /> Aadhaar XXXX XXXX {g.guardian.aadhaarLast4}</p>}
                    </div>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}

        {tab === "academics" && (
          <div className="space-y-4">
            {!s.results.length && <Card><EmptyState title="No published results" /></Card>}
            {s.results.map((r) => (
              <Card key={r.exam.id}>
                <CardHeader title={r.exam.name} subtitle={`${r.exam.term} · ${fmtDate(r.exam.startDate)} – ${fmtDate(r.exam.endDate)}`} action={<Badge tone="primary">{r.total}/{r.max} · {r.pct}%</Badge>} />
                <div className="grid gap-4 p-5 lg:grid-cols-2">
                  <table className="table-base">
                    <thead><tr><th>Subject</th><th>Marks</th><th>%</th><th>Grade</th></tr></thead>
                    <tbody>{r.subjects.map((x) => { const pc = Math.round((100 * (x.obtained ?? 0)) / x.max); return <tr key={x.subject}><td className="font-medium">{x.subject}</td><td className="tabular-nums">{x.obtained ?? "—"}/{x.max}</td><td className="tabular-nums">{pc}%</td><td><Badge tone={pc >= 75 ? "success" : pc >= 50 ? "info" : pc >= 35 ? "warning" : "danger"}>{gradeOf(pc)}</Badge></td></tr>; })}</tbody>
                  </table>
                  <Bars data={r.subjects.map((x) => ({ subject: x.subject.slice(0, 7), pct: Math.round((100 * (x.obtained ?? 0)) / x.max) }))} x="subject" series={[{ key: "pct", label: "Score", color: S(1) }]} format={(v) => `${v}%`} height={230} barSize={26} />
                </div>
              </Card>
            ))}
          </div>
        )}

        {tab === "attendance" && (
          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><h3 className="font-display font-semibold">Attendance register</h3><p className="text-xs text-muted">Last 60 school days</p></div>
              <Legend items={[{ label: "Present", color: "rgb(var(--success))" }, { label: "Late", color: "rgb(var(--warning))" }, { label: "Absent", color: "rgb(var(--danger))" }]} />
            </div>
            <div className="mt-5 grid grid-cols-6 gap-2 sm:grid-cols-10 lg:grid-cols-12">
              {s.attendanceDays.map((d) => (
                <div key={d.date} className={cn("rounded-xl border p-2 text-center", d.mark === "A" && "border-danger/40 bg-danger-soft", d.mark === "L" && "border-warning/40 bg-warning-soft")}>
                  <p className="text-[10px] text-subtle">{fmtDate(d.date, { month: "short" })}</p>
                  <p className="font-display font-bold">{new Date(d.date).getDate()}</p>
                  <span className={cn("mx-auto mt-1 block h-1.5 w-1.5 rounded-full", d.mark === "P" ? "bg-success" : d.mark === "L" ? "bg-warning" : d.mark === "A" ? "bg-danger" : "bg-border")} />
                </div>
              ))}
            </div>
          </Card>
        )}

        {tab === "fees" && (
          <div className="grid gap-4 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="Installments" subtitle={ay ? `AY ${ay}` : undefined} />
              <div className="overflow-x-auto p-2"><table className="table-base">
                <thead><tr><th>Installment</th><th>Due date</th><th>Amount</th><th>Concession</th><th>Paid</th><th>Balance</th><th>Status</th></tr></thead>
                <tbody>{s.invoices.map((i) => (
                  <tr key={i.id}><td className="font-medium">{i.installment}</td><td>{fmtDate(i.dueDate)}</td><td className="tabular-nums">{money(i.amount)}</td><td className="tabular-nums text-success">{i.concession ? `−${money(i.concession)}` : "—"}</td><td className="tabular-nums">{money(i.paid)}</td>
                    <td className="font-semibold tabular-nums">{money(i.amount - i.concession - i.paid)}</td><td><StatusBadge s={i.status} /></td></tr>
                ))}</tbody>
              </table></div>
            </Card>
            <Card>
              <CardHeader title="Receipts" />
              <ul className="divide-y p-2">
                {s.payments.map((p) => (
                  <li key={p.id} className="flex items-center gap-3 px-3 py-3">
                    <span className="grid h-9 w-9 place-items-center rounded-xl bg-success-soft text-success"><FileText className="h-4 w-4" /></span>
                    <div className="flex-1"><p className="text-sm font-medium">{p.receiptNo}</p><p className="text-xs text-muted">{fmtDate(p.date)} · {p.mode.replace("_", " ")}</p></div>
                    <p className="text-sm font-bold">{money(p.amount)}</p>
                  </li>
                ))}
                {!s.payments.length && <li className="py-10 text-center text-sm text-muted">No payments yet</li>}
              </ul>
            </Card>
          </div>
        )}

        {tab === "history" && (
          <Card className="p-6">
            <ol className="relative space-y-6 border-l pl-6">
              {s.enrollments.map((e) => (
                <li key={e.id} className="relative">
                  <span className={cn("absolute -left-[31px] top-1 h-3.5 w-3.5 rounded-full ring-4 ring-surface", e.status === "ACTIVE" ? "bg-success" : e.status === "WITHDRAWN" ? "bg-danger" : "bg-subtle")} />
                  <div className="flex flex-wrap items-center gap-2"><p className="font-semibold">{e.label}</p><Badge tone={e.status === "ACTIVE" ? "success" : e.status === "WITHDRAWN" ? "danger" : "neutral"}>{e.status.toLowerCase()}</Badge></div>
                  <p className="text-sm text-muted">AY {e.year} · {e.enrollmentNumber} · Roll {e.rollNumber}</p>
                  <p className="text-xs text-subtle">{fmtDate(e.startDate)} → {e.endDate ? fmtDate(e.endDate) : "present"}</p>
                </li>
              ))}
              <li className="relative"><span className="absolute -left-[31px] top-1 h-3.5 w-3.5 rounded-full bg-primary ring-4 ring-surface" /><p className="font-semibold">Admitted</p><p className="text-sm text-muted">{fmtDate(s.admissionDate)} · {s.admissionNumber}</p></li>
            </ol>
          </Card>
        )}
      </div>
    </>
  );
}
