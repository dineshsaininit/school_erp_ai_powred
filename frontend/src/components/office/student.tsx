"use client";
import { useEffect, useRef, useState } from "react";
import { Camera, Check, Download, Eye, EyeOff, FileUp, Plus, Trash2 } from "lucide-react";
import { useApi } from "@/lib/hooks";
import { documentUpload, imageUpload, office, type StudentDoc } from "@/lib/office";
import { RECORD } from "@/lib/studentRecord";
import { cn, fmtDate } from "@/lib/utils";
import { Badge, Button, Card, CardHeader, ErrorState, Field, Input, Modal, Select, Skeleton } from "@/components/ui";
import { useAction } from "@/components/ui/toast";
import { CASTE_CATEGORIES, ListSelect } from "./ListSelect";

export interface EditableStudent {
  id: string; fullName: string; dateOfBirth?: string; gender: "M" | "F"; bloodGroup?: string; address?: string; city?: string; placeOfBirth?: string; motherName?: string; previousSchool?: string;
  caste?: string; casteCategory?: string; grNumber?: string; penNumber?: string; studentIdNumber?: string; nationality?: string; motherTongue?: string;
}
const val = (v?: string) => (v && v !== "—" ? v : "");
export const groupAadhaar = (v: string) => v.replace(/\D/g, "").slice(0, 12).replace(/(\d{4})(?=\d)/g, "$1 ");
const uidOk = (v: string) => !v || v.replace(/\D/g, "").length === 12;

export function EditStudentModal({ s, open, onClose, onDone }: { s: EditableStudent; open: boolean; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction();
  const start = () => ({
    fullName: s.fullName, dateOfBirth: val(s.dateOfBirth), gender: s.gender, bloodGroup: val(s.bloodGroup), address: val(s.address), city: val(s.city), placeOfBirth: val(s.placeOfBirth), motherName: val(s.motherName),
    previousSchool: val(s.previousSchool), caste: val(s.caste), casteCategory: val(s.casteCategory), grNumber: val(s.grNumber), penNumber: val(s.penNumber),
    studentIdNumber: val(s.studentIdNumber), nationality: val(s.nationality), motherTongue: val(s.motherTongue),
  });
  const [f, setF] = useState(start);
  const [uid, setUid] = useState("");
  useEffect(() => { if (open) { setF(start()); setUid(""); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const t = (k: keyof typeof f) => ({ value: f[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value }) });
  const save = async () => {
    // Send only what changed, so old records with gaps stay valid.
    const was = start();
    const patch = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim()]).filter(([k, v]) => v !== was[k as keyof typeof was]).map(([k, v]) => [k, v || null]));
    const ok = await run(async () => {
      if (Object.keys(patch).length) await office.patchStudent(s.id, patch);
      if (uid) await office.saveAadhaar(s.id, null, uid);
    }, { title: "Student saved" });
    if (ok) { onDone(); onClose(); }
  };
  return (
    <Modal open={open} onClose={onClose} size="lg" title="Edit student" subtitle={s.fullName}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={f.fullName.trim().length < 2 || !uidOk(uid)} onClick={save}>Save</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        {/* Same order as the student page and the Leaving Certificate (lib/studentRecord.ts). */}
        <Field label={RECORD.gr.label} hint="Given by the school"><Input {...t("grNumber")} maxLength={30} /></Field>
        <Field label={RECORD.saral.label} hint="Saral ID, as on the Leaving Certificate"><Input {...t("studentIdNumber")} maxLength={30} /></Field>
        <Field label="New Aadhaar number" hint="Leave empty to keep the saved one. Stored encrypted."><Input inputMode="numeric" autoComplete="off" value={uid} onChange={(e) => setUid(groupAadhaar(e.target.value))} placeholder="12 digits" /></Field>
        <Field label={RECORD.pen.label} hint="Permanent Education No. (Govt), 11 digits"><Input inputMode="numeric" value={f.penNumber} onChange={(e) => setF({ ...f, penNumber: e.target.value.replace(/\D/g, "").slice(0, 11) })} /></Field>
        <Field label={RECORD.name.label} className="sm:col-span-2"><Input {...t("fullName")} /></Field>
        <Field label={RECORD.mother.label}><Input {...t("motherName")} /></Field>
        <Field label={RECORD.nationality.label}><Input {...t("nationality")} maxLength={40} placeholder="Indian" /></Field>
        <Field label={RECORD.tongue.label}><Input {...t("motherTongue")} maxLength={40} placeholder="Marathi" /></Field>
        <div><p className="label">Caste</p><ListSelect type="caste" label="caste" value={f.caste} onChange={(v) => setF({ ...f, caste: v })} /></div>
        <div><p className="label">Category</p><ListSelect type="caste_category" label="category" defaults={CASTE_CATEGORIES} value={f.casteCategory} onChange={(v) => setF({ ...f, casteCategory: v })} /></div>
        <Field label={RECORD.dob.label}><Input type="date" {...t("dateOfBirth")} /></Field>
        <Field label={RECORD.birthplace.label}><Input {...t("placeOfBirth")} /></Field>
        <div><p className="label">{RECORD.lastSchool.label}</p><ListSelect type="previous_school" label="previous school" value={f.previousSchool} onChange={(v) => setF({ ...f, previousSchool: v })} /></div>
        <Field label="Gender"><Select value={f.gender} onChange={(e) => setF({ ...f, gender: e.target.value as "M" | "F" })}><option value="M">Male</option><option value="F">Female</option></Select></Field>
        <Field label="Blood group"><Input {...t("bloodGroup")} maxLength={5} /></Field>
        <Field label="Address" className="sm:col-span-2"><Input {...t("address")} /></Field>
        <Field label="Town / village"><Input {...t("city")} /></Field>
      </div>
      <p className="mt-4 text-xs text-muted">Father&apos;s and mother&apos;s full details are in the Guardians tab.</p>
    </Modal>
  );
}

