"use client";
import { useEffect, useMemo, useState } from "react";
import {
  Check, CreditCard, Database, Fingerprint, HardDriveDownload, KeyRound, Library, Mail, MapPinned, MessageCircle, Minus, Plus,
  Search, ShieldCheck, Smartphone, UserPlus, Users, Download, Printer,
} from "lucide-react";
import { api } from "@/lib/api";
import { ROLE_LABEL, useAuth } from "@/lib/auth";
import { useApi, useDebounced } from "@/lib/hooks";
import type { BulkParentsResult, Role, UserAccount } from "@/lib/types";
import { SCHOOL } from "@/lib/school";
import { cn, downloadCsv, fmtDate, todayIso } from "@/lib/utils";
import { Avatar, Badge, Button, Card, CardHeader, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, Switch, Tabs } from "@/components/ui";
import { useAction } from "@/components/ui/toast";

type Tab = "school" | "master" | "roles" | "users" | "integrations" | "system";

export default function SettingsPage() {
  const [tab, setTab] = useState<Tab>("school");
  return (
    <>
      <PageHeader title="Settings" subtitle="School profile, lists, user accounts and access" />
      <Tabs className="mb-5" value={tab} onChange={setTab} items={[
        { value: "school", label: "School profile" }, { value: "users", label: "Users" }, { value: "master", label: "Lists" },
        { value: "roles", label: "Roles & permissions" }, { value: "integrations", label: "Integrations" }, { value: "system", label: "Backup & security" },
      ]} />
      {tab === "school" && <SchoolProfile />}
      {tab === "master" && <MasterData />}
      {tab === "roles" && <RolesMatrix />}
      {tab === "users" && <UsersTab />}
      {tab === "integrations" && <Integrations />}
      {tab === "system" && <SystemTab />}
    </>
  );
}

