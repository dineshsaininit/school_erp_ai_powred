"use client";
import { useState } from "react";
import { BadgePercent, BarChart3, BookOpenCheck, CalendarCheck2, ClipboardList, Download, FileSpreadsheet, FileText, IndianRupee, Loader2, Users, Wallet } from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import { cn, compactMoney, downloadCsv, todayIso } from "@/lib/utils";
import { Badge, Card, CardHeader, PageHeader, Segmented, Skeleton } from "@/components/ui";
import { Bars, Donut, Legend, S } from "@/components/charts";
import { useToast } from "@/components/ui/toast";

const foundational = (g: string) => { const n = g.toLowerCase(); if (/nursery|kg|kindergarten/.test(n)) return true; const m = n.match(/(\d+)/); return !!m && Number(m[1]) <= 2; };
type Structure = Awaited<ReturnType<typeof api.academics.structure>>;
type ExamRow = Awaited<ReturnType<typeof api.exams.list>>[number];
/** The most recent exam with results (published first, else open for marks). */
const latestExam = (l: ExamRow[]) => [...l].reverse().find((e) => e.status === "PUBLISHED") ?? [...l].reverse().find((e) => e.status === "MARKS_ENTRY");
/** Classes that take marks (Class 3 upward) and have students, highest class first. */
const marksSections = (st: Structure) => {
  const g = new Map(st.grades.map((x) => [x.id, x]));
  return st.sections.filter((x) => (x.strength ?? 0) > 0 && !foundational(g.get(x.gradeId)?.name ?? x.label))
    .sort((a, b) => (g.get(b.gradeId)?.displayOrder ?? 0) - (g.get(a.gradeId)?.displayOrder ?? 0) || a.label.localeCompare(b.label));
};

type Rep = { id: string; title: string; desc: string; icon: typeof Users; tone: string; roles?: string[]; run: () => Promise<Record<string, unknown>[]> };

const REPORTS: Rep[] = [
  { id: "att", title: "Attendance report", desc: "Section-wise average & today’s count", icon: CalendarCheck2, tone: "bg-success-soft text-success", run: async () => (await api.attendance.overview()).bySection.map((s) => ({ section: s.label, strength: s.strength, present_today: s.today, ytd_avg: s.avg, below_75: s.below75 })) },
  { id: "75", title: "75% attendance list", desc: "Students below the eligibility threshold", icon: ClipboardList, tone: "bg-danger-soft text-danger", run: async () => (await api.attendance.overview()).below75.map((s) => ({ adm: s.admissionNumber, name: s.fullName, class: s.className, attendance: s.attendancePct, guardian: s.primaryGuardian?.name, phone: s.primaryGuardian?.phone })) },
  { id: "fee", title: "Fee collection report", desc: "Receipts with mode and collector", icon: IndianRupee, tone: "bg-primary-soft text-primary", run: async () => (await api.fees.payments({ pageSize: 10000 })).items.map((p) => ({ receipt: p.receiptNo, date: p.date, student: p.studentName, class: p.className, amount: p.amount, mode: p.mode, reference: p.reference ?? "" })) },
  { id: "pending", title: "Year-wise pending fees", desc: "Outstanding balance per installment", icon: Wallet, tone: "bg-warning-soft text-warning", run: async () => (await api.fees.invoices({ pageSize: 10000 })).items.filter((i) => i.balance > 0).map((i) => ({ adm: i.admissionNumber, student: i.studentName, class: i.className, installment: i.installment, due: i.dueDate, balance: i.balance, status: i.status })) },
  { id: "conc", title: "Concession report", desc: "Concessions granted by student", icon: BadgePercent, tone: "bg-violet-500/10 text-violet-600 dark:text-violet-300", run: async () => (await api.fees.invoices({ pageSize: 10000 })).items.filter((i) => i.concession > 0).map((i) => ({ student: i.studentName, class: i.className, installment: i.installment, concession: i.concession })) },
  { id: "marks", title: "Class-wise marks", desc: "Latest exam merit list for every class", icon: BookOpenCheck, tone: "bg-info-soft text-info", run: async () => {
    const [exams, st] = await Promise.all([api.exams.list(), api.academics.structure()]);
    const ex = latestExam(exams);
    if (!ex) return [];
    const out: Record<string, unknown>[] = [];
    for (const sec of marksSections(st)) {
      const r = await api.exams.results(ex.id, sec.id).catch(() => null);
      r?.rows.filter((x) => Object.values(x.bySub).some((v) => v != null)).forEach((x) => out.push({ exam: ex.name, class: sec.label, rank: x.rank, roll: x.rollNumber, name: x.fullName, total: x.total, max: x.max, percent: x.pct }));
    }
    return out;
  } },
  { id: "roll", title: "Students roll call / register", desc: "Complete student register", icon: Users, tone: "bg-success-soft text-success", run: async () => (await api.students.list({ pageSize: 10000 })).items.map((s) => ({ adm: s.admissionNumber, name: s.fullName, class: s.className, roll: s.enrollment?.rollNumber, gender: s.gender, dob: s.dateOfBirth, category: s.category, guardian: s.primaryGuardian?.name, phone: s.primaryGuardian?.phone })) },
  { id: "salary", title: "Salary report", desc: "Monthly gross by staff member", icon: FileSpreadsheet, tone: "bg-primary-soft text-primary", roles: ["SCHOOL_ADMIN", "PRINCIPAL", "ACCOUNTANT"], run: async () => (await api.staff.list()).map((s) => ({ code: s.staffCode, name: s.fullName, designation: s.designation, department: s.department, type: s.employmentType, monthly_gross: s.monthlySalary })) },
];

