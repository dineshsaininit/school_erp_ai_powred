"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { BellRing, CheckCheck, ChevronLeft, ChevronRight, ClipboardCheck, Save, Search, TriangleAlert, UserCheck, UserX } from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import type { AttendanceMark } from "@/lib/types";
import { cn, fmtDate, todayIso } from "@/lib/utils";
import { Avatar, Badge, Button, Card, CardHeader, Input, PageHeader, Progress, Select, Skeleton, StatCard, Tabs } from "@/components/ui";
import { Bars, Legend, S, TrendArea } from "@/components/charts";
import { useToast } from "@/components/ui/toast";

const MARKS: { v: AttendanceMark; label: string; cls: string }[] = [
  { v: "P", label: "Present", cls: "bg-success text-white" },
  { v: "A", label: "Absent", cls: "bg-danger text-white" },
  { v: "L", label: "Late", cls: "bg-warning text-white" },
  { v: "H", label: "Half day", cls: "bg-info text-white" },
];

export default function AttendancePage() {
  const { user } = useAuth();
  if (user?.role === "PARENT" || user?.role === "STUDENT") return <MyAttendance />;
  return <StaffAttendance />;
}

function StaffAttendance() {
  const { user } = useAuth();
  const teacher = user?.role === "TEACHER";
  const [tab, setTab] = useState<"mark" | "overview">("mark");
  return (
    <>
      <PageHeader title="Attendance" subtitle="Daily roll call, 75% rule tracking and section-wise reports" />
      {!teacher && <Tabs className="mb-5" value={tab} onChange={setTab} items={[{ value: "mark", label: "Mark attendance" }, { value: "overview", label: "Overview & reports" }]} />}
      {tab === "mark" || teacher ? <MarkAttendance /> : <Overview />}
    </>
  );
}

