"use client";
import Link from "next/link";
import { useState } from "react";
import {
  BadgeIndianRupee, BookOpen, CalendarClock, ClipboardCheck, Clock, CreditCard, FileText, GraduationCap, Megaphone, NotebookPen,
  Receipt, TriangleAlert, Users, Wallet,
} from "lucide-react";
import { api } from "@/lib/api";
import { useApi, useAcademicYear } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import { cn, compactMoney, fmtDate, greeting, money, relativeDays, todayIso, todayWeekday } from "@/lib/utils";
import { Avatar, Badge, Button, Card, CardHeader, Progress, Skeleton, StatCard } from "@/components/ui";
import { Bars, Donut, Legend, Ring, S } from "@/components/charts";
import { BannerAction, WelcomeBanner } from "./AdminDashboard";
import { srs } from "@/lib/srs";

export const PERIODS = ["08:00", "08:45", "09:30", "10:30", "11:15", "12:00", "13:15"];
const TODAY_IDX = todayWeekday();

/* ================= TEACHER ================= */
export function TeacherDashboard() {
  const ay = useAcademicYear();
  const { user } = useAuth();
  const staffId = user?.linkedIds?.[0] ?? "st-004";
  const me = useApi(() => api.staff.get(staffId), [staffId]);
  const hw = useApi(() => api.homework.list());
  const exams = useApi(() => api.exams.list());
  const t = me.data;
  const today = t?.timetable.filter((s) => s.day === TODAY_IDX).sort((a, b) => a.period - b.period) ?? [];
  const mySections = new Set(t?.assignments.map((a) => a.sectionId));
  const myHw = hw.data?.filter((h) => h.assignedBy === staffId).slice(0, 5) ?? [];
  const open = [...(exams.data ?? [])].reverse().find((e) => e.status === "MARKS_ENTRY");

  return (
    <>
      <WelcomeBanner title={`${greeting()}, ${user?.name.split(" ")[0]} 👋`} subtitle={`You have ${today.length} ${today.length === 1 ? "class" : "classes"} today${t?.classTeacherOf ? ` and you are class teacher of ${t.classTeacherOf}` : ""}.`}
        actions={<>
          <BannerAction href="/attendance" icon={ClipboardCheck}>Take attendance</BannerAction>
          <BannerAction href="/examinations" icon={FileText}>Enter marks</BannerAction>
          <BannerAction href="/homework" icon={NotebookPen}>Assign homework</BannerAction>
        </>} />
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard label="Classes today" value={today.length} icon={<CalendarClock className="h-5 w-5" />} hint={`${t?.timetable.length ?? "–"} periods per week`} />
        <StatCard label="My sections" value={mySections.size || "–"} icon={<Users className="h-5 w-5" />} accent="violet" hint={t?.subjects.join(", ")} />
        <StatCard label="Homework to review" value={myHw.reduce((a, h) => a + h.submitted, 0)} icon={<NotebookPen className="h-5 w-5" />} accent="warning" hint="Submissions this week" />
        <StatCard label={open ? `${open.name} marks entered` : "Marks entry"} value={open ? (open.expected ? `${Math.round((100 * open.entered) / open.expected)}%` : "0%") : "–"} icon={<FileText className="h-5 w-5" />} accent="success" hint={open ? `School-wide · exam ends ${fmtDate(open.endDate)}` : "No exam open for marks"} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Today’s schedule" subtitle={fmtDate(todayIso(), { weekday: "long", day: "numeric", month: "short" })} action={<Link href="/timetable" className="text-xs font-semibold text-primary">Full timetable</Link>} />
          <div className="space-y-2.5 p-5">
            {!t && Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-16" />)}
            {today.map((s, i) => {
              const now = i === 1;
              return (
                <div key={i} className={cn("flex items-center gap-4 rounded-2xl border p-3.5 transition", now ? "border-primary/40 bg-primary-soft/60 shadow-glow" : "")}>
                  <div className="w-16 shrink-0 text-center"><p className="text-sm font-bold">{PERIODS[s.period]}</p><p className="text-[11px] text-subtle">P{s.period + 1}</p></div>
                  <div className="h-10 w-1 rounded-full" style={{ background: S((s.period % 8) + 1) }} />
                  <div className="min-w-0 flex-1"><p className="font-semibold">{s.subject}</p><p className="text-xs text-muted">{s.section}</p></div>
                  {now ? <Badge tone="primary" dot>In progress</Badge> : i < 1 ? <Badge tone="success">Done</Badge> : <Badge>Upcoming</Badge>}
                  <Link href="/attendance"><Button size="sm" variant={now ? "primary" : "outline"}>Attendance</Button></Link>
                </div>
              );
            })}
            {t && !today.length && <p className="py-8 text-center text-sm text-muted">No classes scheduled today.</p>}
          </div>
        </Card>
        <Card>
          <CardHeader title="Recent homework" subtitle="Submission progress" />
          <ul className="space-y-4 p-5">
            {myHw.map((h) => (
              <li key={h.id}>
                <div className="flex items-center justify-between gap-2 text-sm"><p className="truncate font-medium">{h.title}</p><span className="shrink-0 text-xs text-muted">{h.submitted}/{h.total}</span></div>
                <p className="mb-1.5 text-xs text-subtle">{h.section} · {h.subject} · due {relativeDays(h.dueDate)}</p>
                <Progress value={(100 * h.submitted) / h.total} tone={h.submitted / h.total > 0.8 ? "success" : "primary"} />
              </li>
            ))}
            {!hw.data && <Skeleton className="h-40" />}
          </ul>
        </Card>
      </div>
      <Card className="mt-4">
        <CardHeader title="My teaching assignments" subtitle={ay ? `AY ${ay}` : undefined} />
        <div className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-4">
          {t?.assignments.map((a) => (
            <div key={a.id} className="rounded-xl border p-4">
              <div className="flex items-center justify-between"><p className="font-semibold">{a.section}</p><Badge tone={a.responsibility === "CLASS_TEACHER" ? "violet" : "info"}>{a.responsibility === "CLASS_TEACHER" ? "Class teacher" : "Subject"}</Badge></div>
              <p className="mt-1 text-sm text-muted">{a.subject ?? "All subjects · roster & attendance"}</p>
            </div>
          ))}
        </div>
      </Card>
    </>
  );
}

/* ================= ACCOUNTANT ================= */
export function AccountantDashboard() {
  const ay = useAcademicYear();
  const f = useApi(() => api.fees.summary());
  const pays = useApi(() => api.fees.payments({ pageSize: 7 }));
  const dues = useApi(() => api.fees.invoices({ status: "OVERDUE", pageSize: 6 }));
  const d = f.data;
  return (
    <>
      <WelcomeBanner title="Accounts overview" subtitle={`Collections, dues and concessions${ay ? ` for AY ${ay}` : ""}.`} actions={<>
        <BannerAction href="/fees" icon={Wallet}>Collect fee</BannerAction>
        <BannerAction href="/reports" icon={FileText}>Fee reports</BannerAction>
      </>} />
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        {!d ? Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[150px] rounded-2xl" />) : <>
          <StatCard label="Collected today" value={money(d.today)} icon={<BadgeIndianRupee className="h-5 w-5" />} accent="success" />
          <StatCard label="Collected this year" value={compactMoney(d.collected)} icon={<Wallet className="h-5 w-5" />} hint={d.billed ? `${Math.round((100 * d.collected) / d.billed)}% of billed` : "No fees billed yet"} />
          <StatCard label="Overdue" value={compactMoney(d.overdue)} icon={<TriangleAlert className="h-5 w-5" />} accent="danger" hint={`${d.defaulters} students`} />
          <StatCard label="Concessions" value={compactMoney(d.concessions)} icon={<Receipt className="h-5 w-5" />} accent="violet" />
        </>}
      </div>
      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Monthly collection" subtitle="This academic year" />
          <div className="px-3 pb-4 pt-2">{d ? <Bars data={d.months} x="month" series={[{ key: "collected", label: "Collected", color: S(1) }]} format={compactMoney} barSize={40} /> : <Skeleton className="h-64" />}</div>
        </Card>
        <Card>
          <CardHeader title="Payment modes" subtitle="Share of amount collected" />
          {d && (
            <div className="p-5">
              <Donut height={190} format={money} data={d.modes.map((m, i) => ({ name: m.mode.replace("_", " "), value: m.amount, color: S(i + 1) }))}
                center={<div><p className="text-[11px] text-muted">Total</p><p className="font-display text-lg font-bold">{compactMoney(d.collected)}</p></div>} />
              <Legend className="mt-4 justify-center" items={d.modes.map((m, i) => ({ label: m.mode.replace("_", " "), color: S(i + 1), value: `${d.collected ? Math.round((100 * m.amount) / d.collected) : 0}%` }))} />
            </div>
          )}
        </Card>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Latest receipts" />
          <ul className="divide-y p-2">
            {pays.data?.items.map((p) => (
              <li key={p.id} className="flex items-center gap-3 px-3 py-2.5">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-success-soft text-success"><CreditCard className="h-4 w-4" /></span>
                <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{p.studentName}</p><p className="text-xs text-muted">{p.receiptNo} · {p.mode.replace("_", " ")} · {fmtDate(p.date)}</p></div>
                <p className="text-sm font-bold">{money(p.amount)}</p>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <CardHeader title="Highest overdue" action={<Link href="/fees" className="text-xs font-semibold text-primary">All dues</Link>} />
          <ul className="divide-y p-2">
            {dues.data?.items.map((i) => (
              <li key={i.id} className="flex items-center gap-3 px-3 py-2.5">
                <Avatar name={i.studentName} size={34} />
                <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{i.studentName}</p><p className="text-xs text-muted">{i.className} · {i.installment}</p></div>
                <p className="text-sm font-bold text-danger">{money(i.balance)}</p>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}

/* ================= PARENT / STUDENT ================= */
export function FamilyDashboard({ student }: { student?: boolean }) {
  const { user } = useAuth();
  const kids = user?.linkedIds ?? [];
  const [active, setActive] = useState(0);
  const id = kids[active];
  const p = useApi(() => api.students.get(id), [id]);
  const notices = useApi(() => api.notices.list());
  const k = p.data;
  const due = k?.invoices.reduce((a, i) => a + Math.max(0, i.amount - i.concession - i.paid), 0) ?? 0;
  const last = k?.results.at(-1);
  const att = k ? k.attendanceDays.filter((d) => d.mark !== "H") : [];
  const present = att.filter((d) => d.mark === "P" || d.mark === "L").length;
  const today = k?.timetable.filter((s) => s.day === TODAY_IDX).sort((a, b) => a.period - b.period) ?? [];

  return (
    <>
      <WelcomeBanner title={student ? `Hi ${user?.name.split(" ")[0]} 👋` : `Welcome, ${user?.name.split(" ")[0]}`}
        subtitle={student ? "Here’s your day — classes, homework and results." : "Your children’s attendance, progress, fees and school updates."}
        actions={<>
          <BannerAction href="/homework" icon={NotebookPen}>Homework</BannerAction>
          <BannerAction href="/examinations" icon={GraduationCap}>Report card</BannerAction>
          {!student && <BannerAction href="/fees" icon={CreditCard}>Fees &amp; receipts</BannerAction>}
        </>} />

      {!student && kids.length > 1 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {kids.map((kid, i) => (
            <button key={kid} onClick={() => setActive(i)} className={cn("flex items-center gap-2.5 rounded-2xl border px-3 py-2 text-left transition", i === active ? "border-primary bg-primary-soft shadow-glow" : "bg-surface hover:border-primary/40")}>
              <ChildName id={kid} active={i === active} />
            </button>
          ))}
        </div>
      )}

      {!k ? <Skeleton className="h-40 rounded-2xl" /> : (
        <Card className="mb-4 p-5">
          <div className="flex flex-col gap-5 md:flex-row md:items-center">
            <Avatar name={k.fullName} size={72} />
            <div className="flex-1">
              <h2 className="font-display text-xl font-bold">{k.fullName}</h2>
              <p className="text-sm text-muted">{k.className} · Roll no. {k.enrollment?.rollNumber} · {k.admissionNumber}</p>
              <div className="mt-2 flex flex-wrap gap-2"><Badge tone="success" dot>Active</Badge>{k.bloodGroup && k.bloodGroup !== "—" && <Badge tone="info">Blood group {k.bloodGroup}</Badge>}</div>
            </div>
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-2xl bg-surface-2 px-4 py-3"><p className="text-[11px] text-muted">Attendance</p><p className="font-display text-xl font-bold">{k.attendanceMarked === false ? "—" : `${k.attendancePct}%`}</p></div>
              <div className="rounded-2xl bg-surface-2 px-4 py-3"><p className="text-[11px] text-muted">Last exam</p><p className="font-display text-xl font-bold">{last ? `${last.pct}%` : "—"}</p></div>
              <div className="rounded-2xl bg-surface-2 px-4 py-3"><p className="text-[11px] text-muted">Fees due</p><p className={cn("font-display text-xl font-bold", due > 0 && "text-danger")}>{due ? compactMoney(due) : "Nil"}</p></div>
            </div>
          </div>
        </Card>
      )}

      <div className="grid gap-4 xl:grid-cols-3">
        <Card>
          <CardHeader title="Attendance" subtitle="Last 60 school days" icon={<ClipboardCheck className="h-4 w-4" />} />
          {k && (
            <div className="p-5">
              <div className="flex items-center gap-5">
                <Ring value={(100 * present) / Math.max(1, att.length)} size={110} color={k.attendancePct >= 75 ? "rgb(var(--success))" : "rgb(var(--danger))"}>
                  <div><p className="font-display text-xl font-bold">{att.length ? `${Math.round((100 * present) / att.length)}%` : "—"}</p><p className="text-[10px] text-muted">present</p></div>
                </Ring>
                <div className="space-y-1.5 text-sm">
                  <p><b>{present}</b> <span className="text-muted">days present</span></p>
                  <p><b>{att.filter((d) => d.mark === "A").length}</b> <span className="text-muted">days absent</span></p>
                  <p><b>{att.filter((d) => d.mark === "L").length}</b> <span className="text-muted">late arrivals</span></p>
                </div>
              </div>
              <div className="mt-5 grid grid-cols-[repeat(20,minmax(0,1fr))] gap-1">
                {k.attendanceDays.slice(-60).map((d) => (
                  <span key={d.date} title={`${fmtDate(d.date)} · ${d.mark}`} className={cn("aspect-square rounded-[3px]", d.mark === "P" ? "bg-success/80" : d.mark === "L" ? "bg-warning/80" : d.mark === "A" ? "bg-danger/80" : "bg-surface-2")} />
                ))}
              </div>
              <Legend className="mt-3" items={[{ label: "Present", color: "rgb(var(--success))" }, { label: "Late", color: "rgb(var(--warning))" }, { label: "Absent", color: "rgb(var(--danger))" }]} />
            </div>
          )}
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader title="Academic progress" subtitle={last ? `${last.exam.name} · ${last.total}/${last.max}` : "No published results yet"} icon={<GraduationCap className="h-4 w-4" />}
            action={<Link href="/examinations" className="text-xs font-semibold text-primary">Report card</Link>} />
          <div className="px-3 pb-4 pt-2">
            {last ? <Bars data={last.subjects.map((s) => ({ subject: s.subject, score: Math.round((100 * (s.obtained ?? 0)) / s.max) }))} x="subject" series={[{ key: "score", label: "Score %", color: S(1) }]} format={(v) => `${v}%`} barSize={32} />
              : <p className="py-16 text-center text-sm text-muted">Results will appear once published.</p>}
          </div>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card>
          <CardHeader title="Today’s classes" icon={<Clock className="h-4 w-4" />} />
          <ul className="space-y-2 p-4">
            {today.map((s) => (
              <li key={s.period} className="flex items-center gap-3 rounded-xl border px-3 py-2.5">
                <span className="w-12 text-xs font-bold text-muted">{PERIODS[s.period]}</span>
                <span className="h-7 w-1 rounded-full" style={{ background: S((s.period % 8) + 1) }} />
                <div className="min-w-0"><p className="text-sm font-medium">{s.subject}</p><p className="truncate text-xs text-subtle">{s.teacher}</p></div>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <CardHeader title="Homework" icon={<BookOpen className="h-4 w-4" />} action={<Link href="/homework" className="text-xs font-semibold text-primary">All</Link>} />
          <ul className="space-y-2 p-4">
            {k?.homework.slice(0, 4).map((h) => (
              <li key={h.id} className="rounded-xl border px-3 py-2.5">
                <div className="flex items-center justify-between gap-2"><p className="truncate text-sm font-medium">{h.title}</p><Badge tone={h.dueDate < todayIso() ? "neutral" : "warning"}>{relativeDays(h.dueDate)}</Badge></div>
                <p className="text-xs text-subtle">{h.subject}</p>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <CardHeader title={student ? "Notices" : "Fees & notices"} icon={<Megaphone className="h-4 w-4" />} />
          <div className="p-4">
            {!student && k && due > 0 && (
              <div className="mb-3 rounded-2xl bg-gradient-to-br from-danger/10 to-warning/10 p-4">
                <p className="text-xs text-muted">Outstanding</p>
                <p className="font-display text-2xl font-bold">{money(due)}</p>
                <p className="mt-1 text-xs text-muted">Please pay at the school office.</p>
                <Link href="/fees"><Button size="sm" variant="outline" className="mt-2">See details</Button></Link>
              </div>
            )}
            <ul className="space-y-2">
              {notices.data?.filter((n) => n.audience.includes("ALL") || n.audience.includes(student ? "STUDENTS" : "PARENTS")).slice(0, 3).map((n) => (
                <li key={n.id} className="rounded-xl border px-3 py-2.5"><p className="text-sm font-medium">{n.title}</p><p className="text-xs text-subtle">{fmtDate(n.date)}</p></li>
              ))}
            </ul>
          </div>
        </Card>
      </div>
    </>
  );
}

function ChildName({ id, active }: { id: string; active: boolean }) {
  const p = useApi(() => api.students.get(id), [id]);
  if (!p.data) return <Skeleton className="h-9 w-36" />;
  return (
    <>
      <Avatar name={p.data.fullName} size={34} />
      <div><p className={cn("text-sm font-semibold", active && "text-primary")}>{p.data.fullName}</p><p className="text-xs text-muted">{p.data.className}</p></div>
    </>
  );
}



/* ================= OFFICE STAFF ================= */
export function OfficeDashboard() {
  const { user } = useAuth();
  const stu = useApi(() => api.students.list({ pageSize: 1 }));
  const adm = useApi(() => api.admissions.list());
  const docs = useApi(() => srs.docRequests().catch(() => []));
  const notices = useApi(() => api.notices.list());
  const enquiries = adm.data?.filter((a) => a.stage === "INQUIRY" || (a.source === "WEBSITE" && a.stage === "APPLICATION")) ?? [];
  const openDocs = docs.data?.filter((d) => ["SUBMITTED", "VERIFICATION", "NEEDS_INFO", "APPROVED", "AWAITING_CLEARANCE"].includes(d.status)) ?? [];
  return (
    <>
      <WelcomeBanner title={`${greeting()}, ${user?.name.split(" ")[0]} 👋`} subtitle="Admissions, student records, certificates and the library." actions={<>
        <BannerAction href="/admissions" icon={GraduationCap}>Admissions</BannerAction>
        <BannerAction href="/students" icon={Users}>Students</BannerAction>
        <BannerAction href="/documents" icon={FileText}>Certificates</BannerAction>
        <BannerAction href="/library" icon={BookOpen}>Library</BannerAction>
      </>} />
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-3">
        <StatCard label="Active students" value={stu.data ? stu.data.total.toLocaleString("en-IN") : "–"} icon={<Users className="h-5 w-5" />} />
        <StatCard label="New admission enquiries" value={adm.data ? enquiries.length : "–"} icon={<GraduationCap className="h-5 w-5" />} accent="violet" hint="Waiting for a call back" />
        <StatCard label="Certificate requests open" value={docs.data ? openDocs.length : "–"} icon={<FileText className="h-5 w-5" />} accent="warning" />
      </div>
      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="New enquiries" action={<Link href="/admissions" className="text-xs font-semibold text-primary">Open</Link>} />
          <ul className="divide-y px-2 pb-2">
            {!adm.data ? <Skeleton className="m-3 h-32" /> : !enquiries.length ? <li className="p-6 text-center text-sm text-muted">No new enquiries.</li>
              : enquiries.slice(0, 6).map((a) => <li key={a.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm"><span><b>{a.applicantName}</b> · {a.gradeApplied}</span><span className="text-xs text-muted">{a.guardianName}</span></li>)}
          </ul>
        </Card>
        <Card>
          <CardHeader title="Latest notices" action={<Link href="/communication" className="text-xs font-semibold text-primary">All notices</Link>} />
          <ul className="divide-y px-2 pb-2">
            {!notices.data ? <Skeleton className="m-3 h-32" /> : !notices.data.length ? <li className="p-6 text-center text-sm text-muted">No notices yet.</li>
              : [...notices.data].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6).map((n) => <li key={n.id} className="px-3 py-2.5 text-sm"><p className="font-medium">{n.title}</p><p className="text-xs text-muted">{fmtDate(n.date)} · {n.author}</p></li>)}
          </ul>
        </Card>
      </div>
    </>
  );
}
