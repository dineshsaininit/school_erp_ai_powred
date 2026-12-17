"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Award, CalendarDays, CheckCircle2, Download, FileSpreadsheet, Lock, Medal, Printer, Save, Send, Trophy } from "lucide-react";
import { api } from "@/lib/api";
import { marksBarred, stageForClassName, stageLabel } from "@/lib/stages";
import { useApi } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import { cn, downloadCsv, fmtDate } from "@/lib/utils";
import { Avatar, Badge, Button, Card, CardHeader, PageHeader, Progress, Select, Skeleton, StatCard, Tabs } from "@/components/ui";
import { Bars, S } from "@/components/charts";
import { gradeOf } from "@/components/ui/domain";
import { LogoMark } from "@/components/layout/Logo";
import { useToast } from "@/components/ui/toast";

const statusTone = { SCHEDULED: "neutral", ONGOING: "info", MARKS_ENTRY: "warning", PUBLISHED: "success" } as const;

export default function ExaminationsPage() {
  const { user } = useAuth();
  if (user?.role === "PARENT" || user?.role === "STUDENT") return <FamilyReportCard />;
  return <StaffExams />;
}

function StaffExams() {
  const { user } = useAuth();
  const [tab, setTab] = useState<"exams" | "marks" | "results" | "card">(user?.role === "TEACHER" ? "marks" : "exams");
  const exams = useApi(() => api.exams.list());
  return (
    <>
      <PageHeader title="Examinations" subtitle="Exam terms, marks entry, grading and report cards" />
      <Tabs className="mb-5" value={tab} onChange={setTab} items={[{ value: "exams", label: "Exam schedule" }, { value: "marks", label: "Marks entry" }, { value: "results", label: "Results & analysis" }, { value: "card", label: "Report cards" }]} />
      {tab === "exams" && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {exams.data?.map((e) => (
            <Card key={e.id} hover className="p-5">
              <div className="flex items-center justify-between"><Badge tone="primary">{e.term}</Badge><Badge tone={statusTone[e.status]} dot>{e.status.replace("_", " ").toLowerCase()}</Badge></div>
              <p className="mt-4 font-display text-lg font-semibold">{e.name}</p>
              <p className="mt-1 flex items-center gap-1.5 text-sm text-muted"><CalendarDays className="h-4 w-4" /> {fmtDate(e.startDate, { day: "numeric", month: "short" })} – {fmtDate(e.endDate)}</p>
              <p className="text-sm text-muted">Max marks per subject: <b className="text-fg">{e.maxMarks}</b></p>
              {e.expected > 0 && <div className="mt-4"><div className="mb-1 flex justify-between text-xs"><span className="text-muted">Marks entered</span><b>{Math.round((100 * e.entered) / e.expected)}%</b></div><Progress value={(100 * e.entered) / e.expected} tone={e.entered === e.expected ? "success" : "warning"} className="h-1.5" /></div>}
            </Card>
          )) ?? Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-48 rounded-2xl" />)}
        </div>
      )}
      {tab === "marks" && <MarksEntry />}
      {tab === "results" && <Results />}
      {tab === "card" && <ReportCardPicker />}
    </>
  );
}

function useSectionPicker() {
  const { user } = useAuth();
  const structure = useApi(() => api.academics.structure());
  const me = useApi(() => (user?.role === "TEACHER" ? api.staff.get(user.linkedIds![0]) : Promise.resolve(null)), [user?.role]);
  const sections = useMemo(() => {
    const all = (structure.data?.sections ?? []).filter((s) => !["g-0", "g-1", "g-2"].includes(s.gradeId));
    if (user?.role !== "TEACHER") return all;
    const mine = new Set(me.data?.assignments.map((a) => a.sectionId));
    return all.filter((s) => mine.has(s.id));
  }, [structure.data, me.data, user?.role]);
  const [sectionId, setSectionId] = useState("");
  useEffect(() => { if (!sectionId && sections.length) setSectionId(sections[0].id); }, [sections, sectionId]);
  return { sections, sectionId, setSectionId, me: me.data };
}