function SchoolProfile() {
  const { run, busy } = useAction();
  const s = useApi(() => api.admin.school());
  const [f, setF] = useState({ name: "", udiseCode: "", affiliationNo: "", address: "", dpoContact: "", bankAccountName: "", bankName: "", bankBranch: "", bankAccountNo: "", bankIfsc: "", upiId: "", staffWardPercent: "35", autoFeeReminders: false, feeReminderDays: "7" });
  useEffect(() => {
    if (s.data) setF({ name: s.data.name, udiseCode: /^\d{11}$/.test(s.data.udiseCode) ? s.data.udiseCode : "", affiliationNo: /^\d{6,10}$/.test(s.data.affiliationNo) ? s.data.affiliationNo : "", address: s.data.address, dpoContact: s.data.dpoContact,
      bankAccountName: s.data.bankAccountName ?? "", bankName: s.data.bankName ?? "", bankBranch: s.data.bankBranch ?? "", bankAccountNo: s.data.bankAccountNo ?? "", bankIfsc: s.data.bankIfsc ?? "", upiId: s.data.upiId ?? "",
      staffWardPercent: String(s.data.staffWardPercent ?? 35), autoFeeReminders: !!s.data.autoFeeReminders, feeReminderDays: String(s.data.feeReminderDays ?? 7) });
  }, [s.data]);
  if (!s.data) return <Skeleton className="h-80 rounded-2xl" />;
  const pct = Number(f.staffWardPercent), days = Number(f.feeReminderDays);
  const bad = f.bankAccountNo && !/^\d{9,18}$/.test(f.bankAccountNo) ? "The account number must have 9 to 18 digits" : f.bankIfsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(f.bankIfsc) ? "The IFSC must look like SBIN0001234"
    : f.upiId && !/^[\w.-]{2,64}@[A-Za-z][\w.-]+$/.test(f.upiId) ? "The UPI ID must look like name@bank" : f.staffWardPercent === "" || pct > 100 ? "The staff concession must be 0 to 100%" : !(days >= 1 && days <= 60) ? "Reminder days must be 1 to 60" : "";
  return (
    <Card className="max-w-3xl p-6">
      {!s.data.identityComplete && <p className="mb-5 rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning">Fill in the UDISE code, affiliation number and address. They are printed on certificates.</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="School name" className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="UDISE code" hint="11 digits"><Input inputMode="numeric" value={f.udiseCode} onChange={(e) => setF({ ...f, udiseCode: e.target.value.replace(/\D/g, "").slice(0, 11) })} /></Field>
        <Field label="Affiliation no." hint="6 to 10 digits"><Input inputMode="numeric" value={f.affiliationNo} onChange={(e) => setF({ ...f, affiliationNo: e.target.value.replace(/\D/g, "").slice(0, 10) })} /></Field>
        <Field label="Address" className="sm:col-span-2"><Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} placeholder="Street, town, district, PIN" /></Field>
        <Field label="Data protection contact" className="sm:col-span-2" hint="Who parents contact about their data (name, phone or email)"><Input value={f.dpoContact} onChange={(e) => setF({ ...f, dpoContact: e.target.value })} /></Field>
        <Field label="Time zone" hint="All dates and attendance use this zone"><Input value="Asia/Kolkata (IST, UTC+05:30)" disabled /></Field>
      </div>
      <h3 className="mt-8 font-display font-semibold">Bank account for fees</h3>
      <p className="mt-1 text-sm text-muted">Parents see these details on their Fees page and pay into this account. Check every digit before saving.</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field label="Account holder name"><Input value={f.bankAccountName} maxLength={120} onChange={(e) => setF({ ...f, bankAccountName: e.target.value })} /></Field>
        <Field label="Account number"><Input inputMode="numeric" autoComplete="off" value={f.bankAccountNo} onChange={(e) => setF({ ...f, bankAccountNo: e.target.value.replace(/\D/g, "").slice(0, 18) })} /></Field>
        <Field label="Bank"><Input value={f.bankName} maxLength={80} onChange={(e) => setF({ ...f, bankName: e.target.value })} /></Field>
        <Field label="Branch"><Input value={f.bankBranch} maxLength={80} onChange={(e) => setF({ ...f, bankBranch: e.target.value })} /></Field>
        <Field label="IFSC"><Input value={f.bankIfsc} onChange={(e) => setF({ ...f, bankIfsc: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 11) })} /></Field>
        <Field label="UPI ID"><Input value={f.upiId} maxLength={90} onChange={(e) => setF({ ...f, upiId: e.target.value.trim() })} placeholder="school@bank" /></Field>
      </div>
      <h3 className="mt-8 font-display font-semibold">Fee rules</h3>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field label="Concession for children of staff (%)"><Input inputMode="numeric" value={f.staffWardPercent} onChange={(e) => setF({ ...f, staffWardPercent: e.target.value.replace(/\D/g, "").slice(0, 3) })} /></Field>
        <Field label="Repeat overdue message every (days)"><Input inputMode="numeric" value={f.feeReminderDays} onChange={(e) => setF({ ...f, feeReminderDays: e.target.value.replace(/\D/g, "").slice(0, 2) })} /></Field>
        <div className="flex items-center gap-3 text-sm sm:col-span-2"><Switch checked={f.autoFeeReminders} onChange={(v) => setF({ ...f, autoFeeReminders: v })} label="Automatic overdue messages" /> <span>Message parents automatically when a fee is overdue <span className="text-muted">(in their login; SMS is not connected)</span></span></div>
      </div>
      {bad && <p className="mt-4 text-sm text-danger">{bad}</p>}
      <Button className="mt-6" loading={busy} disabled={!!bad} onClick={() => run(async () => { await api.admin.saveSchool({ ...f, staffWardPercent: pct, feeReminderDays: days }); await s.reload(); }, { title: "School profile saved" })}>Save changes</Button>
    </Card>
  );
}

/** Lists the office keeps; the same values appear in the forms, where "+ Add new" adds to them. Religion is not collected. */
const LISTS: { type: string; label: string }[] = [
  { type: "caste", label: "Castes" }, { type: "caste_category", label: "Caste categories" }, { type: "expense_category", label: "Expense categories" },
  { type: "city", label: "Towns & villages" }, { type: "taluka", label: "Talukas" }, { type: "district", label: "Districts" },
  { type: "bank", label: "Banks" }, { type: "holiday", label: "Holidays" }, { type: "leave_type", label: "Leave types" },
  { type: "previous_school", label: "Feeder schools" },
];

