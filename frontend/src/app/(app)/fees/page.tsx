"use client";
import { useEffect, useState } from "react";
import {
  BadgeIndianRupee, Banknote, CheckCircle2, CreditCard, Download, Landmark, Printer, Receipt, Search, Smartphone, TriangleAlert, Wallet,
} from "lucide-react";
import { api } from "@/lib/api";
import { useApi, useDebounced, useAcademicYear } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import type { BillResult, FeeComponent, FeeInvoice, Payment } from "@/lib/types";
import { addDaysIso, cn, compactMoney, downloadCsv, fmtDate, money, todayIso } from "@/lib/utils";
import { Avatar, Badge, Button, Card, CardHeader, Field, Input, Modal, PageHeader, Pagination, Select, Skeleton, StatCard, TableSkeleton, Tabs } from "@/components/ui";
import { Bars, Donut, Legend, S } from "@/components/charts";
import { FeeStatusBadge } from "@/components/ui/domain";
import { LogoMark } from "@/components/layout/Logo";
import { SCHOOL } from "@/lib/school";
import { useAction, useToast } from "@/components/ui/toast";

type Inv = FeeInvoice & { studentName: string; admissionNumber: string; className: string; balance: number };
type Pay = Payment & { studentName?: string; admissionNumber?: string; className?: string };

export default function FeesPage() {
  const { user } = useAuth();
  return user?.role === "PARENT" ? <ParentFees /> : <OfficeFees />;
}

function OfficeFees() {
  const ay = useAcademicYear();
  const [tab, setTab] = useState<"overview" | "dues" | "receipts" | "structure">("overview");
  const [collect, setCollect] = useState<Inv | null>(null);
  const [receipt, setReceipt] = useState<Pay | null>(null);
  return (
    <>
      <PageHeader title="Fee Management" subtitle={`Collections, dues, concessions and receipts${ay ? ` · AY ${ay}` : ""}`}
        actions={<Button onClick={() => setTab("dues")}><BadgeIndianRupee className="h-4 w-4" /> Collect fee</Button>} />
      <Tabs className="mb-5" value={tab} onChange={setTab} items={[{ value: "overview", label: "Overview" }, { value: "dues", label: "Dues & collection" }, { value: "receipts", label: "Receipts" }, { value: "structure", label: "Fee structure" }]} />
      {tab === "overview" && <FeeOverview />}
      {tab === "dues" && <Dues onCollect={setCollect} />}
      {tab === "receipts" && <Receipts onOpen={setReceipt} />}
      {tab === "structure" && <Structure />}
      <CollectModal inv={collect} onClose={() => setCollect(null)} onDone={(p) => { setCollect(null); setReceipt(p); }} />
      <ReceiptModal p={receipt} onClose={() => setReceipt(null)} />
    </>
  );
}

