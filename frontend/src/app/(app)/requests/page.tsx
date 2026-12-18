"use client";
import { useState } from "react";
import { FilePlus2, ShieldCheck } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { srs, type DocRequest } from "@/lib/srs";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Field, Input, PageHeader, Select, Skeleton } from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { fmtDate } from "@/lib/utils";

const TONE: Record<string, "neutral" | "info" | "success" | "warning" | "danger" | "violet"> = {
  SUBMITTED: "neutral", VERIFICATION: "info", NEEDS_INFO: "warning", APPROVED: "violet", AWAITING_CLEARANCE: "warning",
  ISSUED: "success", REJECTED: "danger", CANCELLED: "neutral", REVOKED: "danger",
};

export default function RequestsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const reqs = useApi(() => srs.docRequests());
  const types = useApi(() => srs.docTypes());
  const [typeCode, setTypeCode] = useState("BONAFIDE");
  const [studentId, setStudentId] = useState(user?.linkedIds?.[0] ?? "");
  const [purpose, setPurpose] = useState("");
  const role = user!.role;
  const family = role === "PARENT" || role === "STUDENT";
  const verifier = role === "STAFF" || role === "TEACHER" || role === "PRINCIPAL" || role === "SCHOOL_ADMIN";
  const releaser = role === "PRINCIPAL" || role === "SCHOOL_ADMIN";
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast({ kind: "success", title: ok }); reqs.reload(); } catch (e) { toast({ kind: "error", title: "Not done", description: (e as Error).message }); }
  };

  if (reqs.error) return <ErrorState error={reqs.error} onRetry={reqs.reload} />;
  return (
    <>
      <PageHeader title="Document requests" subtitle="Request, track, approve and issue certificates. A leaving certificate is given only after all fees are paid." />
      {(family || role === "STAFF") && (
        <Card className="mb-4">
          <CardHeader title="Request a document" icon={<FilePlus2 className="h-4 w-4" />} />
          <div className="grid gap-3 p-4 md:grid-cols-4">
            <Field label="Document"><Select value={typeCode} onChange={(e) => setTypeCode(e.target.value)}>{types.data?.map((t) => <option key={t.code} value={t.code}>{t.name}{t.protected ? " (protected)" : ""}</option>)}</Select></Field>
            <Field label="Student ID"><Input value={studentId} onChange={(e) => setStudentId(e.target.value)} placeholder="Student id" /></Field>
            <Field label="Purpose"><Input value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="Why is it needed?" /></Field>
            <div className="flex items-end"><Button onClick={() => run(() => srs.requestDoc({ studentId, typeCode, purpose }), "Request submitted")}>Submit request</Button></div>
          </div>
        </Card>
      )}
      <Card>
        {!reqs.data ? <Skeleton className="h-48" /> : !reqs.data.length ? <EmptyState title="No requests yet" /> : (
          <div className="divide-y">
            {reqs.data.map((r: DocRequest) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
                <div>
                  <p className="font-semibold">{r.type}{r.student ? ` — ${r.student}` : ""}</p>
                  <p className="text-xs text-muted">{r.purpose} · {fmtDate(r.createdAt)}{r.issueNumber ? ` · ${r.issueNumber}` : ""}</p>
                  <p className="mt-1 text-xs text-subtle">{r.history.at(-1)?.action}{r.history.at(-1)?.note ? ` — ${r.history.at(-1)?.note}` : ""}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={TONE[r.status] ?? "neutral"}>{r.status.replace("_", " ")}</Badge>
                  {verifier && r.status === "SUBMITTED" && <Button size="sm" variant="outline" onClick={() => run(() => srs.docVerify(r.id, "VERIFIED"), "Verified")}><ShieldCheck className="h-3.5 w-3.5" /> Verify</Button>}
                  {releaser && (r.status === "VERIFICATION" || r.status === "AWAITING_CLEARANCE") && <Button size="sm" onClick={() => run(() => srs.docAction(r.id, "approve"), "Decision recorded")}>Approve</Button>}
                  {releaser && r.status === "APPROVED" && <Button size="sm" onClick={() => run(() => srs.docAction(r.id, "issue"), "Issued")}>Issue</Button>}
                  {releaser && r.status === "ISSUED" && <Button size="sm" variant="outline" onClick={() => { const why = window.prompt("Reason for revoking?"); if (why) run(() => srs.docRevoke(r.id, why), "Revoked"); }}>Revoke</Button>}
                  {family && ["SUBMITTED", "VERIFICATION", "NEEDS_INFO"].includes(r.status) && <Button size="sm" variant="ghost" onClick={() => run(() => srs.docAction(r.id, "cancel"), "Cancelled")}>Cancel</Button>}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}
