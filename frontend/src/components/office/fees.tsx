"use client";
import { useEffect, useState } from "react";
import { BellRing, Download, Landmark, Plus, Search, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { useApi, useDebounced } from "@/lib/hooks";
import type { FeeInvoice, SchoolProfile } from "@/lib/types";
import { office, whatsappLink, type FeeItem, type ReminderCount } from "@/lib/office";
import { addDaysIso, cn, downloadCsv, fmtDate, money, todayIso } from "@/lib/utils";
import { Badge, Button, Card, CardHeader, ErrorState, Field, Input, Modal, Switch, TableSkeleton } from "@/components/ui";
import { useAction, useToast } from "@/components/ui/toast";

const digits = (s: string) => s.replace(/\D/g, "").slice(0, 8);

export function ClassDuesTab({ onOpenClass }: { onOpenClass: (gradeId: string) => void }) {
  const list = useApi(() => office.classDues());
  if (list.error) return <ErrorState error={list.error} onRetry={list.reload} />;
  const rows = list.data ?? [], total = (k: "students" | "billed" | "concession" | "collected" | "pending" | "pastDues" | "overdue" | "studentsWithDues") => rows.reduce((a, r) => a + r[k], 0);
  return (
    <Card>
      <CardHeader title="Class-wise dues & collection" subtitle="This academic year; dues left from earlier years are in their own column. Click a class to see its students."
        action={<Button size="sm" variant="outline" disabled={!rows.length} onClick={() => downloadCsv(`class-wise-dues-${todayIso()}.csv`, rows.map((r) => ({ class: r.name, students: r.students, concession: r.concession, fee_after_concession: r.billed, collected: r.collected, pending: r.pending, past_year_dues: r.pastDues, overdue: r.overdue, students_with_dues: r.studentsWithDues })))}><Download className="h-4 w-4" /> Download</Button>} />
      {!list.data ? <TableSkeleton /> : (
        <div className="mt-3 overflow-x-auto"><table className="table-base">
          <thead><tr><th>Class</th><th className="text-right">Students</th><th className="text-right">Concession</th><th className="text-right">Fee</th><th className="text-right">Collected</th><th className="text-right">Pending</th><th className="text-right">Past years</th><th className="text-right">Overdue</th><th className="text-right">Students with dues</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.gradeId}>
                <td><button className="font-semibold text-primary hover:underline" onClick={() => onOpenClass(r.gradeId)}>{r.name}</button></td>
                <td className="text-right tabular-nums">{r.students}</td><td className="text-right tabular-nums">{money(r.concession)}</td><td className="text-right tabular-nums">{money(r.billed)}</td>
                <td className="text-right tabular-nums text-success">{money(r.collected)}</td><td className="text-right font-semibold tabular-nums">{money(r.pending)}</td><td className="text-right tabular-nums">{money(r.pastDues)}</td>
                <td className={cn("text-right tabular-nums", r.overdue > 0 && "text-danger")}>{money(r.overdue)}</td><td className="text-right tabular-nums">{r.studentsWithDues}</td>
              </tr>
            ))}
            <tr className="font-bold"><td>Total</td><td className="text-right tabular-nums">{total("students")}</td>{(["concession", "billed", "collected", "pending", "pastDues", "overdue"] as const).map((k) => <td key={k} className="text-right tabular-nums">{money(total(k))}</td>)}<td className="text-right tabular-nums">{total("studentsWithDues")}</td></tr>
          </tbody>
        </table></div>
      )}
    </Card>
  );
}

export interface FeeStudent { id: string; name: string; className?: string; isStaffWard?: boolean }