export interface EditableParent { id?: string; relationship: string; fullName: string; phone?: string; altPhone?: string; occupation?: string; qualification?: string }
/** Edit a parent, or add one (no id). */
export function ParentModal({ studentId, parent, onClose, onDone }: { studentId: string; parent: EditableParent | null; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction();
  const [f, setF] = useState({ relationship: "MOTHER", fullName: "", phone: "", altPhone: "", occupation: "", qualification: "" });
  const [uid, setUid] = useState("");
  useEffect(() => {
    if (!parent) return;
    setF({ relationship: parent.relationship, fullName: parent.fullName, phone: val(parent.phone), altPhone: val(parent.altPhone), occupation: val(parent.occupation), qualification: val(parent.qualification) });
    setUid("");
  }, [parent]);
  if (!parent) return null;
  const t = (k: keyof typeof f) => ({ value: f[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value }) });
  const save = async () => {
    const ok = await run(async () => {
      const fullName = f.fullName.trim();
      let gid = parent.id;
      if (gid) await office.patchGuardian(gid, { fullName, phone: f.phone.trim() || null, altPhone: f.altPhone.trim() || null, occupation: f.occupation.trim() || null, qualification: f.qualification.trim() || null });
      else {
        const opt = Object.fromEntries((["phone", "altPhone", "occupation", "qualification"] as const).map((k) => [k, f[k].trim()]).filter(([, v]) => v));
        gid = (await office.addGuardian(studentId, { fullName, relationship: f.relationship, ...opt })).guardianId;
      }
      if (uid && gid) await office.saveAadhaar(studentId, gid, uid);
    }, { title: "Parent saved" });
    if (ok) { onDone(); onClose(); }
  };
  return (
    <Modal open onClose={onClose} title={parent.id ? "Edit parent" : "Add parent"}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={f.fullName.trim().length < 2 || !uidOk(uid)} onClick={save}>Save</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Full name" className="sm:col-span-2"><Input {...t("fullName")} /></Field>
        {!parent.id && <Field label="Relationship"><Select value={f.relationship} onChange={(e) => setF({ ...f, relationship: e.target.value })}><option value="FATHER">Father</option><option value="MOTHER">Mother</option><option value="GUARDIAN">Guardian</option><option value="OTHER">Other</option></Select></Field>}
        <Field label="Mobile"><Input inputMode="tel" {...t("phone")} /></Field>
        <Field label="Other mobile"><Input inputMode="tel" {...t("altPhone")} /></Field>
        <Field label="Occupation"><Input {...t("occupation")} /></Field>
        <Field label="Qualification"><Input {...t("qualification")} /></Field>
        <Field label={parent.id ? "New Aadhaar number" : "Aadhaar number"} hint={parent.id ? "Leave empty to keep the saved one" : "Optional. Stored encrypted."}><Input inputMode="numeric" autoComplete="off" value={uid} onChange={(e) => setUid(groupAadhaar(e.target.value))} placeholder="12 digits" /></Field>
      </div>
    </Modal>
  );
}

/** Hidden until clicked; the server records who looked. */
export function useAadhaar(studentId: string) {
  const { run, busy } = useAction();
  const [full, setFull] = useState<{ student: string | null; guardians: Record<string, string | null> } | null>(null);
  useEffect(() => setFull(null), [studentId]);
  return { full, busy, hide: () => setFull(null), toggle: () => { if (full) setFull(null); else run(async () => setFull(await office.aadhaar(studentId))); } };
}
export const AadhaarButton = ({ a }: { a: ReturnType<typeof useAadhaar> }) => (
  <Button size="sm" variant="ghost" loading={a.busy} onClick={a.toggle}>{a.full ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />} {a.full ? "Hide Aadhaar" : "Show full Aadhaar"}</Button>
);