function MarksEntry() {
  const toast = useToast();
  const { sections, sectionId, setSectionId, me } = useSectionPicker();
  const [examId, setExamId] = useState("ex-3");
  const subjects = [["sub-ENG", "English"], ["sub-MAR", "Marathi"], ["sub-HIN", "Hindi"], ["sub-MAT", "Mathematics"], ["sub-SCI", "Science"], ["sub-SST", "Social Studies"]];
  const [subjectId, setSubjectId] = useState("sub-MAT");
  useEffect(() => { const mine = me?.assignments.find((a) => a.sectionId === sectionId && a.subjectId)?.subjectId; if (mine && subjects.some(([id]) => id === mine)) setSubjectId(mine); }, [me, sectionId]); // eslint-disable-line react-hooks/exhaustive-deps
  const sheet = useApi(() => (sectionId ? api.exams.sheet(examId, sectionId, subjectId) : Promise.resolve(null)), [examId, sectionId, subjectId]);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  useEffect(() => { if (sheet.data) setVals(Object.fromEntries(sheet.data.rows.map((r) => [r.studentId, r.obtained == null ? "" : String(r.obtained)]))); }, [sheet.data]);
  const max = sheet.data?.max ?? 100;
  const locked = sheet.data?.exam.status === "PUBLISHED";
  const entered = Object.values(vals).filter((v) => v !== "").length;
  const invalid = Object.values(vals).filter((v) => v !== "" && v.toUpperCase() !== "AB" && (isNaN(+v) || +v < 0 || +v > max)).length;
  const nums = Object.values(vals).filter((v) => v !== "" && !isNaN(+v)).map(Number);
  const avg = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;

  const save = async () => {
    if (invalid) return toast({ kind: "error", title: "Fix invalid marks first", description: `Marks must be between 0 and ${max}, or AB for absent.` });
    setSaving(true);
    await api.exams.saveMarks(examId, subjectId, Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, v === "" || isNaN(+v) ? null : +v])));
    setSaving(false);
    toast({ kind: "success", title: "Marks saved", description: `${entered} of ${sheet.data?.rows.length} students entered` });
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_300px]">
      <Card>
        <div className="grid gap-3 border-b p-4 sm:grid-cols-3">
          <Select value={examId} onChange={(e) => setExamId(e.target.value)} aria-label="Exam"><option value="ex-1">Unit Test 1</option><option value="ex-2">First Terminal</option><option value="ex-3">Unit Test 2</option></Select>
          <Select value={sectionId} onChange={(e) => setSectionId(e.target.value)} aria-label="Section">{sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</Select>
          <Select value={subjectId} onChange={(e) => setSubjectId(e.target.value)} aria-label="Subject">{subjects.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</Select>
        </div>
        {locked && <p className="flex items-center gap-2 border-b bg-surface-2 px-4 py-2.5 text-xs text-muted"><Lock className="h-3.5 w-3.5" /> Results are published — marks are locked. Corrections need principal approval.</p>}
        {!sheet.data ? <Skeleton className="m-4 h-96" /> : (
          <div className="overflow-x-auto"><table className="table-base">
            <thead><tr><th className="w-16">Roll</th><th>Student</th><th className="w-40">Marks / {max}</th><th className="w-24">Grade</th></tr></thead>
            <tbody>{sheet.data.rows.map((r, i) => {
              const v = vals[r.studentId] ?? "";
              const bad = v !== "" && v.toUpperCase() !== "AB" && (isNaN(+v) || +v < 0 || +v > max);
              const pc = v !== "" && !isNaN(+v) ? (100 * +v) / max : null;
              return (
                <tr key={r.studentId}>
                  <td className="font-semibold text-subtle">{r.rollNumber}</td>
                  <td><div className="flex items-center gap-2.5"><Avatar name={r.fullName} size={30} /><span className="font-medium">{r.fullName}</span></div></td>
                  <td>
                    <input ref={(el) => { refs.current[i] = el; }} value={v} disabled={locked} inputMode="numeric" aria-label={`Marks for ${r.fullName}`}
                      onChange={(e) => setVals({ ...vals, [r.studentId]: e.target.value })}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === "ArrowDown") { e.preventDefault(); refs.current[i + 1]?.focus(); } if (e.key === "ArrowUp") { e.preventDefault(); refs.current[i - 1]?.focus(); } }}
                      className={cn("input h-9 w-24 text-center font-semibold tabular-nums", bad && "border-danger ring-4 ring-danger/15")} placeholder="—" />
                  </td>
                  <td>{v.toUpperCase() === "AB" ? <Badge>Absent</Badge> : pc !== null && !bad ? <Badge tone={pc >= 75 ? "success" : pc >= 50 ? "info" : pc >= 35 ? "warning" : "danger"}>{gradeOf(pc)}</Badge> : null}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </Card>
      <div className="space-y-4 xl:sticky xl:top-4 xl:self-start">
        <Card className="p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-subtle">Progress</p>
          <p className="mt-2 font-display text-4xl font-bold">{entered}<span className="text-lg text-muted">/{sheet.data?.rows.length ?? 0}</span></p>
          <Progress value={(100 * entered) / Math.max(1, sheet.data?.rows.length ?? 1)} className="mt-3" tone={invalid ? "danger" : "primary"} />
          <div className="mt-4 grid grid-cols-2 gap-2 text-center">
            <div className="rounded-xl bg-surface-2 py-2.5"><p className="text-[11px] text-muted">Class avg</p><p className="font-bold">{avg.toFixed(1)}</p></div>
            <div className="rounded-xl bg-surface-2 py-2.5"><p className="text-[11px] text-muted">Invalid</p><p className={cn("font-bold", invalid && "text-danger")}>{invalid}</p></div>
          </div>
          <p className="mt-4 text-xs text-subtle">Tip: press <kbd className="rounded border px-1">Enter</kbd> to move to the next student. Type <b>AB</b> for absent.</p>
          <Button className="mt-4 w-full" onClick={save} loading={saving} disabled={locked}><Save className="h-4 w-4" /> Save marks</Button>
        </Card>
      </div>
    </div>
  );
}

function Results() {
  const toast = useToast();
  const { user } = useAuth();
  const { sections, sectionId, setSectionId } = useSectionPicker();
  const [examId, setExamId] = useState("ex-2");
  const r = useApi(() => (sectionId ? api.exams.results(examId, sectionId) : Promise.resolve(null)), [examId, sectionId]);
  const d = r.data;
  const pass = d ? d.rows.filter((x) => x.pct >= 33).length : 0;
  return (
    <>
      <div className="mb-4 flex flex-wrap gap-2">
        <Select value={examId} onChange={(e) => setExamId(e.target.value)} className="w-48" aria-label="Exam"><option value="ex-1">Unit Test 1</option><option value="ex-2">First Terminal</option><option value="ex-3">Unit Test 2</option></Select>
        <Select value={sectionId} onChange={(e) => setSectionId(e.target.value)} className="w-44" aria-label="Section">{sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</Select>
        <div className="ml-auto flex gap-2">
          <Button variant="outline" onClick={() => d && downloadCsv("results.csv", d.rows.map((x) => ({ rank: x.rank, roll: x.rollNumber, name: x.fullName, ...Object.fromEntries(d.subjects.map((s) => [s.name, x.bySub[s.id] ?? ""])), total: x.total, percent: x.pct, grade: gradeOf(x.pct) })))}><FileSpreadsheet className="h-4 w-4" /> Export</Button>
          {(user?.role === "PRINCIPAL" || user?.role === "SCHOOL_ADMIN") && <Button onClick={() => toast({ kind: "success", title: "Sent for publication", description: "Parents will be notified when the principal approves." })}><Send className="h-4 w-4" /> Publish results</Button>}
        </div>
      </div>
      {!d ? <Skeleton className="h-96 rounded-2xl" /> : (
        <>
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            <StatCard label="Class average" value={`${(d.rows.reduce((a, x) => a + x.pct, 0) / d.rows.length).toFixed(1)}%`} icon={<Award className="h-5 w-5" />} />
            <StatCard label="Pass rate" value={`${Math.round((100 * pass) / d.rows.length)}%`} icon={<CheckCircle2 className="h-5 w-5" />} accent="success" hint={`${pass} of ${d.rows.length} students`} />
            <StatCard label="Topper" value={d.rows[0]?.pct + "%"} icon={<Trophy className="h-5 w-5" />} accent="warning" hint={d.rows[0]?.fullName} />
            <StatCard label="Distinctions (75%+)" value={d.rows.filter((x) => x.pct >= 75).length} icon={<Medal className="h-5 w-5" />} accent="violet" />
          </div>
          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            <Card><CardHeader title="Subject averages" subtitle="% of max marks" /><div className="px-3 pb-4 pt-2"><Bars data={d.subjectAvg} x="subject" series={[{ key: "avg", label: "Average", color: S(1) }]} format={(v) => `${v}%`} barSize={30} height={240} /></div></Card>
            <Card><CardHeader title="Grade distribution" subtitle="Number of students per grade band" /><div className="px-3 pb-4 pt-2"><Bars data={d.dist} x="grade" series={[{ key: "count", label: "Students", color: S(7) }]} barSize={30} height={240} /></div></Card>
          </div>
          <Card className="mt-4">
            <CardHeader title="Merit list" subtitle={`${d.exam.name} · ${sections.find((s) => s.id === sectionId)?.label}`} />
            <div className="overflow-x-auto p-2"><table className="table-base">
              <thead><tr><th>Rank</th><th>Student</th>{d.subjects.map((s) => <th key={s.id} className="text-center">{s.name.slice(0, 4)}</th>)}<th className="text-center">Total</th><th className="text-center">%</th><th>Grade</th></tr></thead>
              <tbody>{d.rows.map((x) => (
                <tr key={x.studentId}>
                  <td>{x.rank <= 3 ? <span className={cn("grid h-7 w-7 place-items-center rounded-full text-xs font-bold text-white", x.rank === 1 ? "bg-amber-400" : x.rank === 2 ? "bg-slate-400" : "bg-orange-400")}>{x.rank}</span> : <span className="pl-2 font-semibold text-subtle">{x.rank}</span>}</td>
                  <td><div className="flex items-center gap-2.5"><Avatar name={x.fullName} size={30} /><span className="font-medium">{x.fullName}</span></div></td>
                  {d.subjects.map((s) => <td key={s.id} className="text-center tabular-nums">{x.bySub[s.id] ?? "—"}</td>)}
                  <td className="text-center font-semibold tabular-nums">{x.total}/{x.max}</td>
                  <td className="text-center font-semibold tabular-nums">{x.pct}</td>
                  <td><Badge tone={x.pct >= 75 ? "success" : x.pct >= 50 ? "info" : x.pct >= 33 ? "warning" : "danger"}>{gradeOf(x.pct)}</Badge></td>
                </tr>
              ))}</tbody>
            </table></div>
          </Card>
        </>
      )}
    </>
  );
}

function ReportCardPicker() {
  const { sections, sectionId, setSectionId } = useSectionPicker();
  const list = useApi(() => (sectionId ? api.students.list({ sectionId, pageSize: 100 }) : Promise.resolve(null)), [sectionId]);
  const [sid, setSid] = useState("");
  useEffect(() => { if (list.data?.items.length) setSid(list.data.items[0].id); }, [list.data]);
  return (
    <>
      <div className="no-print mb-4 flex flex-wrap gap-2">
        <Select value={sectionId} onChange={(e) => setSectionId(e.target.value)} className="w-44" aria-label="Section">{sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</Select>
        <Select value={sid} onChange={(e) => setSid(e.target.value)} className="w-64" aria-label="Student">{list.data?.items.map((s) => <option key={s.id} value={s.id}>{s.enrollment?.rollNumber}. {s.fullName}</option>)}</Select>
      </div>
      {sid && <ReportCard studentId={sid} />}
    </>
  );
}

function FamilyReportCard() {
  const { user } = useAuth();
  const [sid, setSid] = useState(user!.linkedIds![0]);
  return (
    <>
      <PageHeader title="Report card" subtitle="Published results for AY 2026-27"
        actions={user!.linkedIds!.length > 1 && <Select value={sid} onChange={(e) => setSid(e.target.value)} className="w-56" aria-label="Child">{user!.linkedIds!.map((id, i) => <option key={id} value={id}>Child {i + 1}</option>)}</Select>} />
      <ReportCard studentId={sid} />
    </>
  );
}

function ReportCard({ studentId }: { studentId: string }) {
  const p = useApi(() => api.students.get(studentId), [studentId]);
  const s = p.data;
  if (!s) return <Skeleton className="h-[600px] rounded-2xl" />;
  const subjects = s.results[0]?.subjects.map((x) => x.subject) ?? [];
  const overall = s.results.at(-1);
  // SRS GRD-01: Foundational Stage learners are assessed by observation, not marks.
  // No marks card is rendered for them; the Holistic Progress Card is their report.
  const stage = stageForClassName(s.className);
  if (marksBarred(stage)) {
    return (
      <Card className="mx-auto max-w-4xl p-8 text-center">
        <p className="font-display text-lg font-bold">{s.fullName} is in the {stageLabel(stage)} Stage</p>
        <p className="mx-auto mt-3 max-w-xl text-sm text-muted">
          Learners in {s.className} are assessed through observation of their progress against curricular
          goals and competencies, not through marks or grades. A marks-based progress report is not issued
          for this class.
        </p>
        <p className="mx-auto mt-3 max-w-xl text-sm text-muted">
          Their Holistic Progress Card covers competency levels for each term, the teacher&rsquo;s narrative,
          the learner&rsquo;s own reflections, peer and parent feedback, and a portfolio of their work.
        </p>
        <p className="mt-4 text-xs text-subtle">CBSE Holistic Progress Card, Foundational Stage &middot; NCF-FS 2022</p>
      </Card>
    );
  }
  return (
    <>
      <div className="no-print mb-3 flex justify-end gap-2"><Button variant="outline" onClick={() => window.print()}><Download className="h-4 w-4" /> Download PDF</Button><Button onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button></div>
      <Card className="print-area mx-auto max-w-4xl overflow-hidden">
        <div className="flex items-center gap-4 border-b bg-gradient-to-r from-[#13294b] to-[#2a4a8f] px-8 py-6 text-white">
          <LogoMark className="h-14 w-14" />
          <div className="flex-1"><p className="font-display text-xl font-extrabold">Aasiom</p><p className="text-xs text-white/70">Aasiom Education Society · Affiliation No. 1130XXX</p></div>
          <div className="text-right"><p className="text-xs uppercase tracking-widest text-white/60">Progress report</p><p className="font-display text-lg font-bold">AY 2026-27</p></div>
        </div>
        <div className="grid gap-4 border-b px-8 py-5 text-sm sm:grid-cols-4">
          {[["Student", s.fullName], ["Class", s.className], ["Roll no.", s.enrollment?.rollNumber], ["Admission no.", s.admissionNumber], ["Date of birth", fmtDate(s.dateOfBirth)], ["Guardian", s.primaryGuardian?.name], ["Attendance", `${s.attendancePct}%`], ["Result", overall && overall.pct >= 33 ? "Promoted-track" : "—"]].map(([k, v]) => (
            <div key={String(k)}><p className="text-[11px] uppercase tracking-wide text-subtle">{k}</p><p className="font-semibold">{v}</p></div>
          ))}
        </div>
        <div className="overflow-x-auto px-8 py-5">
          {!s.results.length ? <p className="py-10 text-center text-muted">No results have been published yet.</p> : (
            <table className="w-full border text-sm">
              <thead className="bg-surface-2"><tr><th className="border px-3 py-2 text-left">Subject</th>{s.results.map((r) => <th key={r.exam.id} className="border px-3 py-2 text-center">{r.exam.name}<br /><span className="text-[10px] font-normal text-subtle">/ {r.exam.maxMarks}</span></th>)}<th className="border px-3 py-2 text-center">Grade</th></tr></thead>
              <tbody>{subjects.map((sub) => {
                const last = overall?.subjects.find((x) => x.subject === sub);
                const pc = last ? (100 * (last.obtained ?? 0)) / last.max : 0;
                return <tr key={sub}><td className="border px-3 py-2 font-medium">{sub}</td>{s.results.map((r) => <td key={r.exam.id} className="border px-3 py-2 text-center tabular-nums">{r.subjects.find((x) => x.subject === sub)?.obtained ?? "—"}</td>)}<td className="border px-3 py-2 text-center font-bold">{gradeOf(pc)}</td></tr>;
              })}
                <tr className="bg-surface-2 font-semibold"><td className="border px-3 py-2">Total</td>{s.results.map((r) => <td key={r.exam.id} className="border px-3 py-2 text-center">{r.total}/{r.max}<br /><span className="text-xs text-primary">{r.pct}%</span></td>)}<td className="border px-3 py-2 text-center">{overall ? gradeOf(overall.pct) : "—"}</td></tr>
              </tbody>
            </table>
          )}
          <div className="mt-6 rounded-xl bg-surface-2 p-4 text-sm"><p className="text-xs font-semibold uppercase tracking-wide text-subtle">Class teacher’s remarks</p><p className="mt-1">{overall && overall.pct >= 75 ? "Excellent performance. Consistent effort and good participation in class. Keep it up!" : overall && overall.pct >= 50 ? "Good progress. Regular revision will help achieve better results in the annual examination." : "Needs more practice and regular revision. Please meet the class teacher at the PTM."}</p></div>
          <div className="mt-10 grid grid-cols-3 gap-6 text-center text-xs text-muted">{["Class teacher", "Parent / guardian", "Principal"].map((x) => <div key={x}><div className="mb-1.5 h-10 border-b" />{x}</div>)}</div>
          <p className="mt-6 text-center text-[10px] text-subtle">Grading: A1 91–100 · A2 81–90 · B1 71–80 · B2 61–70 · C1 51–60 · C2 41–50 · D 33–40 · E below 33</p>
        </div>
      </Card>
    </>
  );
}
