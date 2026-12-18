"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Download, Filter, LayoutGrid, List, Phone, Plus, Search, Upload, UserPlus, X } from "lucide-react";
import { api, photoUrl, type StudentRow } from "@/lib/api";
import { useApi, useDebounced, useAcademicYear } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import type { GuardianRelationship } from "@/lib/types";
import { ageFrom, cn, downloadCsv, money } from "@/lib/utils";
import {
  Avatar, Badge, Button, Card, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Pagination, Progress, Segmented, Select, TableSkeleton,
} from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { office } from "@/lib/office";
import { CASTE_CATEGORIES, ListSelect } from "@/components/office/ListSelect";
import { groupAadhaar } from "@/components/office/student";

const PAGE = 20;

export default function StudentsPage() {
  const ay = useAcademicYear();
  const router = useRouter();
  const { user } = useAuth();
  const canWrite = user?.role === "SCHOOL_ADMIN" || user?.role === "STAFF";
  const [q, setQ] = useState("");
  const [gradeId, setGradeId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [status, setStatus] = useState("ACTIVE");
  const [page, setPage] = useState(1);
  const [view, setView] = useState<"table" | "grid">("table");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const dq = useDebounced(q);

  const structure = useApi(() => api.academics.structure());
  const list = useApi(() => api.students.list({ q: dq, gradeId, sectionId, status, page, pageSize: PAGE }), [dq, gradeId, sectionId, status, page]);
  useEffect(() => setPage(1), [dq, gradeId, sectionId, status]);
  const sections = useMemo(() => structure.data?.sections.filter((s) => !gradeId || s.gradeId === gradeId) ?? [], [structure.data, gradeId]);
  const rows = list.data?.items ?? [];
  const allSel = rows.length > 0 && rows.every((r) => selected.has(r.id));

  const exportCsv = async () => {
    const all = await api.students.list({ q: dq, gradeId, sectionId, status, pageSize: 5000 });
    downloadCsv("students.csv", all.items.map((r) => ({ admission_no: r.admissionNumber, name: r.fullName, class: r.className, roll: r.enrollment?.rollNumber, gender: r.gender, dob: r.dateOfBirth, guardian: r.primaryGuardian?.name, phone: r.primaryGuardian?.phone, attendance: r.attendancePct, fee_due: r.feeDue })));
  };

  return (
    <>
      <PageHeader title="Students" subtitle={`${list.data?.total.toLocaleString("en-IN") ?? "…"} students${ay ? ` · AY ${ay}` : ""}`}
        actions={<>
          <Button variant="outline" onClick={exportCsv}><Download className="h-4 w-4" /> Export</Button>
          {canWrite && <Button variant="outline"><Upload className="h-4 w-4" /> Import</Button>}
          {canWrite && <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add student</Button>}
        </>} />

      <Card>
        <div className="flex flex-col gap-3 border-b p-4 lg:flex-row lg:items-center">
          <div className="flex-1"><Input icon={<Search className="h-4 w-4" />} placeholder="Search name, parent, phone, village, previous school, date of birth…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <div className="grid grid-cols-3 gap-2 lg:flex">
            <Select value={gradeId} onChange={(e) => { setGradeId(e.target.value); setSectionId(""); }} className="lg:w-40" aria-label="Grade">
              <option value="">All classes</option>
              {structure.data?.grades.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </Select>
            <Select value={sectionId} onChange={(e) => setSectionId(e.target.value)} className="lg:w-40" aria-label="Section">
              <option value="">All sections</option>
              {sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </Select>
            <Select value={status} onChange={(e) => setStatus(e.target.value)} className="lg:w-36" aria-label="Status">
              <option value="">Any status</option><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option>
            </Select>
          </div>
          <Segmented value={view} onChange={setView} items={[{ value: "table", label: <List className="h-4 w-4" /> }, { value: "grid", label: <LayoutGrid className="h-4 w-4" /> }]} />
        </div>

        {(gradeId || sectionId || q) && (
          <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5 text-xs">
            <Filter className="h-3.5 w-3.5 text-subtle" />
            {q && <Chip onClear={() => setQ("")}>“{q}”</Chip>}
            {gradeId && <Chip onClear={() => { setGradeId(""); setSectionId(""); }}>{structure.data?.grades.find((g) => g.id === gradeId)?.name}</Chip>}
            {sectionId && <Chip onClear={() => setSectionId("")}>{sections.find((s) => s.id === sectionId)?.label}</Chip>}
          </div>
        )}

        {selected.size > 0 && (
          <div className="flex items-center gap-3 border-b bg-primary-soft/60 px-4 py-2.5 text-sm">
            <b>{selected.size} selected</b>
            <Button size="sm" variant="outline">Send message</Button>
            <Button size="sm" variant="outline">Print ID cards</Button>
            <button onClick={() => setSelected(new Set())} className="ml-auto text-xs font-semibold text-muted hover:text-fg">Clear</button>
          </div>
        )}

        {list.error ? <div className="p-5"><ErrorState error={list.error} onRetry={list.reload} /></div>
          : list.loading && !list.data ? <TableSkeleton />
          : !rows.length ? <EmptyState title="No students match these filters" description="Try a different search or clear the filters." />
          : view === "table" ? (
            <div className={cn("overflow-x-auto transition-opacity", list.loading && "opacity-60")}>
              <table className="table-base">
                <thead><tr>
                  <th className="w-10"><input type="checkbox" aria-label="Select all" checked={allSel} onChange={() => setSelected(allSel ? new Set() : new Set(rows.map((r) => r.id)))} className="accent-[rgb(var(--primary))]" /></th>
                  <th>Student</th><th>Class</th><th>Guardian</th><th>Attendance</th><th>Fee due</th><th>Status</th>
                </tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="cursor-pointer" onClick={() => router.push(`/students/${r.id}`)}>
                      <td onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Select ${r.fullName}`} checked={selected.has(r.id)} onChange={() => { const s = new Set(selected); s.has(r.id) ? s.delete(r.id) : s.add(r.id); setSelected(s); }} className="accent-[rgb(var(--primary))]" /></td>
                      <td>
                        <div className="flex items-center gap-3">
                          <Avatar name={r.fullName} size={36} src={photoUrl.student(r.id, r.hasPhoto)} />
                          <div><p className="font-semibold">{r.fullName}</p><p className="text-xs text-subtle">{r.admissionNumber} · {r.gender === "M" ? "Male" : "Female"}{ageFrom(r.dateOfBirth) !== undefined && `, ${ageFrom(r.dateOfBirth)} yrs`}</p></div>
                        </div>
                      </td>
                      <td><p className="font-medium">{r.className}</p><p className="text-xs text-subtle">Roll {r.enrollment?.rollNumber}</p></td>
                      <td><p>{r.primaryGuardian?.name}</p><p className="flex items-center gap-1 text-xs text-subtle"><Phone className="h-3 w-3" />{r.primaryGuardian?.phone}</p></td>
                      <td className="w-36">{r.attendanceMarked === false ? <span className="text-xs text-subtle">Not marked yet</span> : <div className="flex items-center gap-2"><Progress value={r.attendancePct} tone={r.attendancePct < 75 ? "danger" : r.attendancePct < 85 ? "warning" : "success"} className="h-1.5" /><span className="w-10 text-xs font-semibold tabular-nums">{Math.round(r.attendancePct)}%</span></div>}</td>
                      <td className={cn("font-semibold tabular-nums", r.feeBilled === false ? "text-subtle" : r.feeDue > 0 ? "text-danger" : "text-success")}>{r.feeBilled === false ? <span className="text-xs font-normal">Not billed</span> : r.feeDue ? money(r.feeDue) : "Nothing due"}</td>
                      <td><Badge tone={r.status === "ACTIVE" ? "success" : "neutral"} dot>{r.status === "ACTIVE" ? "Active" : "Inactive"}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {rows.map((r) => <StudentCard key={r.id} r={r} />)}
            </div>
          )}
        {list.data && <Pagination page={page} pageSize={PAGE} total={list.data.total} onPage={setPage} />}
      </Card>

      <AddStudentModal open={adding} onClose={() => setAdding(false)} onCreated={(id) => { setAdding(false); router.push(`/students/${id}`); }} />
    </>
  );
}

const Chip = ({ children, onClear }: { children: React.ReactNode; onClear: () => void }) => (
  <span className="inline-flex items-center gap-1 rounded-full bg-primary-soft py-0.5 pl-2.5 pr-1 font-semibold text-primary">
    {children}<button onClick={onClear} className="rounded-full p-0.5 hover:bg-primary/10" aria-label="Clear filter"><X className="h-3 w-3" /></button>
  </span>
);

function StudentCard({ r }: { r: StudentRow }) {
  return (
    <Link href={`/students/${r.id}`} className="card card-hover block p-5">
      <div className="flex items-start justify-between">
        <Avatar name={r.fullName} size={48} src={photoUrl.student(r.id, r.hasPhoto)} />
        <Badge tone={r.feeDue > 0 ? "danger" : "success"}>{r.feeDue > 0 ? "Fee due" : "Fees clear"}</Badge>
      </div>
      <p className="mt-3 font-semibold">{r.fullName}</p>
      <p className="text-xs text-subtle">{r.admissionNumber}</p>
      <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-xl bg-surface-2 px-3 py-2"><p className="text-subtle">Class</p><p className="font-semibold">{r.className}</p></div>
        <div className="rounded-xl bg-surface-2 px-3 py-2"><p className="text-subtle">Attendance</p><p className="font-semibold">{r.attendanceMarked === false ? "—" : `${Math.round(r.attendancePct)}%`}</p></div>
      </div>
    </Link>
  );
}

function AddStudentModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const ay = useAcademicYear();
  const toast = useToast();
  const structure = useApi(() => api.academics.structure());
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<Record<string, string>>({});
  const [f, setF] = useState({ fullName: "", admissionNumber: `AES/2026/${Math.floor(Math.random() * 9000 + 1000)}`, dateOfBirth: "", gender: "M" as "M" | "F", sectionId: "", guardianName: "", guardianPhone: "", relationship: "FATHER" as GuardianRelationship });
  const none = { caste: "", casteCategory: "", previousSchool: "", grNumber: "", penNumber: "", isStaffWard: false, aadhaar: "", guardianAadhaar: "", otherName: "", otherPhone: "", otherAadhaar: "" };
  const [x, setX] = useState(none);
  const setx = (k: Exclude<keyof typeof none, "isStaffWard">) => (e: React.ChangeEvent<HTMLInputElement>) => setX({ ...x, [k]: e.target.value });
  const uid = (k: "aadhaar" | "guardianAadhaar" | "otherAadhaar") => ({ inputMode: "numeric" as const, autoComplete: "off", placeholder: "12 digits", value: x[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setX({ ...x, [k]: groupAadhaar(e.target.value) }) });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  useEffect(() => { if (open) { setStep(0); setErr({}); setX(none); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const validate = () => {
    const e: Record<string, string> = {}, badUid = (v: string) => !!v && v.replace(/\D/g, "").length !== 12;
    if (step === 0) {
      if (x.penNumber && !/^\d{11}$/.test(x.penNumber)) e.penNumber = "PEN has 11 digits";
      if (badUid(x.aadhaar)) e.aadhaar = "Aadhaar has 12 digits";
      if (f.fullName.trim().length < 2) e.fullName = "Enter the student’s full name";
      if (!/^[A-Za-z0-9][A-Za-z0-9./_-]{0,63}$/.test(f.admissionNumber)) e.admissionNumber = "Letters, digits and . / _ - only (max 64)";
    }
    if (step === 1 && !f.sectionId) e.sectionId = "Choose a class & section";
    if (step === 2) {
      if (f.guardianName.trim().length < 2) e.guardianName = "Enter guardian name";
      if (!/^\+?[0-9 ]{10,15}$/.test(f.guardianPhone)) e.guardianPhone = "Enter a valid phone number";
      if (badUid(x.guardianAadhaar)) e.guardianAadhaar = "Aadhaar has 12 digits";
      if (badUid(x.otherAadhaar)) e.otherAadhaar = "Aadhaar has 12 digits";
      if (!x.otherName.trim() && (x.otherPhone || x.otherAadhaar)) e.otherName = "Enter the name too";
    }
    setErr(e);
    return !Object.keys(e).length;
  };
  const next = async () => {
    if (!validate()) return;
    if (step < 2) return setStep(step + 1);
    setSaving(true);
    try {
      const { caste, casteCategory, previousSchool, grNumber, penNumber } = x;
      const more = Object.fromEntries(Object.entries({ caste, casteCategory, previousSchool, grNumber, penNumber }).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
      const s = await api.students.create({ ...f, ...more, ...(x.isStaffWard ? { isStaffWard: true } : {}) } as Parameters<typeof api.students.create>[0]);
      // The student exists now: a problem with the extra details must not look like a failed admission.
      const failed: string[] = [], extra = async (what: string, fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { failed.push(`${what}: ${(e as Error).message}`); } };
      if (x.aadhaar) await extra("Student's Aadhaar", () => office.saveAadhaar(s.id, null, x.aadhaar));
      if (x.guardianAadhaar) await extra("Parent's Aadhaar", async () => { const g = (await api.students.get(s.id)).guardians[0]; await office.saveAadhaar(s.id, g.guardianId, x.guardianAadhaar); });
      if (x.otherName.trim()) await extra("Second parent", async () => {
        const r = await office.addGuardian(s.id, { fullName: x.otherName.trim(), relationship: f.relationship === "FATHER" ? "MOTHER" : "FATHER", ...(x.otherPhone.trim() ? { phone: x.otherPhone.trim() } : {}) });
        if (x.otherAadhaar && r.guardianId) await office.saveAadhaar(s.id, r.guardianId, x.otherAadhaar);
      });
      const mother = f.relationship === "MOTHER" ? f.guardianName : f.relationship === "FATHER" ? x.otherName : "";
      if (mother.trim()) await extra("Mother's name", () => office.patchStudent(s.id, { motherName: mother.trim() }));
      toast(failed.length ? { kind: "warning", title: "Student admitted, but some details were not saved", description: failed.join("; ") } : { kind: "success", title: "Student admitted", description: `${s.fullName} enrolled in ${s.className}. Add documents and the fee on the student's page.` });
      onCreated(s.id);
    } catch (e) {
      setErr({ admissionNumber: (e as Error).message }); setStep(0);
    } finally { setSaving(false); }
  };
  const steps = ["Student details", "Class & enrollment", "Guardian"];

  return (
    <Modal open={open} onClose={onClose} title={<span className="flex items-center gap-2"><UserPlus className="h-5 w-5 text-primary" /> Add new student</span>} subtitle="Creates the student, guardian link and active enrollment" size="lg"
      footer={<>
        {step > 0 && <Button variant="outline" onClick={() => setStep(step - 1)}>Back</Button>}
        <Button onClick={next} loading={saving}>{step < 2 ? "Continue" : "Create student"}</Button>
      </>}>
      <ol className="mb-6 flex items-center gap-2">
        {steps.map((s, i) => (
          <li key={s} className="flex flex-1 items-center gap-2">
            <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold", i <= step ? "bg-primary text-primary-fg" : "bg-surface-2 text-muted")}>{i + 1}</span>
            <span className={cn("hidden text-xs font-semibold sm:block", i <= step ? "text-fg" : "text-muted")}>{s}</span>
            {i < 2 && <span className={cn("h-px flex-1", i < step ? "bg-primary" : "bg-border")} />}
          </li>
        ))}
      </ol>
      {step === 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" error={err.fullName} className="sm:col-span-2"><Input value={f.fullName} onChange={set("fullName")} placeholder="e.g. Aarav Rajesh Shah" autoFocus /></Field>
          <Field label="Admission number" error={err.admissionNumber} hint="Unique within the school"><Input value={f.admissionNumber} onChange={set("admissionNumber")} /></Field>
          <Field label="Date of birth"><Input type="date" value={f.dateOfBirth} onChange={set("dateOfBirth")} /></Field>
          <Field label="Gender"><Select value={f.gender} onChange={set("gender")}><option value="M">Male</option><option value="F">Female</option></Select></Field>
          <Field label="Aadhaar number (optional)" error={err.aadhaar} hint="Stored encrypted"><Input {...uid("aadhaar")} /></Field>
          <Field label="General Register no. (GR)" hint="Given by the school"><Input value={x.grNumber} maxLength={30} onChange={setx("grNumber")} /></Field>
          <Field label="PEN" error={err.penNumber} hint="Permanent Education No. (Govt)"><Input inputMode="numeric" value={x.penNumber} onChange={(e) => setX({ ...x, penNumber: e.target.value.replace(/\D/g, "").slice(0, 11) })} /></Field>
          <div><p className="label">Caste</p><ListSelect type="caste" label="caste" value={x.caste} onChange={(v) => setX({ ...x, caste: v })} /></div>
          <div><p className="label">Category</p><ListSelect type="caste_category" label="category" defaults={CASTE_CATEGORIES} value={x.casteCategory} onChange={(v) => setX({ ...x, casteCategory: v })} /></div>
          <div className="sm:col-span-2"><p className="label">Previous school</p><ListSelect type="previous_school" label="previous school" value={x.previousSchool} onChange={(v) => setX({ ...x, previousSchool: v })} /></div>
          <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={x.isStaffWard} onChange={(e) => setX({ ...x, isStaffWard: e.target.checked })} /> Child of a teacher / staff member (gets the staff fee concession)</label>
        </div>
      )}
      {step === 1 && (
        <div className="grid gap-4">
          <Field label="Academic year"><Input value={ay ? `${ay} (current)` : "Current year"} disabled /></Field>
          <Field label="Class & section" error={err.sectionId}>
            <Select value={f.sectionId} onChange={set("sectionId")}>
              <option value="">Select…</option>
              {structure.data?.sections.map((s) => <option key={s.id} value={s.id}>{s.label} · {s.strength}/{s.capacity} seats</option>)}
            </Select>
          </Field>
          <p className="rounded-xl bg-info-soft px-3 py-2.5 text-xs text-info">The enrollment starts today and the next roll number in the section is assigned automatically.</p>
        </div>
      )}
      {step === 2 && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Parent's full name" error={err.guardianName} className="sm:col-span-2"><Input value={f.guardianName} onChange={set("guardianName")} /></Field>
          <Field label="Relationship"><Select value={f.relationship} onChange={set("relationship")}><option value="FATHER">Father</option><option value="MOTHER">Mother</option><option value="GUARDIAN">Guardian</option><option value="OTHER">Other</option></Select></Field>
          <Field label="Phone" error={err.guardianPhone}><Input value={f.guardianPhone} onChange={set("guardianPhone")} placeholder="+91 98xxxxxxxx" /></Field>
          <Field label="Parent's Aadhaar (optional)" error={err.guardianAadhaar} className="sm:col-span-2"><Input {...uid("guardianAadhaar")} /></Field>
          <p className="border-t pt-4 text-sm font-semibold sm:col-span-2">{f.relationship === "FATHER" ? "Mother" : "Father"} (optional)</p>
          <Field label="Full name" error={err.otherName} className="sm:col-span-2"><Input value={x.otherName} onChange={setx("otherName")} /></Field>
          <Field label="Phone"><Input inputMode="tel" value={x.otherPhone} onChange={setx("otherPhone")} /></Field>
          <Field label="Aadhaar" error={err.otherAadhaar}><Input {...uid("otherAadhaar")} /></Field>
        </div>
      )}
    </Modal>
  );
}
