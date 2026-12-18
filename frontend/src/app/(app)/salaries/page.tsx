"use client";
import { useState } from "react";
import { Banknote, Download, Users, Wallet } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { office, PAY_MODES, payModeLabel, type PayMode, type Salary } from "@/lib/office";
import { downloadCsv, fmtDate, money, todayIso } from "@/lib/utils";
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Select, StatCard, TableSkeleton } from "@/components/ui";
import { useAction, useToast } from "@/components/ui/toast";

const num = (s: string) => Number(s || 0);
const digits = (s: string) => s.replace(/\D/g, "").slice(0, 8);

export default function SalariesPage() {
  const { user } = useAuth();
  const canPay = user?.role === "SCHOOL_ADMIN" || user?.role === "ACCOUNTANT";
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const list = useApi(() => office.salaries({ month }), [month]);
  const { run, busy } = useAction();
  const toast = useToast();
  const [edit, setEdit] = useState<{ s: Salary; gross: string; allowances: string; deductions: string; note: string } | null>(null);
  const [pay, setPay] = useState<{ s: Salary; paidOn: string; mode: PayMode; reference: string } | null>(null);
  const rows = list.data ?? [], paid = rows.filter((r) => r.paidOn);
  const total = (x: Salary[]) => x.reduce((a, r) => a + r.net, 0);
  const prepare = async () => {
    let r: { added: number; withoutSalary: number } | undefined;
    if (await run(async () => { r = await office.prepareSalaries(month); })) {
      toast({ kind: r!.withoutSalary ? "warning" : "success", title: r!.added ? `${r!.added} salaries added` : "Nothing new to add", description: r!.withoutSalary ? `${r!.withoutSalary} staff have no monthly salary set. The admin can set it on their page under Teachers & Staff.` : undefined });
      list.reload();
    }
  };
  const saveEdit = async () => {
    if (edit && await run(() => office.editSalary(edit.s.id, { gross: num(edit.gross), allowances: num(edit.allowances), deductions: num(edit.deductions), note: edit.note.trim() || null }), { title: "Salary changed" })) { setEdit(null); list.reload(); }
  };
  const savePay = async () => {
    if (pay && await run(() => office.paySalary(pay.s.id, { paidOn: pay.paidOn, mode: pay.mode, ...(pay.mode !== "CASH" ? { reference: pay.reference.trim() } : {}) }), { title: "Salary marked paid" })) { setPay(null); list.reload(); }
  };
  return (
    <>
      <PageHeader title="Salaries" subtitle="Monthly salary of teachers and staff. Pay from your bank or in cash, then record it here."
        actions={<>
          {rows.length > 0 && <Button variant="outline" onClick={() => downloadCsv(`salaries-${month}.csv`, rows.map((r) => ({ staff_code: r.code, name: r.name, designation: r.designation ?? "", salary: r.gross, allowances: r.allowances, deductions: r.deductions, net: r.net, paid_on: r.paidOn ?? "", mode: r.mode ? payModeLabel(r.mode) : "", reference: r.reference ?? "", note: r.note ?? "" })))}><Download className="h-4 w-4" /> Download</Button>}
          {canPay && <Button loading={busy && !edit && !pay} onClick={prepare}><Users className="h-4 w-4" /> Prepare month</Button>}
        </>} />
      <div className="mb-4 max-w-[220px]"><Field label="Month"><Input type="month" value={month} max={todayIso().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} /></Field></div>
      <div className="mb-4 grid gap-4 sm:grid-cols-3">
        <StatCard label="Total for the month" value={money(total(rows))} icon={<Wallet className="h-5 w-5" />} hint={`${rows.length} staff`} />
        <StatCard label="Paid" value={money(total(paid))} icon={<Banknote className="h-5 w-5" />} accent="success" hint={`${paid.length} staff`} />
        <StatCard label="Still to pay" value={money(total(rows) - total(paid))} icon={<Banknote className="h-5 w-5" />} accent="warning" hint={`${rows.length - paid.length} staff`} />
      </div>
      {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : (
        <Card>
          {!list.data ? <TableSkeleton /> : !rows.length ? <EmptyState title="No salaries for this month yet" description={canPay ? "Press Prepare month to make the list from each person's monthly salary." : "The accounts office has not prepared this month."} /> : (
            <div className="overflow-x-auto"><table className="table-base">
              <thead><tr><th>Staff</th><th className="text-right">Salary</th><th className="text-right">Allowances</th><th className="text-right">Deductions</th><th className="text-right">Net pay</th><th>Status</th><th /></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.id}>
                  <td><p className="font-medium">{r.name}</p><p className="text-xs text-subtle">{[r.code, r.designation, r.note].filter(Boolean).join(" · ")}</p></td>
                  <td className="text-right tabular-nums">{money(r.gross)}</td>
                  <td className="text-right tabular-nums">{r.allowances ? `+${money(r.allowances)}` : "—"}</td>
                  <td className="text-right tabular-nums text-danger">{r.deductions ? `−${money(r.deductions)}` : "—"}</td>
                  <td className="text-right font-semibold tabular-nums">{money(r.net)}</td>
                  <td>{r.paidOn ? <><Badge tone="success" dot>Paid {fmtDate(r.paidOn)}</Badge><p className="text-xs text-subtle">{payModeLabel(r.mode)}{r.reference ? ` · ${r.reference}` : ""}</p></> : <Badge tone="warning" dot>To pay</Badge>}</td>
                  <td className="whitespace-nowrap text-right">{canPay && !r.paidOn && <>
                    <Button size="sm" variant="ghost" onClick={() => setEdit({ s: r, gross: String(r.gross), allowances: String(r.allowances), deductions: String(r.deductions), note: r.note ?? "" })}>Edit</Button>
                    <Button size="sm" onClick={() => setPay({ s: r, paidOn: todayIso(), mode: "NET_BANKING", reference: "" })}>Mark paid</Button>
                  </>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </Card>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} title="Edit salary" subtitle={edit?.s.name}
        footer={<><Button variant="outline" onClick={() => setEdit(null)}>Cancel</Button><Button loading={busy} disabled={!edit || num(edit.deductions) > num(edit.gross) + num(edit.allowances)} onClick={saveEdit}>Save</Button></>}>
        {edit && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Salary (₹)"><Input inputMode="numeric" value={edit.gross} onChange={(e) => setEdit({ ...edit, gross: digits(e.target.value) })} /></Field>
            <Field label="Allowances (₹)"><Input inputMode="numeric" value={edit.allowances} onChange={(e) => setEdit({ ...edit, allowances: digits(e.target.value) })} /></Field>
            <Field label="Deductions (₹)" hint="Leave without pay, PF, advance…"><Input inputMode="numeric" value={edit.deductions} onChange={(e) => setEdit({ ...edit, deductions: digits(e.target.value) })} /></Field>
            <Field label="Note"><Input value={edit.note} maxLength={300} onChange={(e) => setEdit({ ...edit, note: e.target.value })} /></Field>
            <p className="text-sm sm:col-span-2">Net pay: <b>{money(num(edit.gross) + num(edit.allowances) - num(edit.deductions))}</b></p>
          </div>
        )}
      </Modal>
      <Modal open={!!pay} onClose={() => setPay(null)} title="Record salary payment" subtitle={pay ? `${pay.s.name} · ${money(pay.s.net)}` : ""}
        footer={<><Button variant="outline" onClick={() => setPay(null)}>Cancel</Button><Button loading={busy} disabled={!pay?.paidOn || (pay.mode !== "CASH" && pay.reference.trim().length < 4)} onClick={savePay}>Mark paid</Button></>}>
        {pay && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Paid on"><Input type="date" max={todayIso()} value={pay.paidOn} onChange={(e) => setPay({ ...pay, paidOn: e.target.value })} /></Field>
            <Field label="Paid by"><Select value={pay.mode} onChange={(e) => setPay({ ...pay, mode: e.target.value as PayMode })}>{PAY_MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
            {pay.mode !== "CASH" && <Field label="Transaction / cheque number" className="sm:col-span-2"><Input value={pay.reference} maxLength={60} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></Field>}
            <p className="text-xs text-muted sm:col-span-2">This only records the payment; it does not send money. A paid salary cannot be changed afterwards.</p>
          </div>
        )}
      </Modal>
    </>
  );
}
