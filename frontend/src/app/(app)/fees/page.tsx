"use client";
import { useEffect, useState } from "react";
import {
  BadgeIndianRupee, Banknote, MessageCircle, Pencil, Plus, CreditCard, Download, Landmark, Printer, Receipt, Search, Smartphone, TriangleAlert, Wallet,
} from "lucide-react";
import { api } from "@/lib/api";
import { useApi, useDebounced, useAcademicYear } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import type { BillResult, FeeComponent, FeeInvoice, FeeReceipt, Payment } from "@/lib/types";
import { addDaysIso, amountInWords, cn, compactMoney, downloadCsv, fmtDate, fmtTime, money, todayIso } from "@/lib/utils";
import { Avatar, Badge, Button, Card, CardHeader, Field, Input, Modal, PageHeader, Pagination, Select, Skeleton, StatCard, TableSkeleton, Tabs } from "@/components/ui";
import { Bars, Donut, Legend, S } from "@/components/charts";
import { FeeStatusBadge } from "@/components/ui/domain";
import { LogoMark } from "@/components/layout/Logo";
import { SCHOOL } from "@/lib/school";
import { useAction, useToast } from "@/components/ui/toast";
import { AddFeeModal, ClassDuesTab, EditFeeModal, feeReminderLink, OverdueMessages, PayToSchool } from "@/components/office/fees";
import { office } from "@/lib/office";

type Inv = FeeInvoice & { studentName: string; admissionNumber: string; className: string; balance: number; guardianPhone?: string };
type Pay = Payment & { studentName?: string; admissionNumber?: string; className?: string };

export default function FeesPage() {
  const { user } = useAuth();
  return user?.role === "PARENT" ? <ParentFees /> : <OfficeFees />;
}