export default function ReportsPage() {
  const toast = useToast();
  const { user } = useAuth();
  const [busy, setBusy] = useState<string | null>(null);
  const [view, setView] = useState<"analytics" | "library">("analytics");
  const dash = useApi(() => api.dashboard.summary());
  const fees = useApi(() => api.fees.summary());
  const att = useApi(() => api.attendance.overview());
  const exs = useApi(() => api.exams.list());
  const st = useApi(() => api.academics.structure());
  const exam = exs.data ? latestExam(exs.data) : undefined;
  const sec = st.data ? marksSections(st.data)[0] : undefined;
  const res = useApi(() => (exam && sec ? api.exams.results(exam.id, sec.id).catch(() => null) : Promise.resolve(null)), [exam?.id, sec?.id]);
  const resReady = exs.data && st.data && !res.loading;
  const hasMarks = !!res.data?.rows.some((x) => Object.values(x.bySub).some((v) => v != null));

  const run = async (r: Rep) => {
    setBusy(r.id);
    try {
      const rows = await r.run();
      if (!rows.length) { toast({ kind: "info", title: `${r.title}: nothing to download yet`, description: "There is no data for this report yet." }); return; }
      downloadCsv(`${r.id}-report-${todayIso()}.csv`, rows);
      toast({ kind: "success", title: `${r.title} downloaded`, description: `${rows.length.toLocaleString("en-IN")} rows · CSV (opens in Excel)` });
    } catch (e) {
      toast({ kind: "error", title: "Could not make the report", description: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHeader title="Reports & Analytics" subtitle="School-wide insights and downloadable registers"
        actions={<Segmented value={view} onChange={setView} items={[{ value: "analytics", label: "Analytics" }, { value: "library", label: "Report library" }]} />} />
      {view === "library" ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {REPORTS.filter((r) => !r.roles || r.roles.includes(user!.role)).map((r) => (
            <Card key={r.id} hover className="flex flex-col p-5">
              <span className={cn("grid h-11 w-11 place-items-center rounded-xl", r.tone)}><r.icon className="h-5 w-5" /></span>
              <p className="mt-4 font-semibold">{r.title}</p>
              <p className="mt-1 flex-1 text-sm text-muted">{r.desc}</p>
              <div className="mt-4 flex gap-2">
                <button onClick={() => run(r)} disabled={busy === r.id} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition hover:border-primary hover:text-primary disabled:opacity-60">
                  {busy === r.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />} Excel / CSV
                </button>
                <button onClick={() => window.print()} className="inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition hover:border-primary hover:text-primary"><FileText className="h-3.5 w-3.5" /> PDF</button>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <>
          <div className="grid gap-4 xl:grid-cols-3">
            <Card>
              <CardHeader title="Gender ratio" subtitle="Active students" />
              {dash.data ? (
                <div className="p-5">
                  <Donut height={190} data={[{ name: "Boys", value: dash.data.boys, color: S(1) }, { name: "Girls", value: dash.data.girls, color: S(5) }]} center={<div><p className="font-display text-2xl font-bold">{dash.data.students}</p><p className="text-[11px] text-muted">students</p></div>} />
                  <Legend className="mt-4 justify-center" items={[{ label: "Boys", color: S(1), value: dash.data.boys }, { label: "Girls", color: S(5), value: dash.data.girls }]} />
                </div>
              ) : <Skeleton className="m-5 h-56" />}
            </Card>
            <Card className="xl:col-span-2">
              <CardHeader title="Enrollment by grade" action={<Legend items={[{ label: "Boys", color: S(1) }, { label: "Girls", color: S(5) }]} />} />
              <div className="px-3 pb-4 pt-2">{dash.data ? <Bars data={dash.data.gradeStrength} x="grade" stacked series={[{ key: "boys", label: "Boys", color: S(1) }, { key: "girls", label: "Girls", color: S(5) }]} height={250} /> : <Skeleton className="h-64" />}</div>
            </Card>
          </div>
          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader title="Fee collection rate by class" subtitle="% of billed amount collected" />
              <div className="px-3 pb-4 pt-2">{fees.data && !fees.data.billed ? <p className="grid h-[250px] place-items-center text-sm text-muted">No fees billed yet.</p> : fees.data ? <Bars data={fees.data.byGrade.filter((g) => g.billed > 0).map((g) => ({ grade: g.grade, rate: +((100 * g.collected) / g.billed).toFixed(1) }))} x="grade" series={[{ key: "rate", label: "Collected", color: S(3) }]} format={(v) => `${v}%`} height={250} /> : <Skeleton className="h-64" />}</div>
            </Card>
            <Card>
              <CardHeader title="Attendance by section" subtitle="Year-to-date average of classes where attendance is marked" />
              <div className="px-3 pb-4 pt-2">{att.data && !att.data.bySection.some((s) => s.marked !== 0 && s.strength > 0) ? <p className="grid h-[250px] place-items-center text-sm text-muted">No attendance marked yet.</p> : att.data ? <Bars data={att.data.bySection.filter((s) => s.marked !== 0 && s.strength > 0).map((s) => ({ s: s.label.replace("Class ", "").replace(" - ", ""), avg: s.avg }))} x="s" series={[{ key: "avg", label: "Average", color: S(1) }]} format={(v) => `${v}%`} height={250} /> : <Skeleton className="h-64" />}</div>
            </Card>
          </div>
          <div className="mt-4 grid gap-4 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title={exam && sec ? `${sec.label} · ${exam.name}` : "Latest exam results"} subtitle="Subject-wise average %" action={sec && /\b10\b/.test(sec.label) ? <Badge tone="primary">Board class</Badge> : undefined} />
              <div className="px-3 pb-4 pt-2">{resReady && !hasMarks ? <p className="grid h-[240px] place-items-center text-sm text-muted">No exam marks yet.</p> : res.data ? <Bars data={res.data.subjectAvg} x="subject" series={[{ key: "avg", label: "Average", color: S(7) }]} format={(v) => `${v}%`} height={240} barSize={36} /> : <Skeleton className="h-60" />}</div>
            </Card>
            <Card className="p-5">
              <h3 className="font-display font-semibold">Key indicators</h3>
              <ul className="mt-4 space-y-3">
                {[
                  [BarChart3, "Student–teacher ratio", dash.data ? (dash.data.teachers ? `${Math.round(dash.data.students / dash.data.teachers)} : 1` : "—") : "…"],
                  [IndianRupee, "Avg. fee per student", fees.data && dash.data ? (fees.data.billed && dash.data.students ? compactMoney(Math.round(fees.data.billed / dash.data.students)) : "—") : "…"],
                  [CalendarCheck2, "Students below 75%", att.data ? att.data.below75.length : "…"],
                  [Wallet, "Digital payment share", fees.data ? (fees.data.collected ? `${Math.round((100 * fees.data.modes.filter((m) => !["CASH", "CHEQUE"].includes(m.mode)).reduce((a, m) => a + m.amount, 0)) / fees.data.collected)}%` : "—") : "…"],
                ].map(([I, k, v]) => { const Icon = I as typeof Users; return (
                  <li key={k as string} className="flex items-center gap-3 rounded-xl bg-surface-2 p-3"><Icon className="h-5 w-5 text-primary" /><span className="flex-1 text-sm text-muted">{k as string}</span><b className="font-display">{v as string}</b></li>
                ); })}
              </ul>
            </Card>
          </div>
        </>
      )}
    </>
  );
}