/** A fee for one student in any number of installments: late admission, a special arrangement, or one full payment. */
export function AddFeeModal({ open, student, onClose, onDone }: { open: boolean; student?: FeeStudent; onClose: () => void; onDone: () => void }) {
  const sch = useApi(() => api.admin.school());
  const { run, busy } = useAction();
  const [who, setWho] = useState<FeeStudent | null>(null);
  const [q, setQ] = useState(""); const dq = useDebounced(q);
  const found = useApi(() => (open && !who && dq.trim() ? api.students.list({ q: dq, pageSize: 6 }) : Promise.resolve(null)), [open, who, dq]);
  const [items, setItems] = useState<{ installment: string; dueDate: string; amount: string }[]>([]);
  const [ward, setWard] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => { if (open) { setWho(student ?? null); setWard(!!student?.isStaffWard); setQ(""); setNote(""); setItems([{ installment: "Tuition fee", dueDate: addDaysIso(todayIso(), 15), amount: "" }]); } }, [open, student?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const pct = sch.data?.staffWardPercent ?? 35;
  const total = items.reduce((a, i) => a + Number(i.amount || 0), 0), off = ward ? items.reduce((a, i) => a + Math.round((Number(i.amount || 0) * pct) / 100), 0) : 0;
  const ok = !!who && items.every((i) => i.installment.trim() && i.dueDate && Number(i.amount) > 0) && new Set(items.map((i) => i.installment.trim().toLowerCase())).size === items.length;
  const upd = (k: number, p: Partial<(typeof items)[number]>) => setItems(items.map((x, j) => (j === k ? { ...x, ...p } : x)));
  const save = async () => {
    const body = { studentId: who!.id, staffConcession: ward, note: note.trim() || undefined, items: items.map((i): FeeItem => ({ installment: i.installment.trim(), dueDate: i.dueDate, amount: Number(i.amount) })) };
    if (await run(() => office.addFee(body), { title: "Fee added", description: `${who!.name}: ${money(total - off)}` })) onDone();
  };
  return (
    <Modal open={open} onClose={onClose} size="lg" title="Add fee for one student" subtitle="For a late admission or a special arrangement. Use as many installments as you agreed."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!ok} onClick={save}>Add fee</Button></>}>
      <div className="grid gap-4">
        {who ? <div className="flex items-center justify-between rounded-xl bg-surface-2 px-4 py-3"><div><p className="font-semibold">{who.name}</p><p className="text-xs text-muted">{who.className}</p></div>{!student && <Button size="sm" variant="ghost" onClick={() => setWho(null)}>Change</Button>}</div> : (
          <div>
            <Field label="Student"><Input icon={<Search className="h-4 w-4" />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, admission no. or parent's mobile" autoFocus /></Field>
            {found.data && <div className="mt-2 rounded-xl border">{found.data.items.length ? found.data.items.map((s) => <button key={s.id} type="button" className="flex w-full justify-between px-3 py-2 text-left text-sm hover:bg-surface-2" onClick={() => { const w = !!(s as { isStaffWard?: boolean }).isStaffWard; setWho({ id: s.id, name: s.fullName, className: s.className, isStaffWard: w }); setWard(w); }}><span className="font-medium">{s.fullName}</span><span className="text-xs text-subtle">{s.className} · {s.admissionNumber}</span></button>) : <p className="px-3 py-2 text-sm text-muted">No student found</p>}</div>}
          </div>
        )}
        <div className="space-y-2">
          <p className="label">Installments</p>
          {items.map((i, k) => (
            <div key={k} className="flex flex-wrap gap-2 sm:flex-nowrap">
              <Input aria-label={`Fee ${k + 1} name`} value={i.installment} maxLength={60} onChange={(e) => upd(k, { installment: e.target.value })} />
              <Input aria-label={`Fee ${k + 1} due date`} type="date" className="w-40" value={i.dueDate} onChange={(e) => upd(k, { dueDate: e.target.value })} />
              <Input aria-label={`Fee ${k + 1} amount`} inputMode="numeric" className="w-32" placeholder="₹ amount" value={i.amount} onChange={(e) => upd(k, { amount: digits(e.target.value) })} />
              {items.length > 1 && <Button size="sm" variant="ghost" aria-label="Remove installment" onClick={() => setItems(items.filter((_, j) => j !== k))}>✕</Button>}
            </div>
          ))}
          {items.length < 12 && <Button size="sm" variant="ghost" onClick={() => setItems([...items, { installment: `Installment ${items.length + 1}`, dueDate: addDaysIso(items[items.length - 1].dueDate || todayIso(), 90), amount: "" }])}><Plus className="h-4 w-4" /> Add installment</Button>}
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={ward} onChange={(e) => setWard(e.target.checked)} /> Child of a teacher / staff member ({pct}% concession)</label>
        <Field label="Note (optional)"><Input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Late admission from November" /></Field>
        {total > 0 && <p className="rounded-xl bg-surface-2 px-4 py-3 text-sm">Total {money(total)}{off > 0 && <> − concession {money(off)}</>} = <b>{money(total - off)}</b></p>}
      </div>
    </Modal>
  );
}

