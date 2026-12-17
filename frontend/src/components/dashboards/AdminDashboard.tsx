"use client";
import Link from "next/link";
import {
  ArrowRight, BadgeIndianRupee, CalendarDays, CheckCircle2, ClipboardCheck, GraduationCap, Megaphone, UserPlus, Users, Wallet, XCircle,
} from "lucide-react";
import { api } from "@/lib/api";
import { useApi, useAcademicYear } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import { compactMoney, fmtDate, fmtTime, greeting, longToday, num, relativeDays, todayIso } from "@/lib/utils";
import { Badge, Button, Card, CardHeader, Skeleton, StatCard } from "@/components/ui";
import { Bars, Legend, Ring, S, TrendArea } from "@/components/charts";
import { useToast } from "@/components/ui/toast";

const kindTone = { HOLIDAY: "success", EXAM: "danger", EVENT: "primary", MEETING: "violet", DEADLINE: "warning" } as const;

export function WelcomeBanner({ title, subtitle, actions }: { title: string; subtitle: string; actions?: React.ReactNode }) {
  return (
    <div className="relative mb-6 overflow-hidden rounded-3xl bg-gradient-to-br from-[#0e1d3a] via-[#16316a] to-[#3b5bdb] p-6 text-white shadow-lift sm:p-8">
      <div className="grid-bg absolute inset-0 opacity-50" />
      <div className="absolute -right-16 -top-24 h-72 w-72 rounded-full bg-sky-400/25 blur-3xl" />
      <div className="absolute -bottom-24 right-40 h-56 w-56 rounded-full bg-emerald-400/20 blur-3xl" />
      <div className="relative flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-white/60"><CalendarDays className="h-3.5 w-3.5" /> {longToday()}</p>
          <h1 className="mt-2 font-display text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
          <p className="mt-1.5 max-w-xl text-sm text-white/70">{subtitle}</p>
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    </div>
  );
}
export const BannerAction = ({ href, icon: I, children }: { href: string; icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) => (
  <Link href={href} className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-3.5 py-2 text-sm font-semibold backdrop-blur transition hover:bg-white/20">
    <I className="h-4 w-4" /> {children}
  </Link>
);

const pctOf = (a: number, b: number) => (b ? Math.round((100 * a) / b) : 0);

export function AdminDashboard({ principal }: { principal?: boolean }) {
  const ay = useAcademicYear();
  const { user } = useAuth();
  const toast = useToast();
  const sum = useApi(() => api.dashboard.summary());
  const fees = useApi(() => api.fees.summary());
  const approvals = useApi(() => api.approvals.list());
  const events = useApi(() => api.calendar.events());
  const audit = useApi(() => api.audit.list());
  const d = sum.data, f = fees.data;
  const pending = approvals.data?.filter((a) => a.status === "PENDING") ?? [];

  const decide = async (id: string, decision: "APPROVED" | "REJECTED") => {
    try {
      await api.approvals.decide(id, decision);
      toast({ kind: decision === "APPROVED" ? "success" : "info", title: decision === "APPROVED" ? "Request approved" : "Request rejected" });
      approvals.reload();
    } catch (e) {
      toast({ kind: "error", title: "Not saved", description: (e as Error).message });
    }
  };

  return (
    <>
      <WelcomeBanner
        title={`${greeting()}, ${user?.name.split(" ").slice(principal ? 1 : 0, principal ? 2 : 1).join(" ")} 👋`}
        subtitle={principal ? "Here is how the school is doing today — academics, attendance, finances and approvals at a glance." : "Everything happening across the school today, in one place."}
        actions={<>
          <BannerAction href="/admissions" icon={UserPlus}>New admission</BannerAction>
          <BannerAction href="/attendance" icon={ClipboardCheck}>Attendance</BannerAction>
          <BannerAction href="/fees" icon={Wallet}>Collect fee</BannerAction>
          <BannerAction href="/communication" icon={Megaphone}>Post notice</BannerAction>
        </>}
      />

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        {!d || !f ? Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[150px] rounded-2xl" />) : <>
          <StatCard label="Active students" value={num(d.students)} icon={<GraduationCap className="h-5 w-5" />} hint={`${num(d.boys)} boys · ${num(d.girls)} girls · ${d.sections} sections`} />
          <StatCard label="Attendance today" value={d.attendanceToday == null ? "Not marked" : `${d.attendanceToday}%`} icon={<ClipboardCheck className="h-5 w-5" />} accent="success" hint={d.attendanceToday == null ? "No class has marked attendance yet today" : d.staffAttendanceToday ? `Staff ${d.staffAttendanceToday}% present` : "Students present"} />
          <StatCard label="Fees collected (AY)" value={compactMoney(f.collected)} icon={<BadgeIndianRupee className="h-5 w-5" />} accent="info" hint={f.billed ? `${pctOf(f.collected, f.billed)}% of ${compactMoney(f.billed)} billed` : "No fees billed yet"} />
          <StatCard label="Teaching staff" value={d.teachers} icon={<Users className="h-5 w-5" />} accent="violet" hint={`${d.staff} total staff${d.staffOnLeaveToday ? ` · ${d.staffOnLeaveToday} on leave today` : ""}`} />
        </>}
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Attendance trend" subtitle="Last 30 school days · daily % present" action={<Legend items={[{ label: "Students", color: S(1) }, { label: "Staff", color: S(3) }]} />} />
          <div className="px-3 pb-4 pt-2">
            {d && !d.daily.length ? <p className="grid h-[260px] place-items-center text-sm text-muted">The chart fills in as teachers mark attendance.</p>
              : d ? <TrendArea data={d.daily} x="date" yDomain={[Math.max(0, Math.floor(Math.min(...d.daily.map((x) => Math.min(x.present, x.staff || 100))) / 10) * 10 - 10), 100]} format={(v) => `${v}%`} labelFormat={(l) => fmtDate(l, { day: "numeric", month: "short" })}
              series={[{ key: "present", label: "Students", color: S(1) }, { key: "staff", label: "Staff", color: S(3) }]} /> : <Skeleton className="h-[260px]" />}
          </div>
        </Card>
        <Card>
          <CardHeader title="Fee collection" subtitle={ay ? `Academic year ${ay}` : undefined} action={<Link href="/fees" className="text-xs font-semibold text-primary">Details</Link>} />
          {f ? (
            <div className="p-5">
              <div className="flex items-center gap-5">
                <Ring value={pctOf(f.collected, f.billed)} size={124} color={S(1)}>
                  <div><p className="font-display text-2xl font-bold">{f.billed ? `${pctOf(f.collected, f.billed)}%` : "—"}</p><p className="text-[11px] text-muted">collected</p></div>
                </Ring>
                <div className="space-y-3 text-sm">
                  <div><p className="text-xs text-muted">Collected</p><p className="font-display text-lg font-bold">{compactMoney(f.collected)}</p></div>
                  <div><p className="text-xs text-muted">Overdue</p><p className="font-display text-lg font-bold text-danger">{compactMoney(f.overdue)}</p></div>
                </div>
              </div>
              <div className="mt-5 grid grid-cols-3 gap-2 text-center">
                {[["Today", compactMoney(f.today)], ["Concessions", compactMoney(f.concessions)], ["Defaulters", f.defaulters]].map(([l, v]) => (
                  <div key={String(l)} className="rounded-xl bg-surface-2 px-2 py-2.5"><p className="text-[11px] text-muted">{l}</p><p className="mt-0.5 text-sm font-bold">{v}</p></div>
                ))}
              </div>
            </div>
          ) : <Skeleton className="m-5 h-48" />}
        </Card>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Class-wise strength" subtitle="Active students by class"
            action={<Legend items={[{ label: "Boys", color: S(1) }, { label: "Girls", color: S(5) }]} />} />
          <div className="px-3 pb-4 pt-2">
            {d ? <Bars data={d.gradeStrength} x="grade" stacked series={[{ key: "boys", label: "Boys", color: S(1) }, { key: "girls", label: "Girls", color: S(5) }]} /> : <Skeleton className="h-[260px]" />}
          </div>
        </Card>
        <Card className="flex flex-col">
          <CardHeader title="Pending approvals" subtitle={`${pending.length} waiting for you`} action={<Link href="/approvals" className="text-xs font-semibold text-primary">View all</Link>} />
          <ul className="flex-1 space-y-2 p-4">
            {pending.slice(0, 4).map((a) => (
              <li key={a.id} className="rounded-xl border p-3 transition hover:border-primary/30">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-medium leading-snug">{a.title}</p>
                  {a.priority === "HIGH" && <Badge tone="danger">High</Badge>}
                </div>
                <p className="mt-1 line-clamp-1 text-xs text-muted">{a.details}</p>
                <div className="mt-2.5 flex gap-2">
                  <Button size="sm" variant="success" onClick={() => decide(a.id, "APPROVED")}><CheckCircle2 className="h-3.5 w-3.5" /> Approve</Button>
                  <Button size="sm" variant="outline" onClick={() => decide(a.id, "REJECTED")}><XCircle className="h-3.5 w-3.5" /> Reject</Button>
                </div>
              </li>
            ))}
            {approvals.data && !pending.length && <li className="py-10 text-center text-sm text-muted">All caught up 🎉</li>}
            {!approvals.data && Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-24" />)}
          </ul>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Upcoming" subtitle="Events, exams, holidays & deadlines" action={<Link href="/calendar" className="text-xs font-semibold text-primary">Calendar</Link>} />
          <ul className="divide-y p-2">
            {events.data?.filter((e) => (e.endDate ?? e.date) >= todayIso()).sort((a, b) => (a.date < b.date ? -1 : 1)).slice(0, 6).map((e) => {
              const dt = new Date(e.date + "T00:00:00");
              return (
                <li key={e.id} className="flex items-center gap-4 px-3 py-3">
                  <div className="w-12 shrink-0 rounded-xl border bg-surface-2 py-1.5 text-center">
                    <p className="text-[10px] font-bold uppercase text-primary">{dt.toLocaleString("en", { month: "short" })}</p>
                    <p className="font-display text-lg font-bold leading-none">{dt.getDate()}</p>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{e.title}</p>
                    <p className="text-xs text-muted">{e.endDate ? `${fmtDate(e.date, { day: "numeric", month: "short" })} – ${fmtDate(e.endDate, { day: "numeric", month: "short" })}` : relativeDays(e.date)}</p>
                  </div>
                  <Badge tone={kindTone[e.kind]}>{e.kind.toLowerCase()}</Badge>
                </li>
              );
            })}
          </ul>
        </Card>
        <Card>
          <CardHeader title="Recent activity" subtitle="From the audit log" action={<Link href="/audit" className="flex items-center gap-1 text-xs font-semibold text-primary">Audit log <ArrowRight className="h-3 w-3" /></Link>} />
          <ol className="relative p-5">
            <span className="absolute bottom-8 left-[27px] top-8 w-px bg-border" />
            {audit.data?.slice(0, 6).map((a) => (
              <li key={a.id} className="relative flex gap-4 pb-4 last:pb-0">
                <span className="relative z-[1] mt-1 h-[9px] w-[9px] shrink-0 rounded-full bg-primary ring-4 ring-surface" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm">{a.summary}</p>
                  <p className="mt-0.5 text-xs text-subtle">{a.actor} · {fmtDate(a.at.slice(0, 10), { day: "numeric", month: "short" })}, {fmtTime(a.at)}</p>
                </div>
              </li>
            ))}
          </ol>
        </Card>
      </div>
    </>
  );
}
