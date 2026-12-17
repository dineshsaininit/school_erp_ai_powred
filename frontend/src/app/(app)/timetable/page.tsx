"use client";
import { useEffect, useMemo, useState } from "react";
import { Printer, RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import { Button, Card, Field, Modal, PageHeader, Segmented, Select, Skeleton } from "@/components/ui";
import { TimetableGrid, type GridSlot, DAYS, SLOTS } from "@/components/TimetableGrid";
import { useAction } from "@/components/ui/toast";

export default function TimetablePage() {
  const { user } = useAuth();
  const { run, busy } = useAction();
  const [pick, setPick] = useState({ subjectId: "", staffId: "" });
  const role = user!.role;
  const isMgmt = role === "SCHOOL_ADMIN" || role === "PRINCIPAL" || role === "STAFF";
  const [mode, setMode] = useState<"section" | "teacher">(role === "TEACHER" ? "teacher" : "section");
  const structure = useApi(() => api.academics.structure());
  const canSeeStaff = role === "SCHOOL_ADMIN" || role === "PRINCIPAL" || role === "TEACHER";
  const staff = useApi(() => (canSeeStaff ? api.staff.list() : Promise.resolve([])));
  const own = useApi(() => (role === "PARENT" || role === "STUDENT" ? api.students.get(user!.linkedIds![0]) : Promise.resolve(null)), [role]);
  const [sectionId, setSectionId] = useState("");
  const [staffId, setStaffId] = useState(role === "TEACHER" ? user!.linkedIds![0] : "");
  const [edit, setEdit] = useState<(GridSlot & { subjectId?: string; staffId?: string }) | null>(null);
  const openEdit = (g: GridSlot & { subjectId?: string; staffId?: string }) => { setEdit(g); setPick({ subjectId: g.subjectId ?? "", staffId: g.staffId ?? "" }); };

  useEffect(() => { if (!sectionId) { if (own.data?.enrollment) setSectionId(own.data.enrollment.sectionId); else if (structure.data && isMgmt) setSectionId((structure.data.sections.find((x) => (x as { strength?: number }).strength) ?? structure.data.sections[0]).id); } }, [structure.data, own.data, sectionId, isMgmt]);
  useEffect(() => { if (!staffId && staff.data?.length) setStaffId(staff.data.find((s) => s.canTeach)!.id); }, [staff.data, staffId]);

  const tt = useApi(() => (mode === "section" ? (sectionId ? api.timetable.forSection(sectionId) : Promise.resolve([])) : staffId ? api.timetable.forStaff(staffId) : Promise.resolve([])), [mode, sectionId, staffId]);
  const label = useMemo(() => mode === "section" ? structure.data?.sections.find((s) => s.id === sectionId)?.label : staff.data?.find((s) => s.id === staffId)?.fullName, [mode, sectionId, staffId, structure.data, staff.data]);

  return (
    <>
      <PageHeader title="Timetable" subtitle={label ? `${label} · weekly timetable` : "Weekly schedule"}
        actions={<>
          {isMgmt && canSeeStaff && <Segmented value={mode} onChange={setMode} items={[{ value: "section", label: "By class" }, { value: "teacher", label: "By teacher" }]} />}
          {isMgmt && mode === "section" && <Select value={sectionId} onChange={(e) => setSectionId(e.target.value)} className="w-44" aria-label="Section">{structure.data?.sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</Select>}
          {isMgmt && mode === "teacher" && <Select value={staffId} onChange={(e) => setStaffId(e.target.value)} className="w-56" aria-label="Teacher">{staff.data?.filter((s) => s.canTeach).map((s) => <option key={s.id} value={s.id}>{s.fullName}</option>)}</Select>}
          <Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button>
        </>} />
      <Card className="print-area p-5">
        {tt.loading && !tt.data?.length ? <Skeleton className="h-[520px]" /> : <TimetableGrid slots={tt.data ?? []} onSlotClick={role === "SCHOOL_ADMIN" && mode === "section" ? openEdit : undefined} />}
      </Card>
      {role === "SCHOOL_ADMIN" && <p className="mt-3 flex items-center gap-1.5 text-xs text-subtle"><RefreshCw className="h-3.5 w-3.5" /> In "By class" view, click any period to change its subject or teacher. The AI Assistant can suggest a full timetable.</p>}

      <Modal open={!!edit} onClose={() => setEdit(null)} title="Edit period" subtitle={edit ? `${DAYS[edit.day]} · ${SLOTS.filter((s) => s.label.startsWith("P"))[edit.period]?.label} · ${label}` : ""}
        footer={<><Button variant="outline" onClick={() => setEdit(null)}>Cancel</Button><Button loading={busy} disabled={!pick.subjectId}
          onClick={async () => { if (edit && await run(() => api.admin.setPeriod(sectionId, edit.day, edit.period, pick.subjectId, pick.staffId || null), { title: "Period updated", description: "Teachers and students see the change now." })) { setEdit(null); tt.reload(); } }}>Save change</Button></>}>
        <div className="grid gap-4">
          <Field label="Subject"><Select value={pick.subjectId} onChange={(e) => setPick({ ...pick, subjectId: e.target.value })}><option value="">Choose…</option>{structure.data?.subjects.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
          <Field label="Teacher" hint="If the teacher already has a class in this period, saving is refused and the clash is named."><Select value={pick.staffId} onChange={(e) => setPick({ ...pick, staffId: e.target.value })}><option value="">No teacher yet</option>{staff.data?.filter((x) => x.canTeach).map((x) => <option key={x.id} value={x.id}>{x.fullName}</option>)}</Select></Field>
        </div>
      </Modal>
    </>
  );
}