/** Change or remove one student's fee. */
export function EditFeeModal({ fee, onClose, onDone }: { fee: (FeeInvoice & { studentName?: string }) | null; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction();
  const [f, setF] = useState({ installment: "", dueDate: "", amount: "", concession: "" });
  useEffect(() => { if (fee) setF({ installment: fee.installment, dueDate: fee.dueDate, amount: String(fee.amount), concession: String(fee.concession) }); }, [fee]);
  if (!fee) return null;
  const a = Number(f.amount || 0), c = Number(f.concession || 0);
  const problem = c > a ? "The concession is more than the fee" : a - c < fee.paid ? `${money(fee.paid)} is already paid, so the fee cannot be lower` : "";
  return (
    <Modal open onClose={onClose} title="Edit fee" subtitle={fee.studentName}
      footer={<>
        {fee.paid === 0 && <Button variant="danger" className="mr-auto" loading={busy} onClick={async () => { if (window.confirm(`Remove "${fee.installment}" (${money(fee.amount - fee.concession)})?`) && await run(() => office.removeFee(fee.id), { title: "Fee removed" })) onDone(); }}><Trash2 className="h-4 w-4" /> Remove</Button>}
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button loading={busy} disabled={!!problem || !f.installment.trim() || !f.dueDate} onClick={async () => { if (await run(() => office.editFee(fee.id, { ...(f.installment.trim() !== fee.installment ? { installment: f.installment.trim() } : {}), dueDate: f.dueDate, amount: a, concession: c }), { title: "Fee changed" })) onDone(); }}>Save</Button>
      </>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name"><Input value={f.installment} maxLength={60} onChange={(e) => setF({ ...f, installment: e.target.value })} /></Field>
        <Field label="Due date"><Input type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
        <Field label="Fee (₹)"><Input inputMode="numeric" value={f.amount} onChange={(e) => setF({ ...f, amount: digits(e.target.value) })} /></Field>
        <Field label="Concession (₹)"><Input inputMode="numeric" value={f.concession} onChange={(e) => setF({ ...f, concession: digits(e.target.value) })} /></Field>
        <p className={cn("text-sm sm:col-span-2", problem ? "text-danger" : "text-muted")}>{problem || <>Payable {money(a - c)} · paid {money(fee.paid)} · pending <b>{money(a - c - fee.paid)}</b></>}</p>
      </div>
    </Modal>
  );
}

export function WardSwitch({ studentId, on, onDone }: { studentId: string; on: boolean; onDone: () => void }) {
  const sch = useApi(() => api.admin.school());
  const { run } = useAction(), toast = useToast(), pct = sch.data?.staffWardPercent ?? 35;
  const change = async (v: boolean) => {
    if (v && !window.confirm(`Give the ${pct}% staff concession on this year's fees that have no concession yet?`)) return;
    let r: { updated: number; skipped: number } | undefined;
    if (await run(async () => { r = await office.staffWard(studentId, v); })) {
      toast({ kind: "success", title: v ? `${pct}% given on ${r!.updated} fee${r!.updated === 1 ? "" : "s"}` : "Staff child mark removed", description: v ? (r!.skipped ? `${r!.skipped} left as they were (they already have a concession, or too much is already paid).` : undefined) : "Concessions already given stay. Use Edit on a fee to change them." });
      onDone();
    }
  };
  return <label className="flex items-center gap-2.5 text-sm"><Switch checked={on} onChange={change} label="Child of staff" /> Teacher / staff child ({pct}%)</label>;
}

export function OverdueMessages() {
  const sch = useApi(() => api.admin.school());
  const { run, busy } = useAction();
  const [count, setCount] = useState<ReminderCount | null>(null);
  return (
    <>
      <Button variant="outline" loading={busy && !count} onClick={() => run(async () => setCount(await office.remind(true)))}><BellRing className="h-4 w-4" /> Message overdue parents</Button>
      <Modal open={!!count} onClose={() => setCount(null)} title="Message parents about overdue fees"
        footer={<><Button variant="outline" onClick={() => setCount(null)}>Close</Button><Button loading={busy} disabled={!count?.messages} onClick={async () => { if (await run(() => office.remind(false), { title: `${count!.messages} messages sent`, description: "Parents see them when they sign in." })) setCount(null); }}>Send {count?.messages || ""} messages</Button></>}>
        {count && <div className="space-y-3 text-sm">
          <p><b>{count.overdueStudents}</b> students have overdue fees. <b>{count.messages}</b> messages will be sent now{count.sentRecently > 0 && <>; {count.sentRecently} were already messaged in the last {count.everyDays} days</>}.</p>
          {count.withoutParentLogin > 0 && <p className="rounded-xl bg-warning-soft px-3 py-2 text-warning">{count.withoutParentLogin} of these students have no parent login, so their parents will not see the message. Create logins in Settings → Users, or use the WhatsApp button in the list.</p>}
          <p className="text-muted">Automatic messages are <b>{sch.data?.autoFeeReminders ? "on" : "off"}</b>{sch.data?.autoFeeReminders ? ` (every ${sch.data.feeReminderDays} days while a fee is overdue)` : ""}. The admin can change this in Settings → School profile. SMS is not connected.</p>
        </div>}
      </Modal>
    </>
  );
}

export function feeReminderLink(i: { studentName: string; className: string; installment: string; balance: number; dueDate: string; guardianPhone?: string }, school: string) {
  return whatsappLink(i.guardianPhone, `Dear Parent,\nThe fee "${i.installment}" of ${i.studentName} (${i.className}) is pending: ${money(i.balance)}, due date ${fmtDate(i.dueDate)}.\nPlease pay at the earliest. If already paid, please ignore this message.\n- ${school}`);
}

/** The school's bank account and UPI, for parents who pay online. */
export function PayToSchool({ sch, amount, note }: { sch?: SchoolProfile; amount?: number; note?: string }) {
  if (!sch?.bankAccountNo && !sch?.upiId) return null;
  const upi = sch.upiId ? `upi://pay?pa=${encodeURIComponent(sch.upiId)}&pn=${encodeURIComponent(sch.bankAccountName || sch.name)}${amount ? `&am=${amount}` : ""}&cu=INR${note ? `&tn=${encodeURIComponent(note.slice(0, 60))}` : ""}` : "";
  return (
    <Card className="mb-5 p-5">
      <p className="flex items-center gap-2 font-semibold"><Landmark className="h-4 w-4 text-primary" /> Pay online to the school</p>
      <div className="mt-3 grid gap-4 text-sm sm:grid-cols-2">
        {sch.bankAccountNo && <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">{[["Account name", sch.bankAccountName || sch.name], ["Account no.", sch.bankAccountNo], ["IFSC", sch.bankIfsc], ["Bank", [sch.bankName, sch.bankBranch].filter(Boolean).join(", ")]].filter(([, v]) => v).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="font-semibold">{v}</dd></div>)}</dl>}
        {sch.upiId && <div><p className="text-muted">UPI ID</p><p className="font-mono font-semibold">{sch.upiId}</p><a href={upi} className="mt-2 inline-block rounded-xl bg-primary px-4 py-2 font-semibold text-primary-fg sm:hidden">Pay with a UPI app</a></div>}
      </div>
      <p className="mt-3 text-xs text-muted">After paying, send the transaction number to the school office. The office records it and your receipt appears here. <Badge>Not automatic</Badge></p>
    </Card>
  );
}
