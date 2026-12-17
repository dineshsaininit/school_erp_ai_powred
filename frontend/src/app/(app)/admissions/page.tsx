"use client";
import { useState } from "react";
import { ArrowRight, Globe, Megaphone, Phone, Plus, Search, Footprints, UserPlus, Users2 } from "lucide-react";
import { screeningAllowed, stageForClassName } from "@/lib/stages";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { AdmissionApplication, AdmissionStage } from "@/lib/types";
import { cn, fmtDate, relativeDays } from "@/lib/utils";
import { Avatar, Badge, Button, Card, Field, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { useToast } from "@/components/ui/toast";

const STAGES: { id: AdmissionStage; label: string; color: string; hint: string }[] = [
  { id: "INQUIRY", label: "Inquiry", color: "var(--series-1)", hint: "New leads" },
  { id: "APPLICATION", label: "Application", color: "var(--series-7)", hint: "Form submitted" },
  { id: "VERIFICATION", label: "Document check", color: "var(--series-4)", hint: "Birth cert., TC, photos" },
  { id: "DECISION", label: "Decision", color: "var(--series-2)", hint: "Review and approval" },
  { id: "ENROLLED", label: "Enrolled", color: "var(--series-3)", hint: "Admission confirmed" },
];
const SRC = { WALK_IN: [Footprints, "Walk-in"], WEBSITE: [Globe, "Website"], REFERRAL: [Users2, "Referral"], SOCIAL: [Megaphone, "Social"] } as const;

export default function AdmissionsPage() {
  const toast = useToast();
  const list = useApi(() => api.admissions.list());
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<AdmissionStage | null>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<AdmissionApplication | null>(null);

  const move = async (id: string, stage: AdmissionStage) => {
    const a = list.data?.find((x) => x.id === id);
    if (!a || a.stage === stage) return;
    const before = list.data!;
    list.setData(before.map((x) => (x.id === id ? { ...x, stage } : x)));
    try { await api.admissions.move(id, stage); }
    catch (e) { list.setData(before); toast({ kind: "error", title: "Not moved", description: (e as Error).message }); return; }
    toast({ kind: stage === "ENROLLED" ? "success" : "info", title: `${a.applicantName} → ${STAGES.find((s) => s.id === stage)!.label}`, description: stage === "ENROLLED" ? "Student record and enrollment can now be created." : undefined });
  };
  const items = (list.data ?? []).filter((a) => !q || a.applicantName.toLowerCase().includes(q.toLowerCase()) || a.guardianName.toLowerCase().includes(q.toLowerCase()));
  const total = list.data?.length ?? 0;

  return (
    <>
      <PageHeader title="Admissions" subtitle="Inquiry → application → verification → decision → enrollment"
        actions={<>
          <div className="w-64"><Input icon={<Search className="h-4 w-4" />} placeholder="Search applicants…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" /> New inquiry</Button>
        </>} />

      {/* funnel */}
      <Card className="mb-5 p-5">
        <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
          {STAGES.map((s, i) => {
            const n = list.data?.filter((a) => a.stage === s.id).length ?? 0;
            return (
              <div key={s.id} className="relative">
                <p className="text-xs font-semibold text-muted">{s.label}</p>
                <p className="font-display text-3xl font-bold">{n}</p>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full transition-all" style={{ width: `${total ? (100 * n) / total : 0}%`, background: s.color }} /></div>
                {i < 4 && <ArrowRight className="absolute -right-3 top-6 hidden h-4 w-4 text-subtle md:block" />}
              </div>
            );
          })}
        </div>
      </Card>

      {!list.data ? <div className="grid gap-4 lg:grid-cols-5">{STAGES.map((s) => <Skeleton key={s.id} className="h-96 rounded-2xl" />)}</div> : (
        <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-4 lg:mx-0 lg:grid lg:grid-cols-5 lg:px-0">
          {STAGES.map((s) => {
            const col = items.filter((a) => a.stage === s.id);
            return (
              <div key={s.id} onDragOver={(e) => { e.preventDefault(); setOver(s.id); }} onDragLeave={() => setOver(null)}
                onDrop={() => { if (drag) move(drag, s.id); setDrag(null); setOver(null); }}
                className={cn("flex min-w-[260px] flex-col rounded-2xl border bg-surface-2/60 p-3 transition lg:min-w-0", over === s.id && "border-primary bg-primary-soft/50")}>
                <div className="mb-3 flex items-center justify-between px-1">
                  <div className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: s.color }} /><p className="text-sm font-bold">{s.label}</p><span className="rounded-full bg-surface px-2 text-xs font-semibold text-muted">{col.length}</span></div>
                </div>
                <p className="mb-3 px-1 text-[11px] text-subtle">{s.hint}</p>
                <div className="flex-1 space-y-2.5">
                  {col.map((a) => {
                    const [I, l] = SRC[a.source];
                    return (
                      <div key={a.id} draggable onDragStart={() => setDrag(a.id)} onDragEnd={() => setDrag(null)} onClick={() => setSel(a)}
                        className={cn("cursor-grab rounded-xl border bg-surface p-3.5 shadow-card transition hover:-translate-y-0.5 hover:shadow-lift active:cursor-grabbing", drag === a.id && "opacity-40")}>
                        <div className="flex items-center gap-2.5"><Avatar name={a.applicantName} size={32} /><div className="min-w-0"><p className="truncate text-sm font-semibold">{a.applicantName}</p><p className="text-xs text-muted">{a.gradeApplied}</p></div></div>
                        <div className="mt-3 flex items-center justify-between text-[11px] text-subtle">
                          <span className="flex items-center gap-1"><I className="h-3.5 w-3.5" /> {l}</span>
                          <span className="truncate pl-2">{relativeDays(a.createdAt)}</span>
                        </div>
                        {a.score != null && screeningAllowed(stageForClassName(a.gradeApplied)) && <div className="mt-2"><Badge tone={a.score >= 80 ? "success" : "info"}>Interaction {a.score}/100</Badge></div>}
                      </div>
                    );
                  })}
                  {!col.length && <div className="rounded-xl border border-dashed py-8 text-center text-xs text-subtle">Drop here</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Modal open={!!sel} onClose={() => setSel(null)} title={sel?.applicantName} subtitle={sel ? `Applied for ${sel.gradeApplied} · ${fmtDate(sel.createdAt)}` : ""}
        footer={sel && <>
          <Button variant="outline" onClick={() => setSel(null)}>Close</Button>
          {sel.stage !== "ENROLLED" && <Button onClick={() => { const i = STAGES.findIndex((s) => s.id === sel.stage); move(sel.id, STAGES[i + 1].id); setSel(null); }}>Move to {STAGES[STAGES.findIndex((s) => s.id === sel.stage) + 1]?.label} <ArrowRight className="h-4 w-4" /></Button>}
        </>}>
        {sel && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-3">
              {[["Guardian", sel.guardianName], ["Phone", sel.phone], ["Source", SRC[sel.source][1]], ["Stage", STAGES.find((s) => s.id === sel.stage)?.label]].map(([k, v]) => <div key={k} className="rounded-xl bg-surface-2 p-3"><p className="text-[11px] text-muted">{k}</p><p className="font-semibold">{v}</p></div>)}
            </div>
            {(sel.referenceNo || sel.note) && (
              <div className="rounded-xl border p-3">
                {sel.referenceNo && <p className="text-xs text-muted">Reference <span className="font-mono text-fg">{sel.referenceNo}</span></p>}
                {sel.note && <p className="mt-1 whitespace-pre-line">{sel.note}</p>}
              </div>
            )}
            <div>
              <p className="label">Document checklist</p>
              {["Birth certificate", "Previous school leaving certificate", "Passport-size photographs", "Address proof"].map((d, i) => (
                <label key={d} className="flex items-center gap-2.5 border-b py-2.5 last:border-0"><input type="checkbox" defaultChecked={STAGES.findIndex((s) => s.id === sel.stage) >= 2 || i === 2} className="h-4 w-4 accent-[rgb(var(--primary))]" />{d}</label>
              ))}
            </div>
            <a href={`tel:${sel.phone}`} className="inline-flex items-center gap-1.5 text-primary"><Phone className="h-4 w-4" /> Call guardian</a>
          </div>
        )}
      </Modal>

      <NewInquiry open={open} onClose={() => setOpen(false)} onSaved={(a) => { list.setData([a, ...(list.data ?? [])]); setOpen(false); toast({ kind: "success", title: "Inquiry added", description: `${a.applicantName} · ${a.gradeApplied}` }); }} />
    </>
  );
}

function NewInquiry({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (a: AdmissionApplication) => void }) {
  const [f, setF] = useState({ applicantName: "", gradeApplied: "Nursery", guardianName: "", phone: "", source: "WALK_IN" as AdmissionApplication["source"] });
  const [saving, setSaving] = useState(false);
  const ok = f.applicantName.trim().length > 1 && f.guardianName.trim().length > 1 && f.phone.trim().length >= 10;
  return (
    <Modal open={open} onClose={onClose} title={<span className="flex items-center gap-2"><UserPlus className="h-5 w-5 text-primary" /> New admission inquiry</span>}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!ok} loading={saving} onClick={async () => { setSaving(true); const a = await api.admissions.create(f); setSaving(false); setF({ ...f, applicantName: "", guardianName: "", phone: "" }); onSaved(a); }}>Add inquiry</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Child’s name" className="sm:col-span-2"><Input value={f.applicantName} onChange={(e) => setF({ ...f, applicantName: e.target.value })} /></Field>
        <Field label="Class applied for"><Select value={f.gradeApplied} onChange={(e) => setF({ ...f, gradeApplied: e.target.value })}>{["Nursery", "Jr. KG", "Sr. KG", ...Array.from({ length: 10 }, (_, i) => `Class ${i + 1}`)].map((g) => <option key={g}>{g}</option>)}</Select></Field>
        <Field label="Source"><Select value={f.source} onChange={(e) => setF({ ...f, source: e.target.value as AdmissionApplication["source"] })}><option value="WALK_IN">Walk-in</option><option value="WEBSITE">Website</option><option value="REFERRAL">Referral</option><option value="SOCIAL">Social media</option></Select></Field>
        <Field label="Guardian name"><Input value={f.guardianName} onChange={(e) => setF({ ...f, guardianName: e.target.value })} /></Field>
        <Field label="Phone"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="+91" /></Field>
      </div>
    </Modal>
  );
}
