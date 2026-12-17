"use client";
import { useMemo, useState } from "react";
import { BadgePercent, CalendarOff, CheckCircle2, Clock, FileBadge, FileCheck2, KeyRound, MapPin, XCircle } from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { ApprovalRequest, ApprovalType } from "@/lib/types";
import { cn, fmtDate, fmtTime, money } from "@/lib/utils";
import { Badge, Button, Card, EmptyState, PageHeader, Segmented, Skeleton, Textarea } from "@/components/ui";
import { useToast } from "@/components/ui/toast";

const TYPE: Record<ApprovalType, { label: string; icon: typeof CalendarOff; tone: string }> = {
  LEAVE: { label: "Leave", icon: CalendarOff, tone: "bg-info-soft text-info" },
  CONCESSION: { label: "Fee concession", icon: BadgePercent, tone: "bg-warning-soft text-warning" },
  TEACHER_MOVEMENT: { label: "Teacher movement", icon: MapPin, tone: "bg-violet-500/10 text-violet-600 dark:text-violet-300" },
  CERTIFICATE: { label: "Certificate", icon: FileBadge, tone: "bg-success-soft text-success" },
  RESULT_PUBLISH: { label: "Result publication", icon: FileCheck2, tone: "bg-primary-soft text-primary" },
  USER_ACCESS: { label: "User access", icon: KeyRound, tone: "bg-danger-soft text-danger" },
};

export default function ApprovalsPage() {
  const toast = useToast();
  const list = useApi(() => api.approvals.list());
  const [status, setStatus] = useState<"PENDING" | "APPROVED" | "REJECTED" | "ALL">("PENDING");
  const [type, setType] = useState<ApprovalType | "">("");
  const [sel, setSel] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const rows = useMemo(() => (list.data ?? []).filter((a) => (status === "ALL" || a.status === status) && (!type || a.type === type)), [list.data, status, type]);
  const current = list.data?.find((a) => a.id === sel) ?? rows[0];

  const decide = async (a: ApprovalRequest, d: "APPROVED" | "REJECTED") => {
    setBusy(true);
    try {
      await api.approvals.decide(a.id, d, note);
      setNote("");
      toast({ kind: d === "APPROVED" ? "success" : "info", title: d === "APPROVED" ? "Approved" : "Rejected", description: a.title });
      list.reload(); setSel(null);
    } catch (e) {
      toast({ kind: "error", title: "Not saved", description: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Approvals" subtitle="Leave, concessions, teacher movement, certificates, results and access requests"
        actions={<Segmented value={status} onChange={setStatus} items={[{ value: "PENDING", label: `Pending (${list.data?.filter((a) => a.status === "PENDING").length ?? 0})` }, { value: "APPROVED", label: "Approved" }, { value: "REJECTED", label: "Rejected" }, { value: "ALL", label: "All" }]} />} />
      <div className="no-scrollbar mb-4 flex gap-2 overflow-x-auto">
        <button onClick={() => setType("")} className={cn("whitespace-nowrap rounded-full border px-3.5 py-1.5 text-xs font-semibold", !type ? "border-primary bg-primary-soft text-primary" : "text-muted")}>All types</button>
        {(Object.keys(TYPE) as ApprovalType[]).map((t) => (
          <button key={t} onClick={() => setType(t)} className={cn("whitespace-nowrap rounded-full border px-3.5 py-1.5 text-xs font-semibold", type === t ? "border-primary bg-primary-soft text-primary" : "text-muted hover:text-fg")}>{TYPE[t].label}</button>
        ))}
      </div>

      {!list.data ? <Skeleton className="h-96 rounded-2xl" /> : !rows.length ? <Card><EmptyState icon={<CheckCircle2 className="h-6 w-6" />} title="Nothing here" description="No requests match this filter. You're all caught up." /></Card> : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_420px]">
          <Card className="divide-y overflow-hidden">
            {rows.map((a) => {
              const T = TYPE[a.type];
              return (
                <button key={a.id} onClick={() => setSel(a.id)} className={cn("flex w-full items-start gap-4 p-4 text-left transition hover:bg-surface-2", current?.id === a.id && "bg-primary-soft/50")}>
                  <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-xl", T.tone)}><T.icon className="h-5 w-5" /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2"><p className="font-semibold leading-snug">{a.title}</p>{a.priority === "HIGH" && <Badge tone="danger">High</Badge>}</div>
                    <p className="mt-0.5 line-clamp-1 text-sm text-muted">{a.details}</p>
                    <p className="mt-1.5 flex items-center gap-1.5 text-xs text-subtle"><Clock className="h-3 w-3" /> {a.requestedBy} · {fmtDate(a.requestedAt.slice(0, 10), { day: "numeric", month: "short" })}, {fmtTime(a.requestedAt)}</p>
                  </div>
                  {a.status !== "PENDING" && <Badge tone={a.status === "APPROVED" ? "success" : "danger"}>{a.status.toLowerCase()}</Badge>}
                </button>
              );
            })}
          </Card>
          {current && (
            <Card className="h-fit p-6 lg:sticky lg:top-4">
              <div className="flex items-center gap-3">
                {(() => { const T = TYPE[current.type]; return <span className={cn("grid h-12 w-12 place-items-center rounded-2xl", T.tone)}><T.icon className="h-6 w-6" /></span>; })()}
                <div><p className="text-xs font-semibold uppercase tracking-wider text-subtle">{TYPE[current.type].label}</p><Badge tone={current.status === "PENDING" ? "warning" : current.status === "APPROVED" ? "success" : "danger"} dot>{current.status.toLowerCase()}</Badge></div>
              </div>
              <h2 className="mt-4 font-display text-lg font-bold">{current.title}</h2>
              <p className="mt-2 text-sm text-muted">{current.details}</p>
              <dl className="mt-5 grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-xl bg-surface-2 p-3"><dt className="text-[11px] text-muted">Requested by</dt><dd className="font-semibold">{current.requestedBy}</dd></div>
                <div className="rounded-xl bg-surface-2 p-3"><dt className="text-[11px] text-muted">Submitted</dt><dd className="font-semibold">{fmtDate(current.requestedAt.slice(0, 10))}</dd></div>
                {current.amount && <div className="col-span-2 rounded-xl bg-warning-soft p-3"><dt className="text-[11px] text-warning">Financial impact</dt><dd className="font-display text-xl font-bold">{money(current.amount)}</dd></div>}
              </dl>
              {current.status === "PENDING" && (
                <>
                  <Textarea className="mt-5 min-h-[72px]" placeholder="Add a note (optional, visible to requester)" value={note} onChange={(e) => setNote(e.target.value)} />
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <Button variant="outline" onClick={() => decide(current, "REJECTED")} disabled={busy}><XCircle className="h-4 w-4" /> Reject</Button>
                    <Button variant="success" onClick={() => decide(current, "APPROVED")} loading={busy}><CheckCircle2 className="h-4 w-4" /> Approve</Button>
                  </div>
                  <p className="mt-3 text-center text-[11px] text-subtle">Your decision is recorded in the audit log.</p>
                </>
              )}
            </Card>
          )}
        </div>
      )}
    </>
  );
}