function MarkAttendance() {
  const { user } = useAuth();
  const toast = useToast();
  const structure = useApi(() => api.academics.structure());
  const me = useApi(() => (user?.role === "TEACHER" ? api.staff.get(user.linkedIds![0]) : Promise.resolve(null)), [user?.role]);
  const sections = useMemo(() => {
    const all = structure.data?.sections ?? [];
    if (user?.role !== "TEACHER") return all;
    const mine = new Set(me.data?.assignments.map((a) => a.sectionId));
    return all.filter((s) => mine.has(s.id));
  }, [structure.data, me.data, user?.role]);
  const [sectionId, setSectionId] = useState("");
  const [date, setDate] = useState(todayIso());
  const [marks, setMarks] = useState<Record<string, AttendanceMark>>({});
  const [q, setQ] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (sectionId || !sections.length) return;
    const ct = me.data?.assignments.find((a) => a.responsibility === "CLASS_TEACHER")?.sectionId;
    setSectionId((sections.find((x) => x.id === ct && (x.strength ?? 0) > 0) ?? sections.find((x) => (x.strength ?? 0) > 0) ?? sections[0]).id);
  }, [sections, sectionId, me.data]);
  const roster = useApi(() => (sectionId ? api.attendance.roster(sectionId, date) : Promise.resolve({ rows: [], saved: false })), [sectionId, date]);
  useEffect(() => { if (roster.data) setMarks(Object.fromEntries(roster.data.rows.map((r) => [r.studentId, r.mark]))); }, [roster.data]);

  const rows = roster.data?.rows.filter((r) => r.fullName.toLowerCase().includes(q.toLowerCase())) ?? [];
  const counts = MARKS.map((m) => ({ ...m, n: Object.values(marks).filter((x) => x === m.v).length }));
  const total = roster.data?.rows.length ?? 0;
  const presentPct = total ? Math.round((100 * (counts[0].n + counts[2].n + counts[3].n * 0.5)) / total) : 0;
  const shiftDate = (n: number) => { const d = new Date(date); d.setDate(d.getDate() + n); setDate(d.toISOString().slice(0, 10)); };

  const save = async () => {
    setSaving(true);
    try {
      await api.attendance.save(sectionId, date, marks);
      toast({ kind: "success", title: "Attendance saved", description: `${counts[0].n} present · ${counts[1].n} absent. Parents see it in the app.` });
      roster.reload();
    } catch (e) {
      toast({ kind: "error", title: "Not saved", description: (e as Error).message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b p-4">
          <Select value={sectionId} onChange={(e) => setSectionId(e.target.value)} className="w-full sm:w-52" aria-label="Section">
            {sections.map((s) => <option key={s.id} value={s.id}>{s.label} · {s.strength ?? 0} students</option>)}
          </Select>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" onClick={() => shiftDate(-1)} aria-label="Previous day"><ChevronLeft className="h-4 w-4" /></Button>
            <Input type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} className="w-44" />
            <Button variant="outline" size="icon" onClick={() => shiftDate(1)} disabled={date >= todayIso()} aria-label="Next day"><ChevronRight className="h-4 w-4" /></Button>
          </div>
          <div className="min-w-[200px] flex-1"><Input icon={<Search className="h-4 w-4" />} placeholder="Find student…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <Button variant="secondary" onClick={() => setMarks(Object.fromEntries(Object.keys(marks).map((k) => [k, "P"])))}><CheckCheck className="h-4 w-4" /> All present</Button>
        </div>
        {roster.loading && !roster.data ? <div className="grid gap-3 p-4 sm:grid-cols-2">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-16" />)}</div> : (
          roster.data && !roster.data.rows.length ? <p className="p-10 text-center text-sm text-muted">No students in this class. Choose another class above.</p> :
          <ul className={cn("grid gap-2 p-4 sm:grid-cols-2", roster.loading && "opacity-60")}>
            {rows.map((r) => (
              <li key={r.studentId} className={cn("flex items-center gap-3 rounded-2xl border p-2.5 pl-3 transition", marks[r.studentId] === "A" && "border-danger/40 bg-danger-soft/50", marks[r.studentId] === "L" && "border-warning/40 bg-warning-soft/50")}>
                <span className="w-6 text-center text-xs font-bold text-subtle">{r.rollNumber}</span>
                <Avatar name={r.fullName} size={34} />
                <div className="min-w-0 flex-1">
                  <Link href={`/students/${r.studentId}`} className="block truncate text-sm font-semibold hover:text-primary">{r.fullName}</Link>
                  <p className={cn("text-[11px]", r.marked !== false && r.rate < 75 ? "font-semibold text-danger" : "text-subtle")}>{r.marked === false ? "No attendance yet" : <>{r.rate}% overall{r.rate < 75 && " · below 75%"}</>}</p>
                </div>
                <div className="flex gap-1" role="radiogroup" aria-label={`Attendance for ${r.fullName}`}>
                  {MARKS.map((m) => (
                    <button key={m.v} role="radio" aria-checked={marks[r.studentId] === m.v} title={m.label} onClick={() => setMarks({ ...marks, [r.studentId]: m.v })}
                      className={cn("h-8 w-8 rounded-lg text-xs font-bold transition", marks[r.studentId] === m.v ? m.cls + " shadow-sm" : "bg-surface-2 text-muted hover:text-fg")}>{m.v}</button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="space-y-4 xl:sticky xl:top-4 xl:self-start">
        <Card className="p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-subtle">{fmtDate(date, { weekday: "long", day: "numeric", month: "long" })}</p>
          <p className="mt-2 font-display text-4xl font-bold">{presentPct}%</p>
          <p className="text-sm text-muted">present · {total} students</p>
          <Progress value={presentPct} tone={presentPct >= 90 ? "success" : presentPct >= 75 ? "warning" : "danger"} className="mt-4" />
          <div className="mt-5 grid grid-cols-2 gap-2">
            {counts.map((c) => (
              <div key={c.v} className="rounded-xl bg-surface-2 px-3 py-2.5"><p className="text-[11px] text-muted">{c.label}</p><p className="font-display text-xl font-bold">{c.n}</p></div>
            ))}
          </div>
          <p className="mt-5 flex items-start gap-2 rounded-xl border p-3 text-xs text-muted"><BellRing className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> Parents see absences in the app. SMS alerts are not connected yet.</p>
          {roster.data?.saved && <p className="mt-3 rounded-xl bg-info-soft px-3 py-2 text-xs text-info">Attendance already recorded for this day — saving will update it.</p>}
          <Button className="mt-4 w-full" size="lg" onClick={save} loading={saving} disabled={!total}><Save className="h-4 w-4" /> Save attendance</Button>
        </Card>
      </div>
    </div>
  );
}

function Overview() {
  const o = useApi(() => api.attendance.overview());
  const d = o.data;
  if (!d) return <Skeleton className="h-96 rounded-2xl" />;
  const avg = d.bySection.reduce((a, s) => a + s.avg, 0) / d.bySection.length;
  return (
    <>
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard label="Today (school)" value={`${d.daily.at(-1)!.present}%`} icon={<UserCheck className="h-5 w-5" />} accent="success" />
        <StatCard label="Year average" value={`${avg.toFixed(1)}%`} icon={<ClipboardCheck className="h-5 w-5" />} />
        <StatCard label="Below 75%" value={d.below75.length} icon={<TriangleAlert className="h-5 w-5" />} accent="danger" hint="Students at risk of detention" />
        <StatCard label="Absent today" value={d.bySection.reduce((a, s) => a + (s.strength - s.today), 0)} icon={<UserX className="h-5 w-5" />} accent="warning" />
      </div>
      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Daily attendance" subtitle="Last 30 school days" action={<Legend items={[{ label: "Students", color: S(1) }, { label: "Staff", color: S(3) }]} />} />
          <div className="px-3 pb-4 pt-2"><TrendArea data={d.daily} x="date" yDomain={[85, 100]} format={(v) => `${v}%`} labelFormat={(l) => fmtDate(l, { day: "numeric", month: "short" })} series={[{ key: "present", label: "Students", color: S(1) }, { key: "staff", label: "Staff", color: S(3) }]} /></div>
        </Card>
        <Card>
          <CardHeader title="Section averages" subtitle="Year-to-date % present (lowest first)" />
          <div className="px-3 pb-4 pt-2"><Bars layout="vertical" height={260} data={[...d.bySection].sort((a, b) => a.avg - b.avg).slice(0, 8)} x="label" series={[{ key: "avg", label: "Average", color: S(1) }]} format={(v) => `${v}%`} barSize={14} /></div>
        </Card>
      </div>
      <Card className="mt-4">
        <CardHeader title="75% attendance watchlist" subtitle="Students who need follow-up with guardians" icon={<TriangleAlert className="h-4 w-4" />} />
        <div className="overflow-x-auto p-2"><table className="table-base">
          <thead><tr><th>Student</th><th>Class</th><th>Attendance</th><th>Guardian</th><th /></tr></thead>
          <tbody>{d.below75.slice(0, 12).map((s) => (
            <tr key={s.id}>
              <td><div className="flex items-center gap-2.5"><Avatar name={s.fullName} size={32} /><div><p className="font-medium">{s.fullName}</p><p className="text-xs text-subtle">{s.admissionNumber}</p></div></div></td>
              <td>{s.className}</td>
              <td className="w-48"><div className="flex items-center gap-2"><Progress value={s.attendancePct} tone="danger" className="h-1.5" /><span className="text-xs font-bold text-danger">{s.attendancePct}%</span></div></td>
              <td><p>{s.primaryGuardian?.name}</p><p className="text-xs text-subtle">{s.primaryGuardian?.phone}</p></td>
              <td className="text-right"><Button size="sm" variant="outline"><BellRing className="h-3.5 w-3.5" /> Notify</Button></td>
            </tr>
          ))}</tbody>
        </table></div>
      </Card>
    </>
  );
}

function MyAttendance() {
  const { user } = useAuth();
  const [kid, setKid] = useState(user?.linkedIds?.[0] ?? "");
  const p = useApi(() => api.students.get(kid), [kid]);
  const s = p.data;
  const months = useMemo(() => {
    if (!s) return [];
    const map = new Map<string, typeof s.attendanceDays>();
    for (const d of s.attendanceDays) { const k = d.date.slice(0, 7); map.set(k, [...(map.get(k) ?? []), d]); }
    return [...map.entries()].slice(-3);
  }, [s]);
  return (
    <>
      <PageHeader title="Attendance" subtitle={s ? `${s.fullName} · ${s.className}` : "…"}
        actions={(user?.linkedIds?.length ?? 0) > 1 && <Select value={kid} onChange={(e) => setKid(e.target.value)} className="w-56" aria-label="Child">{user!.linkedIds!.map((id) => <ChildOption key={id} id={id} />)}</Select>} />
      {!s ? <Skeleton className="h-96 rounded-2xl" /> : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-4 xl:grid-cols-4">
            <StatCard label="Overall" value={s.attendanceMarked === false ? "—" : `${s.attendancePct}%`} icon={<ClipboardCheck className="h-5 w-5" />} accent={s.attendanceMarked === false || s.attendancePct >= 75 ? "success" : "danger"} hint={s.attendanceMarked === false ? "Not marked yet this year" : s.attendancePct >= 75 ? "Meets the 75% requirement" : "Below the 75% requirement"} />
            <StatCard label="Present days" value={s.attendanceDays.filter((d) => d.mark === "P").length} icon={<UserCheck className="h-5 w-5" />} hint="Last 60 school days" />
            <StatCard label="Absent days" value={s.attendanceDays.filter((d) => d.mark === "A").length} icon={<UserX className="h-5 w-5" />} accent="danger" />
            <StatCard label="Late arrivals" value={s.attendanceDays.filter((d) => d.mark === "L").length} icon={<TriangleAlert className="h-5 w-5" />} accent="warning" />
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            {months.map(([m, days]) => {
              const first = new Date(m + "-01");
              const offset = (first.getDay() + 6) % 7;
              const dim = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
              const byDay = Object.fromEntries(days.map((d) => [Number(d.date.slice(8)), d.mark]));
              return (
                <Card key={m} className="p-5">
                  <p className="font-display font-semibold">{first.toLocaleString("en-IN", { month: "long", year: "numeric" })}</p>
                  <div className="mt-3 grid grid-cols-7 gap-1.5 text-center text-[10px] font-bold text-subtle">{["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <span key={i}>{d}</span>)}</div>
                  <div className="mt-1.5 grid grid-cols-7 gap-1.5">
                    {Array.from({ length: offset }).map((_, i) => <span key={"o" + i} />)}
                    {Array.from({ length: dim }).map((_, i) => {
                      const mk = byDay[i + 1];
                      return <span key={i} className={cn("grid aspect-square place-items-center rounded-lg text-xs font-semibold", mk === "P" ? "bg-success-soft text-success" : mk === "A" ? "bg-danger text-white" : mk === "L" ? "bg-warning-soft text-warning" : "text-subtle")}>{i + 1}</span>;
                    })}
                  </div>
                </Card>
              );
            })}
          </div>
          <div className="mt-4 flex flex-wrap gap-2"><Badge tone="success">P · Present</Badge><Badge tone="warning">L · Late</Badge><Badge tone="danger">A · Absent</Badge><Badge>Sunday / holiday</Badge></div>
        </>
      )}
    </>
  );
}

function ChildOption({ id }: { id: string }) {
  const p = useApi(() => api.students.get(id), [id]);
  return <option value={id}>{p.data?.fullName ?? "Loading…"}</option>;
}