/** Button that opens the file picker and hands over the chosen file. */
function Pick({ accept, onFile, children, disabled }: { accept: string; onFile: (f: File) => void; children: React.ReactNode; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={ref} type="file" accept={accept} className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onFile(f); }} />
      <Button size="sm" variant="outline" disabled={disabled} onClick={() => ref.current?.click()}>{children}</Button>
    </>
  );
}

export function DocumentsTab({ studentId, onPhoto }: { studentId: string; onPhoto: () => void }) {
  const d = useApi(() => office.documents(studentId), [studentId]);
  const { run, busy } = useAction();
  const [label, setLabel] = useState("");
  if (d.error) return <ErrorState error={d.error} onRetry={d.reload} />;
  if (!d.data) return <Skeleton className="h-80 rounded-2xl" />;
  const upload = (kind: string, file: File, name?: string) => run(async () => { await office.addDocument(studentId, { kind, label: name, originalSeen: false, file: await documentUpload(file) }); await d.reload(); }, { title: "Document saved" });
  const missing = d.data.checklist.filter((c) => c.required && !c.document).length + d.data.photos.filter((p) => !p.present).length;
  const actions = (x: StudentDoc) => (
    <>
      {x.fileName && <a href={office.documentUrl(studentId, x.id)} className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline"><Download className="h-4 w-4" /> Open</a>}
      <button aria-label={`Remove ${x.label}`} className="p-1.5 text-subtle hover:text-danger" disabled={busy}
        onClick={async () => { if (window.confirm(`Remove "${x.label}"? The saved file is deleted.`)) await run(async () => { await office.removeDocument(studentId, x.id); await d.reload(); }, { title: "Removed" }); }}><Trash2 className="h-4 w-4" /></button>
    </>
  );
  const about = (x: StudentDoc) => `${x.fileName ?? "Original seen, no scan"} · ${x.addedBy}, ${fmtDate(x.createdAt)}`;
  return (
    <div className="grid gap-4 xl:grid-cols-3">
      <Card className="xl:col-span-2">
        <CardHeader title="Admission documents" subtitle={`${d.data.stage} · PDF, JPG or PNG`} action={<Badge tone={missing ? "warning" : "success"}>{missing ? `${missing} missing` : "Complete"}</Badge>} />
        <ul className="divide-y p-2">
          {d.data.checklist.map((c) => (
            <li key={c.kind} className="flex flex-wrap items-center gap-3 px-3 py-3">
              <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-full", c.document ? "bg-success text-primary-fg" : "bg-surface-2 text-subtle")}>{c.document ? <Check className="h-4 w-4" /> : "–"}</span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{c.label} {c.required ? <span className="text-danger">*</span> : <span className="text-xs text-subtle">(optional)</span>}</p>
                {c.document && <p className="truncate text-xs text-muted">{about(c.document)}</p>}
              </div>
              {c.document ? actions(c.document) : <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(async () => { await office.addDocument(studentId, { kind: c.kind, originalSeen: true }); await d.reload(); }, { title: "Marked as seen" })}>Original seen</Button>}
              <Pick accept=".pdf,image/jpeg,image/png" disabled={busy} onFile={(f) => upload(c.kind, f)}><FileUp className="h-4 w-4" /> {c.document ? "Replace" : "Upload"}</Pick>
            </li>
          ))}
          {d.data.others.map((x) => (
            <li key={x.id} className="flex items-center gap-3 px-3 py-3">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-success text-primary-fg"><Check className="h-4 w-4" /></span>
              <div className="min-w-0 flex-1"><p className="text-sm font-medium">{x.label}</p><p className="truncate text-xs text-muted">{about(x)}</p></div>
              {actions(x)}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-2 border-t p-4">
          <div className="min-w-[220px] flex-1"><Input value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} placeholder="Other document, e.g. Income certificate" aria-label="Other document name" /></div>
          <Pick accept=".pdf,image/jpeg,image/png" disabled={busy || label.trim().length < 2} onFile={async (f) => { if (await upload("OTHER", f, label.trim())) setLabel(""); }}><Plus className="h-4 w-4" /> Add document</Pick>
        </div>
      </Card>
      <Card>
        <CardHeader title="Photos" subtitle="Student and parents" />
        <ul className="divide-y p-2">
          {d.data.photos.map((p) => (
            <li key={p.guardianId ?? "student"} className="flex items-center gap-3 px-3 py-3">
              <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{p.name}</p><p className="text-xs text-muted">{p.who.toLowerCase()} · {p.present ? "photo saved" : <span className="text-warning">photo missing</span>}</p></div>
              <Pick accept="image/jpeg,image/png" disabled={busy} onFile={(f) => run(async () => { await office.savePhoto(studentId, p.guardianId, await imageUpload(f, 800)); await d.reload(); onPhoto(); }, { title: "Photo saved" })}><Camera className="h-4 w-4" /> {p.present ? "Change" : "Add"}</Pick>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