function FeeOverview() {
  const f = useApi(() => api.fees.summary());
  const d = f.data;
  if (!d) return <Skeleton className="h-96 rounded-2xl" />;
  if (!d.billed) return (
    <Card className="p-10 text-center">
      <Receipt className="mx-auto h-10 w-10 text-subtle" />
      <p className="mt-3 font-display text-lg font-semibold">No fees billed yet</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-muted">Set your fee amounts and bill the students in the <b>Fee structure</b> tab. Collections and dues appear here after that.</p>
    </Card>
  );
  const pct = (a: number, b: number) => (b ? Math.round((100 * a) / b) : 0);
  return (
    <>
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard label="Total billed" value={compactMoney(d.billed)} icon={<Receipt className="h-5 w-5" />} hint="After concessions" />
        <StatCard label="Collected" value={compactMoney(d.collected)} icon={<Wallet className="h-5 w-5" />} accent="success" hint={`${pct(d.collected, d.billed)}% of billed`} />
        <StatCard label="Overdue" value={compactMoney(d.overdue)} icon={<TriangleAlert className="h-5 w-5" />} accent="danger" hint={`${d.defaulters} students with overdue installments`} />
        <StatCard label="Concessions given" value={compactMoney(d.concessions)} icon={<BadgeIndianRupee className="h-5 w-5" />} accent="violet" />
      </div>
      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Billed vs collected by class" action={<Legend items={[{ label: "Billed", color: S(1) }, { label: "Collected", color: S(3) }]} />} />
          <div className="px-3 pb-4 pt-2"><Bars data={d.byGrade} x="grade" series={[{ key: "billed", label: "Billed", color: S(1) }, { key: "collected", label: "Collected", color: S(3) }]} format={compactMoney} height={280} /></div>
        </Card>
        <Card>
          <CardHeader title="Payment modes" />
          <div className="p-5">
            <Donut height={200} format={money} data={d.modes.map((m, i) => ({ name: m.mode.replace("_", " "), value: m.amount, color: S(i + 1) }))} center={<div><p className="text-[11px] text-muted">Digital</p><p className="font-display text-xl font-bold">{pct(d.modes.filter((m) => m.mode !== "CASH" && m.mode !== "CHEQUE").reduce((a, m) => a + m.amount, 0), d.collected)}%</p></div>} />
            <Legend className="mt-4 justify-center" items={d.modes.map((m, i) => ({ label: m.mode.replace("_", " "), color: S(i + 1) }))} />
          </div>
        </Card>
      </div>
      <Card className="mt-4">
        <CardHeader title="Monthly collection" subtitle="This academic year" />
        <div className="px-3 pb-4 pt-2"><Bars data={d.months} x="month" series={[{ key: "collected", label: "Collected", color: S(1) }]} format={compactMoney} barSize={44} height={240} /></div>
      </Card>
    </>
  );
}

