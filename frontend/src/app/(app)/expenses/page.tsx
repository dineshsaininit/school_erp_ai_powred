"use client";
import { useState } from "react";
import { Download, Plus, Receipt, Wallet } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useApi, useDebounced } from "@/lib/hooks";
import { office, PAY_MODES, payModeLabel, type PayMode } from "@/lib/office";
import { cn, downloadCsv, fmtDate, money, todayIso } from "@/lib/utils";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Select, StatCard, TableSkeleton } from "@/components/ui";
import { useAction } from "@/components/ui/toast";
import { EXPENSE_CATEGORIES, ListSelect } from "@/components/office/ListSelect";

const blank = () => ({ date: todayIso(), category: "", description: "", quantity: "", amount: "", mode: "CASH" as PayMode, reference: "", paidTo: "", student: null as { id: string; name: string } | null });

export default function ExpensesPage() {
  const { user } = useAuth();
  const canWrite = user?.role === "SCHOOL_ADMIN" || user?.role === "ACCOUNTANT";
  const [from, setFrom] = useState(`${todayIso().slice(0, 7)}-01`);
  const [to, setTo] = useState(todayIso());
  const list = useApi(() => office.expenses(from, to), [from, to]);
  const { run, busy } = useAction();
  const [f, setF] = useState<ReturnType<typeof blank> | null>(null);
  const [q, setQ] = useState("");
  const dq = useDebounced(q);
  const found = useApi(() => (f && !f.student && dq.trim() ? api.students.list({ q: dq, pageSize: 5 }) : Promise.resolve(null)), [!!f, f?.student?.id, dq]);
  const [cancel, setCancel] = useState<{ id: string; reason: string } | null>(null);
  const save = async () => {
    if (!f) return;
    const body = {
      date: f.date, category: f.category, description: f.description.trim(), amount: Number(f.amount), mode: f.mode,
      ...(Number(f.quantity) > 0 ? { quantity: Number(f.quantity) } : {}), ...(f.reference.trim() ? { reference: f.reference.trim() } : {}),
      ...(f.paidTo.trim() ? { paidTo: f.paidTo.trim() } : {}), ...(f.student ? { studentId: f.student.id } : {}),
    };
    if (await run(() => office.addExpense(body), { title: "Expense saved" })) { setF(null); list.reload(); }
  };
  const d = list.data;
  return (
    <>
      <PageHeader title="School expenses" subtitle="Everything the school spends, including books and notebooks given to students"
        actions={canWrite && <Button onClick={() => { setF(blank()); setQ(""); }}><Plus className="h-4 w-4" /> Add expense</Button>} />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="From"><Input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></Field>
        <Field label="To"><Input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></Field>
        <Button variant="outline" disabled={!d?.items.length} onClick={() => d && downloadCsv(`expenses-${from}-to-${to}.csv`, d.items.map((x) => ({ date: x.date, category: x.category, description: x.description, quantity: x.quantity ?? "", amount: x.amount, mode: payModeLabel(x.mode), reference: x.reference ?? "", paid_to: x.paidTo ?? "", student: x.student ?? "", cancelled: x.voidReason ?? "", entered_by: x.addedBy })))}><Download className="h-4 w-4" /> Download</Button>
      </div>
      {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
          <Card>
            {!d ? <TableSkeleton /> : !d.items.length ? <EmptyState title="No expenses in these dates" /> : (
              <div className="overflow-x-auto"><table className="table-base">
                <thead><tr><th>Date</th><th>Category</th><th>Details</th><th>Paid by</th><th className="text-right">Amount</th><th /></tr></thead>
                <tbody>{d.items.map((x) => (
                  <tr key={x.id} className={cn(x.voidReason && "opacity-60")}>
                    <td className="whitespace-nowrap">{fmtDate(x.date)}</td>
                    <td className="font-medium">{x.category}{x.quantity ? <span className="text-xs text-subtle"> × {x.quantity}</span> : null}</td>
                    <td className="text-sm">{[x.description, x.student && `For ${x.student}`, x.paidTo && `Paid to ${x.paidTo}`].filter(Boolean).join(" · ") || "—"}{x.voidReason && <p className="text-xs text-danger">Cancelled: {x.voidReason}</p>}</td>
                    <td><Badge>{payModeLabel(x.mode)}</Badge></td>
                    <td className={cn("text-right font-semibold tabular-nums", x.voidReason && "line-through")}>{money(x.amount)}</td>
                    <td className="text-right">{canWrite && !x.voidReason && <Button size="sm" variant="ghost" onClick={() => setCancel({ id: x.id, reason: "" })}>Cancel entry</Button>}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
          </Card>
          <div className="space-y-4">
            <StatCard label="Total spent" value={d ? money(d.total) : "…"} icon={<Wallet className="h-5 w-5" />} hint={`${fmtDate(from)} to ${fmtDate(to)}`} />
            <Card>
              <CardHeader title="By category" icon={<Receipt className="h-4 w-4" />} />
              <ul className="space-y-2 p-5 text-sm">
                {d?.byCategory.map((c) => <li key={c.category} className="flex justify-between gap-3"><span>{c.category}</span><b className="tabular-nums">{money(c.amount)}</b></li>)}
                {d && !d.byCategory.length && <li className="text-muted">Nothing yet</li>}
              </ul>
            </Card>
          </div>
        </div>
      )}
      <Modal open={!!cancel} onClose={() => setCancel(null)} title="Cancel this entry" subtitle="It stays in the list, marked cancelled, and no longer counts in the total."
        footer={<><Button variant="outline" onClick={() => setCancel(null)}>Back</Button><Button variant="danger" loading={busy} disabled={(cancel?.reason.trim().length ?? 0) < 3} onClick={async () => { if (cancel && await run(() => office.cancelExpense(cancel.id, cancel.reason.trim()), { title: "Entry cancelled" })) { setCancel(null); list.reload(); } }}>Cancel entry</Button></>}>
        <Field label="What was wrong?"><Input autoFocus value={cancel?.reason ?? ""} maxLength={300} onChange={(e) => cancel && setCancel({ ...cancel, reason: e.target.value })} placeholder="e.g. Entered twice" /></Field>
      </Modal>
      <Modal open={!!f} onClose={() => setF(null)} title="Add expense" size="lg"
        footer={<><Button variant="outline" onClick={() => setF(null)}>Cancel</Button><Button loading={busy} disabled={!f?.category || !(Number(f.amount) > 0) || !f.date} onClick={save}>Save expense</Button></>}>
        {f && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Date"><Input type="date" max={todayIso()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
            <div><p className="label">Category</p><ListSelect type="expense_category" label="category" defaults={EXPENSE_CATEGORIES} value={f.category} onChange={(v) => setF({ ...f, category: v })} /></div>
            <Field label="Amount (₹)"><Input inputMode="numeric" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/\D/g, "").slice(0, 8) })} /></Field>
            <Field label="Quantity (optional)"><Input inputMode="numeric" value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value.replace(/\D/g, "").slice(0, 6) })} placeholder="e.g. 40" /></Field>
            <Field label="Details (optional)" className="sm:col-span-2"><Input value={f.description} maxLength={300} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
            <Field label="Paid by"><Select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value as PayMode })}>{PAY_MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
            <Field label="Bill / transaction no. (optional)"><Input value={f.reference} maxLength={60} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
            <Field label="Paid to (optional)"><Input value={f.paidTo} maxLength={120} onChange={(e) => setF({ ...f, paidTo: e.target.value })} placeholder="Shop or person" /></Field>
            <div>
              <p className="label">Given to student (optional)</p>
              {f.student ? <div className="flex items-center justify-between rounded-xl bg-surface-2 px-3 py-2 text-sm"><b>{f.student.name}</b><button type="button" className="text-xs font-semibold text-primary" onClick={() => setF({ ...f, student: null })}>Change</button></div> : (
                <>
                  <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search student" aria-label="Search student" />
                  {found.data?.items.map((s) => <button type="button" key={s.id} className="block w-full px-3 py-1.5 text-left text-sm hover:bg-surface-2" onClick={() => setF({ ...f, student: { id: s.id, name: s.fullName } })}>{s.fullName} <span className="text-xs text-subtle">{s.className}</span></button>)}
                </>
              )}
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
