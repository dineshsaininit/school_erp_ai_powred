"use client";
import { useMemo, useState } from "react";
import { MessageCircle, MessageSquare, Pin, Plus, Search, Send } from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import type { Notice } from "@/lib/types";
import { cn, fmtDate } from "@/lib/utils";
import { Avatar, Badge, Button, Card, CardHeader, Field, Input, Modal, PageHeader, Select, Skeleton, Switch, Tabs, Textarea } from "@/components/ui";
import { useAction, useToast } from "@/components/ui/toast";

const CAT: Record<Notice["category"], { tone: "danger" | "success" | "primary" | "warning" | "info" | "neutral"; label: string }> = {
  URGENT: { tone: "danger", label: "Urgent" }, HOLIDAY: { tone: "success", label: "Holiday" }, ACADEMIC: { tone: "primary", label: "Academic" },
  FEES: { tone: "warning", label: "Fees" }, EVENT: { tone: "info", label: "Event" }, GENERAL: { tone: "neutral", label: "General" },
};

export default function CommunicationPage() {
  const { user } = useAuth();
  const staff = !["PARENT", "STUDENT"].includes(user!.role);
  const [tab, setTab] = useState<"notices" | "broadcast">("notices");
  return (
    <>
      <PageHeader title="Notices" subtitle="Announcements for parents, students and staff" />
      <Tabs className="mb-5" value={tab} onChange={setTab} items={[{ value: "notices", label: "Notice board" }, ...(staff && user!.role !== "TEACHER" ? [{ value: "broadcast" as const, label: "Broadcast" }] : [])]} />
      {tab === "notices" && <Notices canPost={staff} />}
      {tab === "broadcast" && <Broadcast />}
    </>
  );
}