function Dues({ onCollect }: { onCollect: (i: Inv) => void }) {
  const [status, setStatus] = useState<"" | FeeInvoice["status"]>("OVERDUE");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const dq = useDebounced(q);
  useEffect(() => setPage(1), [status, dq]);
  const list = useApi(() => api.fees.invoices({ status: status || undefined, q: dq, page, pageSize: 15 }), [status, dq, page]);
  return (
    <Card>
      <div className="flex flex-col gap-3 border-b p-4 sm:flex-row">
        <div className="flex-1"><Input icon={<Search className="h-4 w-4" />} placeholder="Search student or admission no…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="sm:w-44" aria-label="Status"><option value="">All statuses</option><option value="OVERDUE">Overdue</option><option value="PENDING">Pending</option><option value="PARTIAL">Partial</option><option value="PAID">Paid</option></Select>
        <Button variant="outline" disabled={!list.data?.items.length} onClick={() => list.data && downloadCsv(`fee-dues-${todayIso()}.csv`, list.data.items.map((x) => ({ student: x.studentName, admission: x.admissionNumber, class: x.className, installment: x.installment, due: x.dueDate, balance: x.balance, status: x.status })))}><Download className="h-4 w-4" /> Download list</Button>
      </div>
      {!list.data ? <TableSkeleton /> : (
        <div className={cn("overflow-x-auto", list.loading && "opacity-60")}><table className="table-base">
          <thead><tr><th>Student</th><th>Class</th><th>Installment</th><th>Due date</th><th className="text-right">Net amount</th><th className="text-right">Balance</th><th>Status</th><th /></tr></thead>
          <tbody>{list.data.items.map((i) => (
            <tr key={i.id}>
              <td><div className="flex items-center gap-2.5"><Avatar name={i.studentName} size={32} /><div><p className="font-medium">{i.studentName}</p><p className="text-xs text-subtle">{i.admissionNumber}</p></div></div></td>
              <td>{i.className}</td><td>{i.installment}</td><td>{fmtDate(i.dueDate)}</td>
              <td className="text-right tabular-nums">{money(i.amount - i.concession)}</td>
              <td className={cn("text-right font-semibold tabular-nums", i.balance > 0 ? "text-danger" : "text-success")}>{money(i.balance)}</td>
              <td><FeeStatusBadge s={i.status} /></td>
              <td className="text-right">{i.balance > 0 && <Button size="sm" onClick={() => onCollect(i)}>Collect</Button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {list.data && <Pagination page={page} pageSize={15} total={list.data.total} onPage={setPage} />}
    </Card>
  );
}

function Receipts({ onOpen }: { onOpen: (p: Pay) => void }) {
  const [page, setPage] = useState(1);
  const list = useApi(() => api.fees.payments({ page, pageSize: 15 }), [page]);
  return (
    <Card>
      <CardHeader title="Payment receipts" action={<Button size="sm" variant="outline" onClick={async () => { const all = await api.fees.payments({ pageSize: 10000 }); downloadCsv("receipts.csv", all.items.map((p) => ({ receipt: p.receiptNo, date: p.date, student: p.studentName, class: p.className, amount: p.amount, mode: p.mode, collected_by: p.collectedBy }))); }}><Download className="h-4 w-4" /> Export day book</Button>} />
      {!list.data ? <TableSkeleton /> : (
        <div className="mt-3 overflow-x-auto"><table className="table-base">
          <thead><tr><th>Receipt no.</th><th>Date</th><th>Student</th><th>Class</th><th>Mode</th><th className="text-right">Amount</th><th /></tr></thead>
          <tbody>{list.data.items.map((p) => (
            <tr key={p.id}>
              <td className="font-mono text-xs font-semibold">{p.receiptNo}</td><td>{fmtDate(p.date)}</td><td className="font-medium">{p.studentName}</td><td>{p.className}</td>
              <td><Badge tone={p.mode === "CASH" ? "neutral" : "info"}>{p.mode.replace("_", " ")}</Badge></td>
              <td className="text-right font-semibold tabular-nums">{money(p.amount)}</td>
              <td className="text-right"><Button size="sm" variant="ghost" onClick={() => onOpen(p)}><Printer className="h-4 w-4" /></Button></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {list.data && <Pagination page={page} pageSize={15} total={list.data.total} onPage={setPage} />}
    </Card>
  );
}

function Structure() {
  const c = useApi(() => api.fees.components());
  const { run, busy } = useAction();
  const [edit, setEdit] = useState<FeeComponent | "new" | null>(null);
  const [f, setF] = useState({ name: "", amount: "", frequency: "ANNUAL" as FeeComponent["frequency"], optional: false });
  const open = (x: FeeComponent | "new") => { setEdit(x); setF(x === "new" ? { name: "", amount: "", frequency: "ANNUAL", optional: false } : { name: x.name, amount: String(x.amount), frequency: x.frequency, optional: x.optional }); };
  const amt = Number(f.amount);
  const ok = f.name.trim().length > 0 && f.amount !== "" && Number.isInteger(amt) && amt >= 0;
  const save = async () => {
    const body = { name: f.name.trim(), amount: amt, frequency: f.frequency, optional: f.optional };
    if (await run(() => (edit === "new" ? api.admin.addFeeComponent(body) : api.admin.editFeeComponent((edit as FeeComponent).id, body)), { title: "Fee item saved" })) { setEdit(null); c.reload(); }
  };
  const annual = (c.data ?? []).filter((x) => !x.optional && x.frequency !== "ONE_TIME").reduce((a, x) => a + x.amount * (x.frequency === "TERM" ? 3 : 1), 0);
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
      <Card>
        <CardHeader title="Fee items" subtitle="Your list of fee heads (for reference and receipts)" action={<Button size="sm" onClick={() => open("new")}>Add item</Button>} />
        <div className="overflow-x-auto p-2"><table className="table-base">
          <thead><tr><th>Item</th><th>How often</th><th>Type</th><th className="text-right">Amount</th><th /></tr></thead>
          <tbody>
            {c.data?.map((x) => <tr key={x.id}><td className="font-medium">{x.name}</td><td><Badge tone="info">{{ ANNUAL: "yearly", TERM: "per term", ONE_TIME: "one time" }[x.frequency]}</Badge></td><td>{x.optional ? <Badge tone="warning">Optional</Badge> : <Badge>Everyone</Badge>}</td><td className="text-right font-semibold tabular-nums">{money(x.amount)}</td><td className="text-right"><Button size="sm" variant="ghost" onClick={() => open(x)}>Edit</Button></td></tr>)}
            {c.data && !c.data.length && <tr><td colSpan={5} className="py-8 text-center text-muted">No fee items yet. Add tuition, exam fee, etc.</td></tr>}
          </tbody>
        </table></div>
        {annual > 0 && <p className="border-t px-5 py-3 text-sm text-muted">Yearly fee for every student from these items: <b className="text-fg">{money(annual)}</b> (optional and one-time items not counted)</p>}
      </Card>
      <BillStudents suggested={annual} />
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit === "new" ? "Add fee item" : "Edit fee item"}
        footer={<><Button variant="outline" onClick={() => setEdit(null)}>Cancel</Button><Button loading={busy} disabled={!ok} onClick={save}>Save</Button></>}>
        <div className="grid gap-4">
          <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Tuition fee" /></Field>
          <Field label="Amount (₹)"><Input inputMode="numeric" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/\D/g, "") })} /></Field>
          <Field label="How often"><Select value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value as FeeComponent["frequency"] })}><option value="ANNUAL">Once a year</option><option value="TERM">Every term</option><option value="ONE_TIME">One time (e.g. admission)</option></Select></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.optional} onChange={(e) => setF({ ...f, optional: e.target.checked })} /> Optional (only some students pay it, e.g. bus fee)</label>
        </div>
      </Modal>
    </div>
  );
}

function BillStudents({ suggested }: { suggested: number }) {
  const st = useApi(() => api.academics.structure());
  const { run, busy } = useAction();
  const toast = useToast();
  const year = st.data?.years.find((y) => y.isCurrent) ?? st.data?.years.find((y) => y.status === "ACTIVE");
  const grades = (st.data?.grades ?? []).filter((g) => !year || g.academicYearId === year.id).sort((a, b) => a.displayOrder - b.displayOrder);
  const strength = (gid: string) => (st.data?.sections ?? []).filter((s) => s.gradeId === gid).reduce((a, s) => a + (s.strength ?? 0), 0);
  const [gradeId, setGradeId] = useState("");
  const [amount, setAmount] = useState("");
  const y0 = Number(todayIso().slice(0, 4));
  const [inst, setInst] = useState([{ name: "Installment 1", dueDate: addDaysIso(todayIso(), 15) }, { name: "Installment 2", dueDate: `${y0 + 1}-01-31` }]);
  const [preview, setPreview] = useState<BillResult | null>(null);
  useEffect(() => { if (!amount && suggested) setAmount(String(suggested)); }, [suggested, amount]);
  useEffect(() => setPreview(null), [gradeId, amount, inst]);
  const amt = Number(amount);
  const names = inst.map((i) => i.name.trim().toLowerCase());
  const problem = !amount || !(amt > 0) ? "Enter the yearly fee per student" : inst.some((i) => !i.name.trim() || !i.dueDate) ? "Fill every installment name and date" : new Set(names).size !== names.length ? "Installment names must be different" : "";
  const body = { gradeId: gradeId || undefined, annualAmount: amt, installments: inst.map((i) => ({ name: i.name.trim(), dueDate: i.dueDate })) };
  return (
    <Card className="p-5">
      <h3 className="font-display font-semibold">Bill students</h3>
      <p className="mt-1 text-sm text-muted">Creates fee installments for every active student. Students who already have an installment with the same name are skipped, so it is safe to run again.</p>
      <div className="mt-4 grid gap-3">
        <Field label="Class"><Select value={gradeId} onChange={(e) => setGradeId(e.target.value)}>
          <option value="">All classes</option>
          {grades.map((g) => <option key={g.id} value={g.id}>{g.name} · {strength(g.id)} students</option>)}
        </Select></Field>
        <Field label="Yearly fee per student (₹)" hint={suggested ? `From fee items: ${money(suggested)}` : undefined}><Input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))} placeholder="e.g. 24000" /></Field>
        <div>
          <p className="mb-1.5 text-sm font-medium">Installments</p>
          <div className="space-y-2">
            {inst.map((x, k) => (
              <div key={k} className="flex gap-2">
                <Input aria-label={`Installment ${k + 1} name`} value={x.name} onChange={(e) => setInst(inst.map((y, j) => (j === k ? { ...y, name: e.target.value } : y)))} />
                <Input aria-label={`Installment ${k + 1} due date`} type="date" value={x.dueDate} onChange={(e) => setInst(inst.map((y, j) => (j === k ? { ...y, dueDate: e.target.value } : y)))} className="w-40" />
                {inst.length > 1 && <Button variant="ghost" size="sm" aria-label="Remove installment" onClick={() => setInst(inst.filter((_, j) => j !== k))}>✕</Button>}
              </div>
            ))}
          </div>
          {inst.length < 12 && <Button className="mt-2" variant="ghost" size="sm" onClick={() => setInst([...inst, { name: `Installment ${inst.length + 1}`, dueDate: inst[inst.length - 1]?.dueDate ?? todayIso() }])}>+ Add installment</Button>}
        </div>
        {problem && amount && <p className="text-xs text-danger">{problem}</p>}
        {preview && (
          <div className="rounded-xl bg-surface-2 p-3 text-sm">
            {!preview.students ? <>There are no active students in this class.</> : preview.invoices ? <>This will create <b>{preview.invoices}</b> installments for <b>{preview.students}</b> students ({preview.perInstallment.map((v) => money(v)).join(" + ")} each).</> : <>Nothing new to bill: every student already has these installments.</>}
            {preview.skipped > 0 && <> {preview.skipped} already billed will be skipped.</>}
          </div>
        )}
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" loading={busy && !preview} disabled={!!problem} onClick={async () => { let r: BillResult | undefined; if (await run(async () => { r = await api.admin.billStudents({ ...body, dryRun: true }); })) setPreview(r!); }}>Check first</Button>
          <Button className="flex-1" loading={busy && !!preview} disabled={!!problem || !preview || !preview.invoices}
            onClick={async () => { let r: BillResult | undefined; if (await run(async () => { r = await api.admin.billStudents(body); })) { setPreview(null); toast({ kind: "success", title: "Bills created", description: `${r!.invoices} installments for ${r!.students} students. See them under Dues & collection.` }); } }}>Create bills</Button>
        </div>
      </div>
    </Card>
  );
}
function CollectModal({ inv, onClose, onDone }: { inv: Inv | null; onClose: () => void; onDone: (p: Pay) => void }) {
  const toast = useToast();
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState<Payment["mode"]>("UPI");
  const [reference, setReference] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (inv) { setAmount(String(inv.balance)); setReference(""); } }, [inv]);
  const n = Number(amount);
  const needsRef = mode !== "CASH";
  const invalid = !inv || !n || n <= 0 || n > inv.balance || (needsRef && reference.trim().length < 4);
  const submit = async () => {
    if (invalid || !inv) return;
    setSaving(true);
    try {
      const p = await api.fees.collect({ invoiceId: inv.id, amount: n, mode, ...(needsRef ? { reference: reference.trim() } : {}) });
      toast({ kind: "success", title: `${money(n)} received`, description: `Receipt ${p.receiptNo} generated` });
      onDone({ ...p, studentName: inv.studentName, admissionNumber: inv.admissionNumber, className: inv.className });
    } catch (e) {
      toast({ kind: "error", title: "Not saved", description: (e as Error).message });
    } finally {
      setSaving(false);
    }
  };
  const modes: [Payment["mode"], string, typeof Smartphone][] = [["UPI", "UPI", Smartphone], ["CASH", "Cash", Banknote], ["CARD", "Card", CreditCard], ["NET_BANKING", "Net banking", Landmark], ["CHEQUE", "Cheque", Receipt]];
  return (
    <Modal open={!!inv} onClose={onClose} title="Collect fee" subtitle={inv ? `${inv.studentName} · ${inv.className} · ${inv.installment}` : ""}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={saving} disabled={invalid}>Record payment & print receipt</Button></>}>
      {inv && (
        <div className="space-y-5">
          <div className="grid grid-cols-3 gap-2 text-center">
            {[["Net amount", money(inv.amount - inv.concession)], ["Paid", money(inv.paid)], ["Balance", money(inv.balance)]].map(([k, v]) => <div key={k} className="rounded-xl bg-surface-2 py-3"><p className="text-[11px] text-muted">{k}</p><p className="font-bold">{v}</p></div>)}
          </div>
          <Field label="Amount received" error={n > inv.balance ? "Cannot exceed the balance" : undefined}><Input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} className="text-lg font-semibold" /></Field>
          <div>
            <p className="label">Payment mode</p>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {modes.map(([v, l, I]) => <button key={v} type="button" onClick={() => setMode(v)} className={cn("flex flex-col items-center gap-1 rounded-xl border px-2 py-3 text-xs font-semibold transition", mode === v ? "border-primary bg-primary-soft text-primary" : "text-muted hover:border-primary/40")}><I className="h-5 w-5" />{l}</button>)}
            </div>
          </div>
          {needsRef && <Field label={mode === "CHEQUE" ? "Cheque number" : "UPI / bank transaction number"} error={reference && reference.trim().length < 4 ? "Enter the full number" : undefined}><Input value={reference} onChange={(e) => setReference(e.target.value.slice(0, 60))} placeholder={mode === "CHEQUE" ? "e.g. 004512" : "e.g. 412345678901"} /></Field>}
        </div>
      )}
    </Modal>
  );
}

