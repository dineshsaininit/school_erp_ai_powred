"use client";
import Link from "next/link";
import { use, useState } from "react";
import { ArrowLeft, Award, Banknote, Briefcase, Building2, CalendarDays, GraduationCap, Mail, Pencil, Phone } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { office, payModeLabel } from "@/lib/office";
import { useApi } from "@/lib/hooks";
import { fmtDate, money } from "@/lib/utils";
import { Avatar, Badge, Button, Card, CardHeader, ErrorState, Field, Input, Modal, Skeleton, Tabs } from "@/components/ui";
import { useAction } from "@/components/ui/toast";
import { TimetableGrid } from "@/components/TimetableGrid";

export default function StaffProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [tab, setTab] = useState<"overview" | "timetable" | "assignments" | "payroll">("overview");
  const p = useApi(() => api.staff.get(id), [id]);
  const { user } = useAuth();
  const { run, busy } = useAction();
  const sal = useApi(() => office.salaries({ staffId: id }), [id]);
  const [f, setF] = useState<{ fullName: string; phone: string; email: string; qualification: string; monthlySalary: string } | null>(null);
  if (p.error) return <ErrorState error={p.error} onRetry={p.reload} />;
  const s = p.data;
  if (!s) return <div className="space-y-4"><Skeleton className="h-56 rounded-2xl" /><Skeleton className="h-96 rounded-2xl" /></div>;
  const load = s.timetable.length;

  return (
    <>
      <Link href="/staff" className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-fg"><ArrowLeft className="h-4 w-4" /> All staff</Link>
      <Card className="overflow-hidden">
        <div className="relative h-28 bg-gradient-to-r from-[#3b2a7a] via-[#5b4bd6] to-[#3b5bdb]"><div className="grid-bg absolute inset-0 opacity-50" /></div>
        <div className="flex flex-col gap-4 px-6 pb-6 md:flex-row md:items-end">
          <Avatar name={s.fullName} size={96} className="-mt-12 ring-4" />
          <div className="flex-1">
            <div className="flex flex-wrap items-center gap-2"><h1 className="font-display text-2xl font-bold">{s.fullName}</h1><Badge tone={s.status === "ACTIVE" ? "success" : "neutral"} dot>{s.status.toLowerCase()}</Badge>{s.canTeach && <Badge tone="violet">Teaching</Badge>}</div>
            <p className="mt-1 text-sm text-muted">{s.designation} · {s.department} · {s.staffCode}</p>
          </div>
          {user?.role === "SCHOOL_ADMIN" && <Button size="sm" onClick={() => setF({ fullName: s.fullName, phone: s.phone ?? "", email: s.email ?? "", qualification: s.qualification ?? "", monthlySalary: String(s.monthlySalary ?? 0) })}><Pencil className="h-4 w-4" /> Edit</Button>}
        </div>
        <Tabs className="px-4" value={tab} onChange={setTab} items={[{ value: "overview", label: "Overview" }, { value: "timetable", label: "Timetable", count: load }, { value: "assignments", label: "Assignments", count: s.assignments.length }, { value: "payroll", label: "Salary" }]} />
      </Card>

      <div className="mt-4">
        {tab === "overview" && (
          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="p-5">
              <h3 className="font-display font-semibold">Contact & employment</h3>
              <dl className="mt-4 space-y-3 text-sm">
                {([[Phone, "Phone", s.phone], [Mail, "Email", s.email], [CalendarDays, "Joined", fmtDate(s.joiningDate)], [Briefcase, "Employment", s.employmentType.toLowerCase()], [GraduationCap, "Qualification", s.qualification], [Award, "Experience", `${s.experienceYears} years`], [Building2, "Department", s.department]] as const).map(([I, k, v]) => (
                  <div key={k} className="flex gap-3"><I className="mt-0.5 h-4 w-4 shrink-0 text-subtle" /><div><dt className="text-xs text-muted">{k}</dt><dd className="font-medium">{v}</dd></div></div>
                ))}
              </dl>
            </Card>
            <div className="grid gap-4 sm:grid-cols-3 lg:col-span-2 lg:content-start">
              {[["Periods / week", load], ["Sections", s.sections.length], ["Subjects", s.subjects.length]].map(([k, v]) => (
                <Card key={String(k)} className="p-5"><p className="text-sm text-muted">{k}</p><p className="mt-1 font-display text-3xl font-bold">{v}</p></Card>
              ))}
              <Card className="sm:col-span-3">
                <CardHeader title="Responsibilities" />
                <div className="flex flex-wrap gap-2 p-5">
                  {s.classTeacherOf && <Badge tone="violet">Class teacher · {s.classTeacherOf}</Badge>}
                  {s.subjects.map((x) => <Badge key={x} tone="info">{x}</Badge>)}
                  {s.sections.map((x) => <Badge key={x}>{x}</Badge>)}
                  {!s.canTeach && <p className="text-sm text-muted">Non-teaching staff</p>}
                </div>
              </Card>
              <Card className="sm:col-span-3">
                <CardHeader title="Leave history" />
                <ul className="divide-y p-2">
                  {s.leaves.map((l) => <li key={l.id} className="flex items-center justify-between px-3 py-2.5 text-sm"><span>{fmtDate(l.from)} – {fmtDate(l.to)} · {l.reason}</span><Badge tone={l.status === "APPROVED" ? "success" : "warning"}>{l.status.toLowerCase()}</Badge></li>)}
                  {!s.leaves.length && <li className="px-3 py-6 text-center text-sm text-muted">No leave taken this year</li>}
                </ul>
              </Card>
            </div>
          </div>
        )}
        {tab === "timetable" && <Card className="p-5"><TimetableGrid slots={s.timetable.map((t) => ({ ...t, teacher: t.section }))} /></Card>}
        {tab === "assignments" && (
          <Card className="overflow-x-auto p-2">
            <table className="table-base">
              <thead><tr><th>Section</th><th>Subject</th><th>Responsibility</th><th>Status</th></tr></thead>
              <tbody>{s.assignments.map((a) => <tr key={a.id}><td className="font-medium">{a.section}</td><td>{a.subject ?? "—"}</td><td><Badge tone={a.responsibility === "CLASS_TEACHER" ? "violet" : "info"}>{a.responsibility.replace("_", " ").toLowerCase()}</Badge></td><td><Badge tone="success" dot>active</Badge></td></tr>)}</tbody>
            </table>
          </Card>
        )}
        {tab === "payroll" && (
          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="p-5">
              <span className="grid h-11 w-11 place-items-center rounded-xl bg-success-soft text-success"><Banknote className="h-5 w-5" /></span>
              <p className="mt-4 text-sm text-muted">Monthly gross</p><p className="font-display text-3xl font-bold">{money(s.monthlySalary)}</p>
            </Card>
            <Card className="lg:col-span-2">
              <CardHeader title="Salary payments" action={<Link href="/salaries" className="text-sm font-semibold text-primary hover:underline">Open Salaries</Link>} />
              <div className="overflow-x-auto p-2"><table className="table-base">
                <thead><tr><th>Month</th><th>Salary</th><th>Allowances</th><th>Deductions</th><th>Net pay</th><th>Status</th></tr></thead>
                <tbody>
                  {sal.data?.map((m) => <tr key={m.id}><td className="font-medium">{fmtDate(`${m.month}-01`, { month: "long", year: "numeric" })}</td><td>{money(m.gross)}</td><td>{m.allowances ? money(m.allowances) : "—"}</td><td className="text-danger">{m.deductions ? `−${money(m.deductions)}` : "—"}</td><td className="font-semibold">{money(m.net)}</td><td>{m.paidOn ? <Badge tone="success" dot>Paid {fmtDate(m.paidOn)} · {payModeLabel(m.mode)}</Badge> : <Badge tone="warning" dot>To pay</Badge>}</td></tr>)}
                  {sal.data && !sal.data.length && <tr><td colSpan={6} className="py-8 text-center text-muted">No salary recorded yet. Prepare the month on the Salaries page.</td></tr>}
                  {sal.error && <tr><td colSpan={6} className="py-8 text-center text-danger">{sal.error.message}</td></tr>}
                </tbody>
              </table></div>
            </Card>
          </div>
        )}
      </div>
      <Modal open={!!f} onClose={() => setF(null)} title="Edit staff" subtitle={s.staffCode}
        footer={<><Button variant="outline" onClick={() => setF(null)}>Cancel</Button><Button loading={busy} disabled={!f || f.fullName.trim().length < 2} onClick={async () => {
          if (!f) return;
          const body = { fullName: f.fullName.trim(), phone: f.phone.trim(), qualification: f.qualification.trim(), monthlySalary: Number(f.monthlySalary || 0), ...(f.email.trim() ? { email: f.email.trim() } : {}) };
          if (await run(() => office.patchStaff(id, body), { title: "Staff saved" })) { setF(null); p.reload(); }
        }}>Save</Button></>}>
        {f && <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" className="sm:col-span-2"><Input value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></Field>
          <Field label="Phone"><Input inputMode="tel" maxLength={20} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          <Field label="Email"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label="Qualification"><Input maxLength={150} value={f.qualification} onChange={(e) => setF({ ...f, qualification: e.target.value })} /></Field>
          <Field label="Monthly salary (₹)" hint="Used when the month's salaries are prepared"><Input inputMode="numeric" value={f.monthlySalary} onChange={(e) => setF({ ...f, monthlySalary: e.target.value.replace(/\D/g, "").slice(0, 7) })} /></Field>
        </div>}
      </Modal>
    </>
  );
}