function MasterData() {
  const { run, busy } = useAction();
  const [key, setKey] = useState(LISTS[0].type);
  const items = useApi(() => api.admin.masters(key), [key]);
  const [v, setV] = useState("");
  const label = LISTS.find((l) => l.type === key)!.label;
  return (
    <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
      <Card className="p-2">
        {LISTS.map((l) => (
          <button key={l.type} onClick={() => setKey(l.type)} className={cn("flex w-full items-center rounded-xl px-3 py-2 text-left text-sm", key === l.type ? "bg-primary-soft font-semibold text-primary" : "hover:bg-surface-2")}>{l.label}</button>
        ))}
      </Card>
      <Card>
        <CardHeader title={label} subtitle="Values the office keeps for reference" icon={<Database className="h-4 w-4" />} />
        <form className="flex gap-2 p-5 pb-0" onSubmit={async (e) => { e.preventDefault(); const val = v.trim(); if (!val) return; if (await run(() => api.admin.addMaster(key, val), { title: `Added to ${label}` })) { setV(""); items.reload(); } }}>
          <Input value={v} onChange={(e) => setV(e.target.value)} placeholder={`Add to ${label.toLowerCase()}…`} />
          <Button type="submit" loading={busy}><Plus className="h-4 w-4" /> Add</Button>
        </form>
        {!items.data ? <Skeleton className="m-5 h-24" /> : items.data.length === 0 ? <p className="p-5 text-sm text-muted">Nothing added yet.</p> : (
          <ul className="grid gap-2 p-5 sm:grid-cols-2 xl:grid-cols-3">
            {items.data.map((x) => (
              <li key={x.id} className="group flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-sm">
                <span>{x.value}</span>
                <button onClick={async () => { if (await run(() => api.admin.removeMaster(key, x.id), { title: "Removed", description: x.value })) items.reload(); }} className="text-xs font-semibold text-subtle transition hover:text-danger">Remove</button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

const ROLES: Role[] = ["SCHOOL_ADMIN", "PRINCIPAL", "TEACHER", "ACCOUNTANT", "STAFF", "PARENT", "STUDENT"];

function RolesMatrix() {
  const r = useApi(() => api.admin.roles());
  const data = r.data;
  if (!data) return <Skeleton className="h-96 rounded-2xl" />;
  return (
    <Card>
      <CardHeader title="What each role can do" subtitle="This is the access the system enforces right now. Parents and students only ever see their own children's records; teachers only their own classes." icon={<ShieldCheck className="h-4 w-4" />} />
      <div className="mt-4 overflow-x-auto">
        <table className="table-base">
          <thead><tr><th>Permission</th>{ROLES.map((x) => <th key={x} className="text-center">{ROLE_LABEL[x]}</th>)}</tr></thead>
          <tbody>{data.permissions.map((p) => (
            <tr key={p}>
              <td className="font-mono text-xs font-semibold">{p}</td>
              {ROLES.map((x) => {
                const on = data.roles[x]?.includes(p);
                return <td key={x} className="text-center"><span className={cn("mx-auto grid h-7 w-7 place-items-center rounded-lg", on ? "bg-success text-primary-fg" : "bg-surface-2 text-subtle")}>{on ? <Check className="h-4 w-4" /> : <Minus className="h-3.5 w-3.5" />}</span></td>;
              })}
            </tr>
          ))}</tbody>
        </table>
      </div>
      <p className="border-t px-5 py-3 text-xs text-muted">To change what a role can do, ask your software provider. Changes are made centrally so they are tested and audited.</p>
    </Card>
  );
}
const suggestPassword = () => {
  const words = ["Mango", "River", "Lotus", "Tiger", "Cloud", "Peacock", "Banyan", "Monsoon"];
  return `${words[Math.floor(Math.random() * words.length)]}-${Math.floor(1000 + Math.random() * 9000)}-${words[Math.floor(Math.random() * words.length)]}`;
};

function UsersTab() {
  const { user: me } = useAuth();
  const { run, busy } = useAction();
  const users = useApi(() => api.admin.users());
  const staff = useApi(() => api.staff.list());
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [pw, setPw] = useState<UserAccount | null>(null);
  const [newPw, setNewPw] = useState("");
  const [f, setF] = useState({ fullName: "", email: "", phone: "", role: "PARENT" as Role, password: "", staffId: "", studentIds: [] as string[] });
  const [bulk, setBulk] = useState(false);
  const phoneOk = /^[6-9]\d{9}$/.test(f.phone.replace(/\D/g, "").slice(-10)) && f.phone.replace(/\D/g, "").length >= 10;
  const who = (u: { email?: string; phone?: string }) => u.email || u.phone || "";
  const [sq, setSq] = useState(""); const dsq = useDebounced(sq, 250);
  const found = useApi(() => (open && dsq.trim() ? api.students.list({ q: dsq, pageSize: 8 }) : Promise.resolve(null)), [open, dsq]);
  const [picked, setPicked] = useState<{ id: string; label: string }[]>([]);
  const family = f.role === "PARENT" || f.role === "STUDENT";
  const staffRole = f.role === "TEACHER" || f.role === "PRINCIPAL";
  const rows = useMemo(() => (users.data ?? []).filter((u) => !q || (u.fullName + u.email + (u.phone ?? "") + ROLE_LABEL[u.role]).toLowerCase().includes(q.toLowerCase())), [users.data, q]);

  const start = () => { setF({ fullName: "", email: "", phone: "", role: "PARENT", password: suggestPassword(), staffId: "", studentIds: [] }); setPicked([]); setSq(""); setOpen(true); };
  const create = async () => {
    const body = {
      fullName: f.fullName.trim(), role: f.role, password: f.password,
      ...(f.email.trim() ? { email: f.email.trim().toLowerCase() } : {}), ...(f.phone.trim() ? { phone: f.phone.trim() } : {}),
      ...(staffRole && f.staffId ? { staffId: f.staffId } : {}), ...(family ? { studentIds: picked.map((p) => p.id) } : {}),
    };
    if (await run(() => api.admin.createUser(body), { title: "Account created", description: `Sign-in: ${body.email ?? body.phone}, temporary password: ${f.password}. They choose their own at first sign-in.` })) { setOpen(false); users.reload(); }
  };

  return (
    <Card>
      <CardHeader title="User accounts" subtitle="Who can sign in, and with which role" icon={<Users className="h-4 w-4" />} action={<div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setBulk(true)}><Users className="h-4 w-4" /> Parent logins</Button><Button size="sm" onClick={start}><UserPlus className="h-4 w-4" /> Add user</Button></div>} />
      <div className="p-4 pb-0"><Input icon={<Search className="h-4 w-4" />} placeholder="Search name, email, mobile or role…" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-sm" /></div>
      {!users.data ? <Skeleton className="m-5 h-60" /> : rows.length === 0 ? <EmptyState title="No accounts found" /> : (
        <div className="mt-4 overflow-x-auto"><table className="table-base">
          <thead><tr><th>User</th><th>Role</th><th>Status</th><th>Last sign-in</th><th /></tr></thead>
          <tbody>{rows.map((u) => (
            <tr key={u.id}>
              <td><div className="flex items-center gap-2.5"><Avatar name={u.fullName} size={32} /><div><p className="font-medium">{u.fullName}</p><p className="text-xs text-subtle">{[u.email, u.phone].filter(Boolean).join(" · ")}</p></div></div></td>
              <td><Badge tone="primary">{ROLE_LABEL[u.role]}</Badge>{u.studentIds.length > 0 && <span className="ml-1.5 text-xs text-subtle">{u.studentIds.length} child{u.studentIds.length > 1 ? "ren" : ""}</span>}</td>
              <td><div className="flex flex-wrap gap-1"><Badge tone={u.status === "ACTIVE" ? "success" : "danger"} dot>{u.status === "ACTIVE" ? "Active" : "Inactive"}</Badge>{u.twoStep && <Badge tone="info">2-step</Badge>}{u.mustChangePassword && <Badge tone="warning">Temporary password</Badge>}</div></td>
              <td className="text-muted">{u.lastLoginAt ? fmtDate(u.lastLoginAt, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "Never"}</td>
              <td className="whitespace-nowrap text-right">
                <Button size="sm" variant="ghost" onClick={() => { setPw(u); setNewPw(suggestPassword()); }}><KeyRound className="h-3.5 w-3.5" /> Set password</Button>
                {u.twoStep && <Button size="sm" variant="ghost" disabled={busy} onClick={async () => { if (window.confirm(`Turn off two-step sign-in for ${u.fullName}? Do this only if they lost their phone. They can turn it on again from My profile.`) && await run(() => api.admin.updateUser(u.id, { resetTwoStep: true }), { title: "Two-step sign-in turned off", description: u.fullName })) users.reload(); }}>Reset 2-step</Button>}
                {u.id !== me?.id && <Button size="sm" variant="ghost" disabled={busy} onClick={async () => { if (await run(() => api.admin.updateUser(u.id, { status: u.status === "ACTIVE" ? "INACTIVE" : "ACTIVE" }), { title: u.status === "ACTIVE" ? "Account turned off" : "Account turned on", description: who(u) })) users.reload(); }}>{u.status === "ACTIVE" ? "Turn off" : "Turn on"}</Button>}
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Add a user" subtitle="The person signs in with this email or mobile number and the password below, then chooses their own. Share it privately."
        footer={<><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button loading={busy} disabled={!f.fullName.trim() || (!f.email.includes("@") && !phoneOk) || (!!f.email.trim() && !f.email.includes("@")) || (!!f.phone.trim() && !phoneOk) || f.password.length < 10 || (family && !picked.length)} onClick={create}>Create account</Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Role"><Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select></Field>
          <Field label="Full name"><Input value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} placeholder="e.g. Jyoti Patil" /></Field>
          <Field label="Email" hint="Email or mobile number (or both)"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="name@example.com" /></Field>
          <Field label="Mobile number" hint={f.phone && !phoneOk ? "10-digit Indian mobile number" : undefined}><Input inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="98XXXXXXXX" /></Field>
          <Field label="Password" className="sm:col-span-2" hint="At least 10 characters with letters and numbers. A suggestion is filled in."><Input value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
          {staffRole && <Field label="Staff record" className="sm:col-span-2" hint="Links the login to the teacher's classes and timetable"><Select value={f.staffId} onChange={(e) => setF({ ...f, staffId: e.target.value })}><option value="">Choose…</option>{staff.data?.map((s) => <option key={s.id} value={s.id}>{s.fullName} · {s.staffCode}</option>)}</Select></Field>}
          {family && <div className="sm:col-span-2">
            <Field label={f.role === "PARENT" ? "Children" : "Student"} hint="Search by name, admission no. or a parent's phone"><Input icon={<Search className="h-4 w-4" />} value={sq} onChange={(e) => setSq(e.target.value)} placeholder="e.g. Harshit or 9876543210" /></Field>
            {found.data && <div className="mt-2 max-h-40 overflow-y-auto rounded-xl border">{found.data.items.length ? found.data.items.map((st) => (
              <button key={st.id} type="button" onClick={() => { if (!picked.some((p) => p.id === st.id)) setPicked(f.role === "STUDENT" ? [{ id: st.id, label: st.fullName }] : [...picked, { id: st.id, label: st.fullName }]); }}
                className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-surface-2"><span className="font-medium">{st.fullName}</span><span className="text-xs text-subtle">{st.className} · {st.admissionNumber}</span></button>
            )) : <p className="px-3 py-2 text-sm text-muted">No student found</p>}</div>}
            {picked.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{picked.map((p) => <Badge key={p.id} tone="primary">{p.label} <button type="button" className="ml-1" onClick={() => setPicked(picked.filter((x) => x.id !== p.id))} aria-label={`Remove ${p.label}`}>×</button></Badge>)}</div>}
          </div>}
        </div>
      </Modal>

      <Modal open={!!pw} onClose={() => setPw(null)} title="Set a new password" subtitle={pw ? `${pw.fullName} · ${who(pw)}. They are signed out everywhere, sign in with this password next time and then choose their own.` : ""}
        footer={<><Button variant="outline" onClick={() => setPw(null)}>Cancel</Button><Button loading={busy} disabled={newPw.length < 10} onClick={async () => { if (pw && await run(() => api.admin.updateUser(pw.id, { password: newPw }), { title: "Password changed", description: `New password for ${who(pw)}: ${newPw}` })) setPw(null); }}>Save password</Button></>}>
        <Field label="New password" hint="At least 10 characters with letters and numbers"><Input value={newPw} onChange={(e) => setNewPw(e.target.value)} /></Field>
      </Modal>
      <BulkParents open={bulk} onClose={() => { setBulk(false); users.reload(); }} />
    </Card>
  );
}

/** Parent logins for every family in one go, with printable slips (shown once). */
function BulkParents({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { run, busy } = useAction();
  const [plan, setPlan] = useState<BulkParentsResult | null>(null);
  const [done, setDone] = useState<BulkParentsResult | null>(null);
  useEffect(() => {
    if (!open) { setPlan(null); setDone(null); return; }
    let alive = true;
    api.admin.bulkParents({ dryRun: true }).then((r) => alive && setPlan(r)).catch(() => alive && setPlan(null));
    return () => { alive = false; };
  }, [open]);
  const signInUrl = typeof window !== "undefined" ? `${window.location.origin}/login` : "/login";
  const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
  const print = () => {
    const w = window.open("", "_blank");
    if (!w || !done) return;
    w.document.write(`<!doctype html><html><head><title>Parent sign-in slips</title><style>
      body{font-family:system-ui,sans-serif;margin:16px} .s{border:1px dashed #888;padding:14px 16px;margin:0 0 12px;break-inside:avoid;border-radius:6px}
      h3{margin:0 0 4px;font-size:15px} p{margin:3px 0;font-size:13px} b{font-family:ui-monospace,monospace;font-size:14px} small{color:#555}
      @media print{.s{page-break-inside:avoid}}</style></head><body>
      ${done.slips.map((x) => `<div class="s"><h3>${esc(SCHOOL.name)} — parent sign-in</h3>
        <p>Parent: ${esc(x.name)}</p><p>Child${x.children.length > 1 ? "ren" : ""}: ${esc(x.children.join(", "))}</p>
        <p>Website: <b>${esc(signInUrl)}</b></p><p>Mobile number: <b>${esc(x.phone)}</b> &nbsp; Temporary password: <b>${esc(x.password)}</b></p>
        <small>Sign in with your mobile number and this password. You will then choose your own password. Keep this slip private.</small></div>`).join("")}
      </body></html>`);
    w.document.close(); w.focus(); w.print();
  };
  return (
    <Modal open={open} onClose={onClose} size="lg" title="Parent logins for all families"
      subtitle="One login per parent mobile number; brothers and sisters share it. Parents sign in with their mobile number and choose their own password the first time."
      footer={done ? <><Button variant="outline" onClick={() => downloadCsv(`parent-logins-${todayIso()}.csv`, done.slips.map((x) => ({ parent: x.name, mobile: x.phone, temporary_password: x.password, children: x.children.join("; ") })))}><Download className="h-4 w-4" /> Download list</Button><Button onClick={print}><Printer className="h-4 w-4" /> Print slips</Button></>
        : <><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!plan || (!plan.newAccounts && !plan.newLinks)} onClick={async () => { let r: BulkParentsResult | undefined; if (await run(async () => { r = await api.admin.bulkParents({}); }, { title: "Parent logins created" })) setDone(r!); }}>Create {plan?.newAccounts ?? ""} logins</Button></>}>
      {!plan && !done ? <Skeleton className="h-32" /> : done ? (
        <div className="space-y-3 text-sm">
          <p className="rounded-xl bg-success-soft px-3 py-2 text-success">Created {done.slips.length} parent logins{done.newLinks ? ` and linked ${done.newLinks} more children to existing logins` : ""}.</p>
          <p className="rounded-xl bg-warning-soft px-3 py-2 text-warning">Print or download the slips <b>now</b>: the temporary passwords are shown only this once. Keep the printout safe and hand each slip to its family. Delete the downloaded file afterwards.</p>
          <div className="max-h-64 overflow-y-auto rounded-xl border"><table className="table-base"><thead><tr><th>Parent</th><th>Mobile</th><th>Children</th></tr></thead>
            <tbody>{done.slips.slice(0, 200).map((x) => <tr key={x.phone}><td>{x.name}</td><td className="font-mono">{x.phone}</td><td className="text-xs">{x.children.join(", ")}</td></tr>)}</tbody></table></div>
        </div>
      ) : plan && (
        <div className="space-y-3 text-sm">
          <div className="grid grid-cols-3 gap-2 text-center">
            {[["Families", plan.families], ["New logins", plan.newAccounts], ["Children without a mobile number", plan.childrenWithoutMobile]].map(([k, v]) => <div key={k} className="rounded-xl bg-surface-2 py-3"><p className="text-[11px] text-muted">{k}</p><p className="font-display text-xl font-bold">{v}</p></div>)}
          </div>
          {plan.newLinks > 0 && <p>{plan.newLinks} newly admitted children will be added to their family&apos;s existing login.</p>}
          {plan.phoneUsedByStaff > 0 && <p className="text-warning">{plan.phoneUsedByStaff} parent mobile number(s) already belong to a staff login and are skipped.</p>}
          {plan.childrenWithoutMobile > 0 && <p className="text-muted">Children whose form has no usable mobile number (their family can be added one by one with Add user): {plan.withoutMobile.map((x) => `${x.name} (${x.admissionNumber})`).join(", ")}{plan.childrenWithoutMobile > plan.withoutMobile.length ? "…" : ""}</p>}
          {!plan.newAccounts && !plan.newLinks && <p className="text-muted">Every family already has a login.</p>}
        </div>
      )}
    </Modal>
  );
}

function Integrations() {
  const list = [
    ["Email", "Receipts and notices by email", Mail], ["SMS gateway", "Absence alerts and reminders by SMS", Smartphone],
    ["WhatsApp Business", "Notices, fee reminders, absence alerts", MessageCircle], ["Payment gateway", "UPI, cards and net banking for online fees", CreditCard],
    ["Biometric / RFID attendance", "Automatic attendance marking", Fingerprint], ["Transport GPS", "Live bus location for parents", MapPinned],
    ["Library barcode", "Issue and return by barcode scan", Library], ["Accounting (Tally) export", "Day book export for accounts", HardDriveDownload],
  ] as const;
  return (
    <>
      <p className="mb-4 rounded-xl bg-surface-2 px-4 py-3 text-sm text-muted">None of these services is connected yet. Until they are, messages and reminders are shown inside the app only, and fees are paid at the school office. Ask your software provider to connect the ones you need.</p>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {list.map(([t, d, I]) => (
          <Card key={t} className="flex flex-col p-5">
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-primary-soft text-primary"><I className="h-5 w-5" /></span>
            <p className="mt-4 font-semibold">{t}</p><p className="mt-1 flex-1 text-sm text-muted">{d}</p>
            <div className="mt-4"><Badge>Not connected</Badge></div>
          </Card>
        ))}
      </div>
    </>
  );
}

function SystemTab() {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="p-5">
        <h3 className="font-display font-semibold">Backups</h3>
        <p className="mt-3 text-sm text-muted">The school&apos;s data is stored in a managed PostgreSQL database, which can be restored to an earlier point in time by your software provider. In addition, your software provider should save a full copy regularly (for example every week) with <code className="rounded bg-surface-2 px-1">npm run db:backup</code> and keep it encrypted and offline. A copy can be restored only into a new, empty database, so a restore never overwrites live data. The copy holds every family&apos;s personal data: keep it private and delete old copies.</p>
      </Card>
      <Card className="p-5">
        <h3 className="font-display font-semibold">Security</h3>
        <ul className="mt-3 space-y-2 text-sm">
          {[
            "Passwords are stored only as secure hashes, never in plain text",
            "Two-step sign-in with an authenticator app (My profile); recommended for admin, principal and accounts",
            "Wrong passwords from an unknown device pause sign-in for that account for up to 15 minutes; a device the person has used before keeps working",
            "Passwords set by the office are temporary: people choose their own at first sign-in",
            "People are signed out after 30 minutes without activity",
            "Every sign-in and every change is recorded in the audit log",
          ].map((l) => (
            <li key={l} className="flex items-start gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-success" /> {l}</li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