function ReceiptModal({ p, onClose }: { p: Pay | null; onClose: () => void }) {
  const sch = useApi(() => api.admin.school());
  return (
    <Modal open={!!p} onClose={onClose} title="Fee receipt" size="lg" footer={<><Button variant="outline" onClick={onClose}>Close</Button><Button onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button></>}>
      {p && (
        <div className="print-area rounded-2xl border p-6">
          <div className="flex items-center gap-3 border-b pb-4">
            <LogoMark className="h-12 w-12" />
            <div className="flex-1"><p className="font-display font-extrabold">{sch.data?.name ?? SCHOOL.name}</p><p className="text-xs text-muted">{[SCHOOL.society, sch.data?.address || SCHOOL.address].filter(Boolean).join(" · ")}</p></div>
            <div className="text-right"><p className="text-[10px] uppercase tracking-widest text-subtle">Receipt</p><p className="font-mono text-sm font-bold">{p.receiptNo}</p></div>
          </div>
          <div className="grid grid-cols-2 gap-3 py-4 text-sm">
            {[["Student", p.studentName], ["Admission no.", p.admissionNumber], ["Class", p.className], ["Date", fmtDate(p.date)], ["Payment mode", p.mode.replace("_", " ")], ...(p.reference ? [[p.mode === "CHEQUE" ? "Cheque no." : "Transaction no.", p.reference]] : []), ["Collected by", p.collectedBy]].map(([k, v]) => <div key={k}><p className="text-[11px] text-subtle">{k}</p><p className="font-semibold">{v}</p></div>)}
          </div>
          <div className="flex items-center justify-between rounded-xl bg-success-soft px-4 py-3 text-success"><span className="flex items-center gap-2 text-sm font-semibold"><CheckCircle2 className="h-5 w-5" /> Amount received</span><span className="font-display text-2xl font-bold">{money(p.amount)}</span></div>
          <p className="mt-4 text-center text-[10px] text-subtle">This is a computer-generated receipt and does not require a signature.</p>
        </div>
      )}
    </Modal>
  );
}

