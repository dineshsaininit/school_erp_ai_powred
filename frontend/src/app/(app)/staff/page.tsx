"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { BookOpen, Briefcase, CalendarOff, Check, Download, GraduationCap, Mail, Phone, Plus, Search, Users, X } from "lucide-react";
import { api } from "@/lib/api";
import { useApi, useDebounced } from "@/lib/hooks";
import { downloadCsv, fmtDate, todayIso } from "@/lib/utils";
import type { StaffCreateInput } from "@/lib/types";
import { Avatar, Badge, Button, Card, CardHeader, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, StatCard, Tabs } from "@/components/ui";
import { useAction } from "@/components/ui/toast";

export default function StaffPage() {
  const { run, busy } = useAction();
  const blank = (): StaffCreateInput => ({ fullName: "", staffCode: "", gender: "F", joiningDate: todayIso(), canTeach: true, employmentType: "PERMANENT" });
  const [f, setF] = useState<StaffCreateInput>(blank);
  const desig = useApi(() => api.staff.designations());
  const [tab, setTab] = useState<"directory" | "departments" | "leave">("directory");
  const [q, setQ] = useState("");
  const [dep, setDep] = useState("");
  const [adding, setAdding] = useState(false);
  const dq = useDebounced(q);
  const list = useApi(() => api.staff.list({ q: dq, departmentId: dep }), [dq, dep]);
  const deps = useApi(() => api.staff.departments());
  const leaves = useApi(() => api.staff.leaves());
  const all = useApi(() => api.staff.list());
  const stats = useMemo(() => {
    const a = all.data ?? [];
    return { total: a.filter((s) => s.status === "ACTIVE").length, teaching: a.filter((s) => s.canTeach && s.status === "ACTIVE").length, ct: a.filter((s) => s.classTeacherOf).length, avgExp: a.length ? Math.round(a.reduce((x, s) => x + s.experienceYears, 0) / a.length) : 0 };
  }, [all.data]);

  return (
    <>
      <PageHeader title="Teachers & Staff" subtitle="Staff records, departments, designations and leave"
        actions={<>
          <Button variant="outline" onClick={() => list.data && downloadCsv("staff.csv", list.data.map((s) => ({ code: s.staffCode, name: s.fullName, designation: s.designation, department: s.department, type: s.employmentType, phone: s.phone, email: s.email })))}><Download className="h-4 w-4" /> Export</Button>
          <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add staff</Button>
        </>} />
      <div className="mb-4 grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard label="Active staff" value={stats.total} icon={<Users className="h-5 w-5" />} />
        <StatCard label="Teaching staff" value={stats.teaching} icon={<GraduationCap className="h-5 w-5" />} accent="violet" />
        <StatCard label="Class teachers" value={stats.ct} icon={<BookOpen className="h-5 w-5" />} accent="info" />
        <StatCard label="Avg. experience" value={`${stats.avgExp} yrs`} icon={<Briefcase className="h-5 w-5" />} accent="success" />
      </div>

      <Tabs className="mb-4" value={tab} onChange={setTab} items={[{ value: "directory", label: "Directory" }, { value: "departments", label: "Departments" }, { value: "leave", label: "Leave requests", count: leaves.data?.filter((l) => l.status === "PENDING").length }]} />

      {tab === "directory" && (
        <>
          <div className="mb-4 flex flex-col gap-3 sm:flex-row">
            <div className="flex-1"><Input icon={<Search className="h-4 w-4" />} placeholder="Search by name, staff code or subject…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <Select value={dep} onChange={(e) => setDep(e.target.value)} className="sm:w-56" aria-label="Department">
              <option value="">All departments</option>
              {deps.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </div>
          {!list.data ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-56 rounded-2xl" />)}</div>
            : !list.data.length ? <Card><EmptyState title="No staff found" /></Card> : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {list.data.map((s) => (
                <Link key={s.id} href={`/staff/${s.id}`} className="card card-hover group p-5">
                  <div className="flex items-start gap-4">
                    <Avatar name={s.fullName} size={52} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold group-hover:text-primary">{s.fullName}</p>
                      <p className="text-sm text-muted">{s.designation}</p>
                      <p className="text-xs text-subtle">{s.staffCode} · {s.department}</p>
                    </div>
                    {s.status !== "ACTIVE" ? <Badge>Inactive</Badge> : s.employmentType === "CONTRACT" ? <Badge tone="warning">Contract</Badge> : null}
                  </div>
                  <div className="mt-4 flex min-h-[26px] flex-wrap gap-1.5">
                    {s.classTeacherOf && <Badge tone="violet">Class teacher · {s.classTeacherOf}</Badge>}
                    {s.subjects.slice(0, 3).map((x) => <Badge key={x} tone="info">{x}</Badge>)}
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-2 border-t pt-4 text-xs text-muted">
                    <span className="flex items-center gap-1.5 truncate"><Phone className="h-3.5 w-3.5 shrink-0" /> {s.phone}</span>
                    <span className="flex items-center gap-1.5 truncate"><Mail className="h-3.5 w-3.5 shrink-0" /> {s.email}</span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </>
      )}

      {tab === "departments" && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {deps.data?.map((d, i) => (
            <Card key={d.id} hover className="p-5">
              <div className="flex items-center justify-between">
                <span className="grid h-11 w-11 place-items-center rounded-xl text-white" style={{ background: `var(--series-${(i % 8) + 1})` }}><Briefcase className="h-5 w-5" /></span>
                <Badge tone="success">Active</Badge>
              </div>
              <p className="mt-4 font-display text-lg font-semibold">{d.name}</p>
              <p className="text-sm text-muted">{d.headcount} staff members</p>
              <div className="mt-3 flex -space-x-2">{all.data?.filter((s) => s.departmentId === d.id).slice(0, 6).map((s) => <Avatar key={s.id} name={s.fullName} size={30} />)}</div>
            </Card>
          ))}
        </div>
      )}

      {tab === "leave" && (
        <Card>
          <CardHeader title="Leave requests" subtitle="Approve or reject with substitution in mind" icon={<CalendarOff className="h-4 w-4" />} />
          <div className="overflow-x-auto p-2"><table className="table-base">
            <thead><tr><th>Staff</th><th>Type</th><th>Dates</th><th>Reason</th><th>Status</th><th className="text-right">Action</th></tr></thead>
            <tbody>{leaves.data?.map((l) => (
              <tr key={l.id}>
                <td><div className="flex items-center gap-2.5"><Avatar name={l.staffName} size={32} /><span className="font-medium">{l.staffName}</span></div></td>
                <td><Badge tone="info">{l.kind.toLowerCase()}</Badge></td>
                <td>{fmtDate(l.from, { day: "numeric", month: "short" })}{l.to !== l.from && ` – ${fmtDate(l.to, { day: "numeric", month: "short" })}`}</td>
                <td className="text-muted">{l.reason}</td>
                <td><Badge tone={l.status === "APPROVED" ? "success" : l.status === "REJECTED" ? "danger" : "warning"} dot>{l.status.toLowerCase()}</Badge></td>
                <td className="text-right">{l.status === "PENDING" && <div className="inline-flex gap-1.5">
                  <Button size="sm" variant="success" disabled={busy} aria-label="Approve leave" onClick={async () => { if (await run(() => api.admin.decideLeave(l.id, "APPROVED"), { title: "Leave approved" })) leaves.reload(); }}><Check className="h-3.5 w-3.5" /></Button>
                  <Button size="sm" variant="outline" disabled={busy} aria-label="Reject leave" onClick={async () => { if (await run(() => api.admin.decideLeave(l.id, "REJECTED"), { title: "Leave rejected" })) leaves.reload(); }}><X className="h-3.5 w-3.5" /></Button>
                </div>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        </Card>
      )}

      <Modal open={adding} onClose={() => setAdding(false)} title="Add staff member" subtitle="Creates a staff record. Portal access is granted separately in Settings → Users." size="lg"
        footer={<><Button variant="outline" onClick={() => setAdding(false)}>Cancel</Button><Button loading={busy} disabled={!f.fullName.trim() || !f.staffCode.trim() || !f.joiningDate}
          onClick={async () => {
            const clean = Object.fromEntries(Object.entries({ ...f, fullName: f.fullName.trim(), staffCode: f.staffCode.trim() }).filter(([, v]) => v !== "" && v !== undefined)) as unknown as StaffCreateInput;
            if (await run(() => api.admin.createStaff(clean), { title: "Staff record created", description: f.fullName })) { setAdding(false); setF(blank()); list.reload(); all.reload(); }
          }}>Save staff</Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" className="sm:col-span-2"><Input placeholder="e.g. Sneha Kulkarni" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></Field>
          <Field label="Staff code" hint="Unique within the school"><Input placeholder="e.g. IOS-T-014" value={f.staffCode} onChange={(e) => setF({ ...f, staffCode: e.target.value })} /></Field>
          <Field label="Joining date"><Input type="date" value={f.joiningDate} onChange={(e) => setF({ ...f, joiningDate: e.target.value })} /></Field>
          <Field label="Gender"><Select value={f.gender} onChange={(e) => setF({ ...f, gender: e.target.value as "M" | "F" })}><option value="F">Female</option><option value="M">Male</option></Select></Field>
          <Field label="Department"><Select value={f.departmentId ?? ""} onChange={(e) => setF({ ...f, departmentId: e.target.value || undefined })}><option value="">—</option>{deps.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
          <Field label="Designation"><Select value={f.designationId ?? ""} onChange={(e) => setF({ ...f, designationId: e.target.value || undefined })}><option value="">—</option>{desig.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
          <Field label="Employment type"><Select value={f.employmentType} onChange={(e) => setF({ ...f, employmentType: e.target.value as StaffCreateInput["employmentType"] })}><option value="PERMANENT">Permanent</option><option value="CONTRACT">Contract</option><option value="PART_TIME">Part-time</option><option value="VISITING">Visiting</option></Select></Field>
          <Field label="Can teach"><Select value={f.canTeach ? "y" : "n"} onChange={(e) => setF({ ...f, canTeach: e.target.value === "y" })}><option value="y">Yes</option><option value="n">No</option></Select></Field>
          <Field label="Qualification"><Input placeholder="e.g. M.Sc. B.Ed." value={f.qualification ?? ""} onChange={(e) => setF({ ...f, qualification: e.target.value })} /></Field>
          <Field label="Phone"><Input placeholder="10-digit mobile" value={f.phone ?? ""} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          <Field label="Email"><Input type="email" placeholder="name@school.in" value={f.email ?? ""} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        </div>
      </Modal>
    </>
  );
}