function Notices({ canPost }: { canPost: boolean }) {
  const toast = useToast();
  const { user } = useAuth();
  const list = useApi(() => api.notices.list());
  const [cat, setCat] = useState<"" | Notice["category"]>("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ title: "", body: "", category: "GENERAL" as Notice["category"], audience: ["ALL"] as Notice["audience"], pinned: false });
  const act = useAction();
  const aud = user!.role === "PARENT" ? "PARENTS" : user!.role === "STUDENT" ? "STUDENTS" : null;
  const rows = useMemo(() => (list.data ?? []).filter((n) => (!cat || n.category === cat) && (!aud || n.audience.includes("ALL") || n.audience.includes(aud)) && (!q || (n.title + n.body).toLowerCase().includes(q.toLowerCase()))), [list.data, cat, q, aud]);
  return (
    <>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <div className="flex-1"><Input icon={<Search className="h-4 w-4" />} placeholder="Search notices…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Select value={cat} onChange={(e) => setCat(e.target.value as typeof cat)} className="sm:w-44" aria-label="Category"><option value="">All categories</option>{Object.entries(CAT).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select>
        {canPost && <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" /> New notice</Button>}
      </div>
      {!list.data ? <Skeleton className="h-96 rounded-2xl" /> : (
        <div className="grid gap-4 md:grid-cols-2">
          {rows.map((n) => (
            <Card key={n.id} hover className={cn("relative p-5", n.pinned && "ring-2 ring-primary/25")}>
              {n.pinned && <span className="absolute right-4 top-4 flex items-center gap-1 text-xs font-semibold text-primary"><Pin className="h-3.5 w-3.5" /> Pinned</span>}
              <div className="flex flex-wrap items-center gap-2"><Badge tone={CAT[n.category].tone}>{CAT[n.category].label}</Badge>{n.audience.map((a) => <Badge key={a}>{a.toLowerCase()}</Badge>)}</div>
              <h3 className="mt-3 font-display text-lg font-semibold leading-snug">{n.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{n.body}</p>
              <div className="mt-4 flex items-center gap-2 border-t pt-3 text-xs text-subtle"><Avatar name={n.author} size={22} /> {n.author} · {fmtDate(n.date)}</div>
            </Card>
          ))}
        </div>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="Post a notice" size="lg"
        footer={<><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button disabled={!f.title || !f.body} onClick={async () => { let n: Notice | undefined; if (await act.run(async () => { n = await api.notices.create({ ...f, author: user!.name }); }, { title: "Notice published", description: "It is now on the Notice board." })) { list.setData([n!, ...(list.data ?? [])]); setOpen(false); setF({ ...f, title: "", body: "" }); } }}><Send className="h-4 w-4" /> Publish</Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Title" className="sm:col-span-2"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
          <Field label="Message" className="sm:col-span-2"><Textarea value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} className="min-h-[120px]" /></Field>
          <Field label="Category"><Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as Notice["category"] })}>{Object.entries(CAT).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select></Field>
          <Field label="Audience"><Select value={f.audience[0]} onChange={(e) => setF({ ...f, audience: [e.target.value as Notice["audience"][number]] })}><option value="ALL">Everyone</option><option value="PARENTS">Parents</option><option value="STUDENTS">Students</option><option value="STAFF">Staff</option></Select></Field>
          <div className="flex items-center justify-between rounded-xl border p-3 sm:col-span-2"><span className="flex items-center gap-2 text-sm"><Pin className="h-4 w-4 text-primary" /> Pin to top of notice board</span><Switch checked={f.pinned} onChange={(v) => setF({ ...f, pinned: v })} label="Pin notice" /></div>
        </div>
      </Modal>
    </>
  );
}

function Broadcast() {
  const toast = useToast();
  const { run, busy } = useAction();
  const { user } = useAuth();
  const [aud, setAud] = useState<Notice["audience"][number]>("PARENTS");
  const [title, setTitle] = useState("");
  const [msg, setMsg] = useState("");
  const sign = "— International Olympiad School";
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
      <Card className="p-5">
        <p className="mb-4 rounded-xl bg-surface-2 px-3 py-2 text-sm text-muted">SMS and WhatsApp sending is not connected yet. Post the message in the app (parents see it under Notices), and copy the same text into your school WhatsApp group.</p>
        <div className="grid gap-4">
          <Field label="Who should see it"><Select value={aud} onChange={(e) => setAud(e.target.value as typeof aud)}>
            <option value="PARENTS">Parents</option><option value="ALL">Everyone</option><option value="STAFF">Staff</option><option value="STUDENTS">Students</option>
          </Select></Field>
          <Field label="Template"><Select value="" onChange={(e) => { const [t, m] = e.target.value.split("|"); if (m) { setTitle(t); setMsg(m); } }}>
            <option value="">Choose a template…</option>
            <option value={`Fee reminder|Dear Parent, this is a reminder that the next fee installment is due soon. Please pay at the school office. ${sign}`}>Fee reminder</option>
            <option value={`Absence|Dear Parent, your ward was absent today. Please inform the class teacher of the reason. ${sign}`}>Absence alert</option>
            <option value={`Parent–Teacher Meeting|Dear Parent, you are invited to the Parent–Teacher Meeting. Please check the date and time with the class teacher. ${sign}`}>PTM invitation</option>
            <option value={`Holiday|Dear Parent, the school will remain closed on the dates given. Classes resume after the holiday. ${sign}`}>Holiday</option>
          </Select></Field>
          <Field label="Title"><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Parent–Teacher Meeting on Saturday" /></Field>
          <Field label="Message" hint={`${msg.length} characters`}><Textarea value={msg} onChange={(e) => setMsg(e.target.value)} className="min-h-[140px]" /></Field>
        </div>
      </Card>
      <div className="space-y-4">
        <Card>
          <CardHeader title="Preview" icon={<MessageSquare className="h-4 w-4" />} />
          <div className="p-5"><div className="mx-auto max-w-[260px] rounded-[28px] border-[6px] border-fg/80 bg-surface-2 p-3"><div className="rounded-2xl rounded-bl-md bg-surface p-3 text-xs shadow-sm"><b>{title || "Title"}</b><br />{msg || "Your message"}</div></div></div>
        </Card>
        <Card className="space-y-2 p-5">
          <Button className="w-full" size="lg" loading={busy} disabled={!title.trim() || !msg.trim()}
            onClick={async () => { if (await run(() => api.notices.create({ title: title.trim(), body: msg.trim(), category: "GENERAL", audience: [aud], pinned: false, author: user!.name }), { title: "Posted in the app", description: "It is now on the Notice board." })) { setTitle(""); setMsg(""); } }}>
            <Send className="h-4 w-4" /> Post in the app
          </Button>
          <Button className="w-full" variant="outline" disabled={!msg.trim()} onClick={async () => {
            try { await navigator.clipboard.writeText(title ? `${title}\n\n${msg}` : msg); toast({ kind: "success", title: "Copied", description: "Paste it into WhatsApp or an SMS." }); }
            catch { toast({ kind: "error", title: "Could not copy", description: "Select the message and copy it by hand." }); }
          }}><MessageCircle className="h-4 w-4" /> Copy text for WhatsApp / SMS</Button>
        </Card>
      </div>
    </div>
  );
}