/* ---------------- Parent view ---------------- */
function ParentFees() {
  const { user } = useAuth();
  const kids = user!.linkedIds ?? [];
  const data = useApi(() => Promise.all(kids.map((id) => api.students.get(id))), [kids.join()]);
  const [receipt, setReceipt] = useState<Pay | null>(null);
  const all = data.data?.flatMap((s) => s.invoices) ?? [];
  const total = all.reduce((a, i) => a + Math.max(0, i.amount - i.concession - i.paid), 0);
  const next = all.filter((i) => i.amount - i.concession - i.paid > 0).sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];

  return (
    <>
      <PageHeader title="Fees & receipts" subtitle="See what is due and download receipts" />
      <div className="relative mb-5 overflow-hidden rounded-3xl bg-gradient-to-br from-[#0e1d3a] to-[#3b5bdb] p-6 text-white">
        <div className="grid-bg absolute inset-0 opacity-50" />
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div><p className="text-sm text-white/70">Total outstanding</p><p className="font-display text-4xl font-bold">{data.data ? money(total) : "…"}</p>
            <p className="mt-1 text-xs text-white/60">{!data.data ? "" : next ? `Next due: ${next.installment} · ${fmtDate(next.dueDate)}` : all.length ? "Nothing due right now" : "No fees billed yet"}</p></div>
          <p className="flex max-w-xs items-center gap-2 text-xs text-white/80"><Landmark className="h-4 w-4 shrink-0 text-emerald-300" /> Please pay at the school office (cash, cheque or UPI). Your receipt appears here once the office records it.</p>
        </div>
      </div>
      {!data.data ? <Skeleton className="h-80 rounded-2xl" /> : data.data.map((s) => (
        <Card key={s.id} className="mb-4">
          <CardHeader title={s.fullName} subtitle={`${s.className} · ${s.admissionNumber}`} icon={<Avatar name={s.fullName} size={36} />} />
          {!s.invoices.length ? <p className="p-5 text-sm text-muted">No fees billed for {s.fullName.split(" ")[0]} yet.</p> : (
          <div className="grid gap-3 p-5 md:grid-cols-3">
            {s.invoices.map((i) => {
              const bal = i.amount - i.concession - i.paid;
              const p = s.payments.filter((x) => x.invoiceId === i.id).at(-1);
              return (
                <div key={i.id} className={cn("rounded-2xl border p-4", i.status === "OVERDUE" && "border-danger/40 bg-danger-soft/40")}>
                  <div className="flex items-center justify-between"><p className="font-semibold">{i.installment}</p><FeeStatusBadge s={i.status} /></div>
                  <p className="text-xs text-muted">Due {fmtDate(i.dueDate)}</p>
                  <p className="mt-3 font-display text-2xl font-bold">{money(bal > 0 ? bal : i.paid)}</p>
                  <p className="text-xs text-subtle">{bal > 0 ? (i.paid ? `left to pay · ${money(i.paid)} paid` : "to pay at the office") : "paid"}{i.concession ? ` · concession ${money(i.concession)}` : ""}</p>
                  {p && <Button className="mt-3 w-full" size="sm" variant="outline" onClick={() => setReceipt({ ...p, studentName: s.fullName, admissionNumber: s.admissionNumber, className: s.className })}><Download className="h-4 w-4" /> Receipt {p.receiptNo}</Button>}
                </div>
              );
            })}
          </div>)}
        </Card>
      ))}
      <ReceiptModal p={receipt} onClose={() => setReceipt(null)} />
    </>
  );
}