function OfficeFees() {
  const ay = useAcademicYear();
  const [tab, setTab] = useState<"overview" | "classes" | "dues" | "receipts" | "structure">("overview");
  const [collect, setCollect] = useState<Inv | null>(null);
  const [receipt, setReceipt] = useState<Pay | null>(null);
  const [gradeId, setGradeId] = useState("");
  const { user } = useAuth();
  const canCollect = user?.role === "SCHOOL_ADMIN" || user?.role === "ACCOUNTANT";
  return (
    <>
      <PageHeader title="Fee Management" subtitle={`Collections, dues, concessions and receipts${ay ? ` · AY ${ay}` : ""}`}
        actions={canCollect && <Button onClick={() => setTab("dues")}><BadgeIndianRupee className="h-4 w-4" /> Collect fee</Button>} />
      <Tabs className="mb-5" value={tab} onChange={setTab} items={[{ value: "overview", label: "Overview" }, { value: "classes", label: "Class-wise dues" }, { value: "dues", label: "Dues & collection" }, { value: "receipts", label: "Receipts" }, { value: "structure", label: "Fee structure" }]} />
      {tab === "overview" && <FeeOverview />}
      {tab === "classes" && <ClassDuesTab onOpenClass={(g) => { setGradeId(g); setTab("dues"); }} />}
      {tab === "dues" && <Dues onCollect={setCollect} canCollect={canCollect} gradeId={gradeId} setGradeId={setGradeId} />}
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
        <StatCard label={d.year ? `Billed ${d.year}` : "Total billed"} value={compactMoney(d.billed)} icon={<Receipt className="h-5 w-5" />} hint="After concessions" />
        <StatCard label="Collected" value={compactMoney(d.collected)} icon={<Wallet className="h-5 w-5" />} accent="success" hint={`${pct(d.collected, d.billed)}% of billed`} />
        <StatCard label="Overdue" value={compactMoney(d.overdue)} icon={<TriangleAlert className="h-5 w-5" />} accent="danger" hint={d.pastDues ? `Incl. ${compactMoney(d.pastDues)} from past years · ${d.defaulters} students` : `${d.defaulters} students with overdue installments`} />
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

function Dues({ onCollect, canCollect, gradeId, setGradeId }: { onCollect: (i: Inv) => void; canCollect: boolean; gradeId: string; setGradeId: (g: string) => void }) {
  const st = useApi(() => api.academics.structure());
  const sch = useApi(() => api.admin.school());
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Inv | null>(null);
  const year = st.data?.years.find((y) => y.isCurrent);
  const grades = (st.data?.grades ?? []).filter((g) => !year || g.academicYearId === year.id).sort((a, b) => a.displayOrder - b.displayOrder);
  const [status, setStatus] = useState<"" | FeeInvoice["status"]>(gradeId ? "" : "OVERDUE");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const dq = useDebounced(q);
  useEffect(() => setPage(1), [status, dq, gradeId]);
  const query = { status: status || undefined, q: dq, gradeId: gradeId || undefined };
  const list = useApi(() => api.fees.invoices({ ...query, page, pageSize: 15 } as Parameters<typeof api.fees.invoices>[0]), [status, dq, gradeId, page]);
  const download = async () => {
    const all = await api.fees.invoices({ ...query, page: 1, pageSize: 10000 } as Parameters<typeof api.fees.invoices>[0]);
    downloadCsv(`fee-dues-${todayIso()}.csv`, (all.items as Inv[]).map((x) => ({ student: x.studentName, admission: x.admissionNumber, class: x.className, mobile: x.guardianPhone ?? "", installment: x.installment, due: x.dueDate, fee: x.amount, concession: x.concession, paid: x.paid, balance: x.balance, status: x.status })));
  };
  return (
    <Card>
      <div className="flex flex-col gap-3 border-b p-4 sm:flex-row">
        <div className="flex-1"><Input icon={<Search className="h-4 w-4" />} placeholder="Search student or admission no…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="sm:w-44" aria-label="Status"><option value="">All statuses</option><option value="OVERDUE">Overdue</option><option value="PENDING">Pending</option><option value="PARTIAL">Partial</option><option value="PAID">Paid</option></Select>
        <Select value={gradeId} onChange={(e) => setGradeId(e.target.value)} className="sm:w-40" aria-label="Class"><option value="">All classes</option>{grades.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</Select>
        <Button variant="outline" disabled={!list.data?.items.length} onClick={download}><Download className="h-4 w-4" /> Download list</Button>
      </div>
      {canCollect && <div className="flex flex-wrap gap-2 border-b px-4 py-3"><Button variant="outline" onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add fee for one student</Button><OverdueMessages /></div>}
      {!list.data ? <TableSkeleton /> : (
        <div className={cn("overflow-x-auto", list.loading && "opacity-60")}><table className="table-base">
          <thead><tr><th>Student</th><th>Class</th><th>Installment</th><th>Due date</th><th className="text-right">Net amount</th><th className="text-right">Balance</th><th>Status</th><th /></tr></thead>
          <tbody>{(list.data.items as Inv[]).map((i) => (
            <tr key={i.id}>
              <td><div className="flex items-center gap-2.5"><Avatar name={i.studentName} size={32} /><div><p className="font-medium">{i.studentName}</p><p className="text-xs text-subtle">{i.admissionNumber}</p></div></div></td>
              <td>{i.className}</td><td>{i.installment}</td><td>{fmtDate(i.dueDate)}</td>
              <td className="text-right tabular-nums">{money(i.amount - i.concession)}</td>
              <td className={cn("text-right font-semibold tabular-nums", i.balance > 0 ? "text-danger" : "text-success")}>{money(i.balance)}</td>
              <td><FeeStatusBadge s={i.status} /></td>
              <td className="whitespace-nowrap text-right">{canCollect && <>
                {i.balance > 0 && feeReminderLink(i, "") && <a href={feeReminderLink(i, sch.data?.name ?? SCHOOL.name)} target="_blank" rel="noopener noreferrer" title="Remind the parent on WhatsApp" aria-label={`Remind ${i.studentName}'s parent on WhatsApp`} className="mr-1 inline-grid h-8 w-8 place-items-center rounded-lg align-middle text-success hover:bg-success-soft"><MessageCircle className="h-4 w-4" /></a>}
                <Button size="sm" variant="ghost" aria-label={`Edit fee of ${i.studentName}`} onClick={() => setEditing(i)}><Pencil className="h-4 w-4" /></Button>
                {i.balance > 0 && <Button size="sm" onClick={() => onCollect(i)}>Collect</Button>}
              </>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {list.data && <Pagination page={page} pageSize={15} total={list.data.total} onPage={setPage} />}
      <AddFeeModal open={adding} onClose={() => setAdding(false)} onDone={() => { setAdding(false); setStatus(""); list.reload(); }} />
      <EditFeeModal fee={editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); list.reload(); }} />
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
            {c.data?.map((x) => <tr key={x.id}><td className="font-medium">{x.name}</td><td><Badge tone="info">{{ ANNUAL: "yearly", TERM: "per term", ONE_TIME: "one time" }[x.frequency]}</Badge></td><td>{x.optional ? <Badge tone="warning">Optional</Badge> : <Badge>Everyone</Badge>}</td><td className="text-right font-semibold tabular-nums">{money(x.amount)}</td><td className="text-right"><Button size="sm" variant="ghost" onClick={() => open(x)}>Edit</Button><Button size="sm" variant="ghost" disabled={busy} onClick={async () => { if (window.confirm(`Remove "${x.name}" from the fee items? Bills already made do not change.`) && await run(() => office.removeFeeItem(x.id), { title: "Fee item removed" })) c.reload(); }}>Remove</Button></td></tr>)}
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
  const [inst, setInst] = useState([{ name: "Installment 1", dueDate: addDaysIso(todayIso(), 15), amount: "" }, { name: "Installment 2", dueDate: `${y0 + 1}-01-31`, amount: "" }]);
  const [preview, setPreview] = useState<BillResult | null>(null);
  useEffect(() => { if (!amount && suggested) setAmount(String(suggested)); }, [suggested, amount]);
  useEffect(() => setPreview(null), [gradeId, amount, inst]);
  const amt = Number(amount);
  const names = inst.map((i) => i.name.trim().toLowerCase());
  const custom = inst.some((i) => i.amount !== ""), instTotal = inst.reduce((a, i) => a + Number(i.amount || 0), 0);
  const problem = !amount || !(amt > 0) ? "Enter the yearly fee per student" : inst.some((i) => !i.name.trim() || !i.dueDate) ? "Fill every installment name and date" : new Set(names).size !== names.length ? "Installment names must be different"
    : custom && inst.some((i) => !(Number(i.amount) > 0)) ? "Enter an amount for every installment, or leave all of them empty to split equally" : custom && instTotal !== amt ? `The installments add up to ${money(instTotal)}, not ${money(amt)}` : "";
  const body = { gradeId: gradeId || undefined, annualAmount: amt, installments: inst.map((i) => ({ name: i.name.trim(), dueDate: i.dueDate, ...(custom ? { amount: Number(i.amount) } : {}) })) };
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
          <p className="mb-1.5 text-sm font-medium">Installments <span className="font-normal text-muted">(leave the amounts empty to split equally)</span></p>
          <div className="space-y-2">
            {inst.map((x, k) => (
              <div key={k} className="flex gap-2">
                <Input aria-label={`Installment ${k + 1} name`} value={x.name} onChange={(e) => setInst(inst.map((y, j) => (j === k ? { ...y, name: e.target.value } : y)))} />
                <Input aria-label={`Installment ${k + 1} due date`} type="date" value={x.dueDate} onChange={(e) => setInst(inst.map((y, j) => (j === k ? { ...y, dueDate: e.target.value } : y)))} className="w-36" />
                <Input aria-label={`Installment ${k + 1} amount`} inputMode="numeric" placeholder="₹ equal" value={x.amount} onChange={(e) => setInst(inst.map((y, j) => (j === k ? { ...y, amount: e.target.value.replace(/\D/g, "") } : y)))} className="w-24" />
                {inst.length > 1 && <Button variant="ghost" size="sm" aria-label="Remove installment" onClick={() => setInst(inst.filter((_, j) => j !== k))}>✕</Button>}
              </div>
            ))}
          </div>
          {inst.length < 12 && <Button className="mt-2" variant="ghost" size="sm" onClick={() => setInst([...inst, { name: `Installment ${inst.length + 1}`, dueDate: inst[inst.length - 1]?.dueDate ?? todayIso(), amount: "" }])}>+ Add installment</Button>}
        </div>
        {problem && amount && <p className="text-xs text-danger">{problem}</p>}
        {preview && (
          <div className="rounded-xl bg-surface-2 p-3 text-sm">
            {!preview.students ? <>There are no active students in this class.</> : preview.invoices ? <>This will create <b>{preview.invoices}</b> installments for <b>{preview.students}</b> students ({preview.perInstallment.map((v) => money(v)).join(" + ")} each).</> : <>Nothing new to bill: every student already has these installments.</>}
            {preview.skipped > 0 && <> {preview.skipped} already billed will be skipped.</>}
            {!!preview.staffWards && <> {preview.staffWards} staff children get {preview.staffWardPercent}% less.</>}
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
          <Field label="Amount received" error={n > inv.balance ? "Cannot exceed the balance" : undefined} hint={n > 0 && n < inv.balance ? `${money(inv.balance - n)} will stay pending` : "Any amount; it does not have to be the full installment"}><Input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} className="text-lg font-semibold" /></Field>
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
  const r = useApi(() => (p ? api.fees.receipt(p.id) : Promise.resolve(null)), [p?.id]);
  const d = r.data && p && r.data.id === p.id ? r.data : null;
  return (
    <Modal open={!!p} onClose={onClose} title="Fee receipt" size="lg"
      footer={<><Button variant="outline" onClick={onClose}>Close</Button><Button disabled={!d} onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button></>}>
      {p && !d && (r.error ? <p className="py-8 text-center text-sm text-danger">Could not load this receipt: {r.error.message}</p> : <div className="space-y-3 py-2"><Skeleton className="h-16" /><Skeleton className="h-40" /><Skeleton className="h-10" /></div>)}
      {d && <ReceiptDoc d={d} schoolName={sch.data?.name ?? SCHOOL.name} address={sch.data?.address || SCHOOL.address} />}
    </Modal>
  );
}

/** The school's fee receipt, laid out like its printed receipt book. */
function ReceiptDoc({ d, schoolName, address }: { d: FeeReceipt; schoolName: string; address: string }) {
  const rel = d.guardian ? ({ FATHER: "Mr.", MOTHER: "Mrs.", GUARDIAN: "", OTHER: "" } as const)[d.guardian.relationship] : "";
  const modeLabel = { CASH: "Cash", CHEQUE: "Cheque", UPI: "UPI", CARD: "Card", NET_BANKING: "Net banking" }[d.mode];
  const online = d.mode !== "CASH" && d.mode !== "CHEQUE";
  const cell = "border border-fg/70 px-2 py-1.5";
  const box = (on: boolean) => <span className={cn("mr-1 inline-flex h-3.5 w-3.5 items-center justify-center border border-fg/70 align-[-2px] text-[10px] font-bold leading-none", on && "bg-fg text-surface")}>{on ? "✓" : ""}</span>;
  const lines: [string, number, boolean?][] = [
    ["Total fee", d.invoice.amount],
    ...(d.invoice.concession ? [["Less: discount / concession", -d.invoice.concession] as [string, number]] : []),
    ["Net fee payable", d.invoice.net, true],
    ...(d.paidBefore ? [[d.paidOutside && d.paidOutside === d.paidBefore ? "Paid earlier (before this system)" : "Paid earlier", -d.paidBefore] as [string, number]] : []),
    ["Paid now (this receipt)", -d.amount, true],
  ];
  return (
    <div className="print-area mx-auto max-w-[640px] bg-surface p-6 text-fg [font-variant-numeric:tabular-nums]">
      <div className="text-center">
        <p className="text-[11px] font-semibold">{SCHOOL.receiptSociety}</p>
        <div className="mt-1 flex items-center justify-center gap-3">
          <LogoMark className="h-10 w-10 shrink-0" />
          <p className="font-display text-2xl font-extrabold leading-tight tracking-tight">{schoolName}</p>
        </div>
        <p className="mt-1 text-xs">{address}</p>
        <p className="text-xs">{[SCHOOL.phone && `Contact No. ${SCHOOL.phone}`, SCHOOL.email && `Email: ${SCHOOL.email}`, `Mob. ${SCHOOL.letterhead.mobile}`].filter(Boolean).join("  •  ")}</p>
        <p className="mt-2 inline-block bg-fg px-3 py-0.5 text-xs font-bold uppercase tracking-widest text-surface">Fee receipt</p>
      </div>

      <table className="mt-3 w-full border-collapse text-sm">
        <thead><tr className="text-center text-xs font-semibold"><td className={cell}>Receipt Number</td><td className={cell}>Academic Year</td><td className={cell}>Date</td></tr></thead>
        <tbody><tr className="text-center"><td className={cn(cell, "font-mono font-bold text-danger")}>{d.receiptNo}</td><td className={cell}>{d.academicYear || "—"}</td><td className={cell}>{fmtDate(d.date)}{d.time ? <span className="block text-[10px] text-muted">{fmtTime(d.time)}</span> : null}</td></tr></tbody>
      </table>

      <div className="mt-2 border border-fg/70 text-sm">
        <div className="flex gap-2 border-b border-fg/70 px-2 py-1.5"><span className="shrink-0 text-xs text-muted">Name of the Student</span><b className="flex-1">{d.studentName}</b><span className="text-xs text-muted">Adm. No.</span><b>{d.admissionNumber}</b></div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 px-2 py-1.5">
          <span><span className="text-xs text-muted">Standard </span><b>{d.className}</b>{d.rollNumber ? <span className="text-xs text-muted"> · Roll {d.rollNumber}</span> : null}</span>
          <span className="ml-auto"><span className="text-xs text-muted">Mob. / Tel. </span><b>{d.guardian?.phone || "—"}</b></span>
        </div>
      </div>
      <div className="mt-2 flex border border-fg/70 text-sm">
        <span className="shrink-0 border-r border-fg/70 px-2 py-1.5 text-xs text-muted">Received with thanks from</span>
        <b className="px-2 py-1.5">{d.guardian ? `${rel} ${d.guardian.name}`.trim() : `Parent of ${d.studentName}`}</b>
      </div>

      <p className="mt-2 text-xs">An amount detailed as under:</p>
      <table className="mt-1 w-full border-collapse text-sm">
        <thead><tr className="text-xs font-semibold"><td className={cn(cell, "w-10 text-center")}>No.</td><td className={cn(cell, "text-center")}>Particulars</td><td className={cn(cell, "w-32 text-center")}>Amount (₹)</td></tr></thead>
        <tbody>
          <tr className="align-top">
            <td className={cn(cell, "text-center")}>1</td>
            <td className={cell}>
              <b>{d.invoice.installment}</b>{d.academicYear && !d.invoice.installment.includes(d.academicYear) ? ` (${d.academicYear})` : ""}
              <span className="block text-[11px] text-muted">Due {fmtDate(d.invoice.dueDate)}{d.invoice.note ? ` · ${d.invoice.note}` : ""}</span>
            </td>
            <td className={cn(cell, "text-right font-semibold")}>{d.amount.toLocaleString("en-IN")}</td>
          </tr>
          <tr><td className={cell} /><td className={cn(cell, "text-right font-bold")}>Total Rs.</td><td className={cn(cell, "text-right text-base font-bold")}>{d.amount.toLocaleString("en-IN")}</td></tr>
        </tbody>
      </table>

      <p className="mt-2 text-sm"><span className="text-xs text-muted">Amount in Words: </span><b>{amountInWords(d.amount)}</b></p>
      <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span>{box(d.mode === "CASH")}Cash</span>
        <span>{box(d.mode === "CHEQUE")}Cheque{d.mode === "CHEQUE" && d.reference ? <b> No. {d.reference}</b> : null}</span>
        <span>{box(online)}Online Transfer{online ? ` (${modeLabel})` : ""}{online && d.reference ? <> No. <b className="font-mono">{d.reference}</b></> : null}</span>
        <span className="ml-auto">Date <b>{fmtDate(d.date)}</b></span>
      </p>

      <div className="mt-3 rounded-md border border-fg/30 p-2.5 text-xs">
        <p className="mb-1 font-semibold">Fee account: {d.invoice.installment}</p>
        <div className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5">
          {lines.map(([k, v, strong]) => <div key={k} className="contents"><span className={cn(strong && "font-semibold")}>{k}</span><span className={cn("text-right", strong && "font-semibold")}>{v < 0 ? "− " : ""}{money(Math.abs(v))}</span></div>)}
        </div>
        {d.earlier.length > 0 && <p className="mt-1.5 text-muted">Earlier receipts for this fee: {d.earlier.map((e) => `${e.receiptNo} (${fmtDate(e.date)}, ${money(e.amount)})`).join("; ")}</p>}
      </div>

      <table className="mt-3 w-full border-collapse text-base">
        <tbody>
          <tr><td className={cn(cell, "font-semibold")}>Paid amount</td><td className={cn(cell, "w-40 text-right font-bold")}>{money(d.amount)}</td></tr>
          <tr><td className={cn(cell, "font-semibold")}>Pending amount</td><td className={cn(cell, "w-40 text-right font-bold", d.balanceAfter > 0 ? "text-danger" : "text-success")}>{money(d.balanceAfter)}</td></tr>
        </tbody>
      </table>

      <div className="mt-4 flex items-end justify-between gap-4 text-[11px]">
        <div>
          <p>* Fees once paid will not be refunded in any case.</p>
          <p>* All cheques are subject to realisation.</p>
          <p className="mt-1 text-muted">Collected by {d.collectedBy}</p>
        </div>
        <div className="text-center"><div className="mb-1 h-8 w-36 border-b border-fg/70" /><p className="text-sm font-semibold">Authorised by</p></div>
      </div>
      <p className="mt-3 text-center text-[10px] text-muted">Computer-generated receipt from {SCHOOL.product}.</p>
    </div>
  );
}

/* ---------------- Parent view ---------------- */
function ParentFees() {
  const { user } = useAuth();
  const kids = user!.linkedIds ?? [];
  const data = useApi(() => Promise.all(kids.map((id) => api.students.get(id))), [kids.join()]);
  const [receipt, setReceipt] = useState<Pay | null>(null);
  const sch = useApi(() => api.admin.school());
  const payOnline = !!(sch.data?.bankAccountNo || sch.data?.upiId);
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
          <p className="flex max-w-xs items-center gap-2 text-xs text-white/80"><Landmark className="h-4 w-4 shrink-0 text-emerald-300" /> {payOnline ? "Pay to the school's bank account below or at the school office." : "Please pay at the school office (cash, cheque or UPI)."} Your receipt appears here once the office records it.</p>
        </div>
      </div>
      <PayToSchool sch={sch.data} amount={total || undefined} note={data.data?.map((s) => s.admissionNumber).join(" ")} />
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
