"use client";
import { useEffect, useMemo, useState } from "react";
import {
  Check, CreditCard, Database, Fingerprint, HardDriveDownload, KeyRound, Library, Mail, MapPinned, MessageCircle, Minus, Plus,
  Search, ShieldCheck, Smartphone, UserPlus, Users,
} from "lucide-react";
import { api } from "@/lib/api";
import { ROLE_LABEL, useAuth } from "@/lib/auth";
import { useApi, useDebounced } from "@/lib/hooks";
import type { Role, UserAccount } from "@/lib/types";
import { cn, fmtDate } from "@/lib/utils";
import { Avatar, Badge, Button, Card, CardHeader, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, Tabs } from "@/components/ui";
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
  const [f, setF] = useState({ name: "", udiseCode: "", affiliationNo: "", address: "", dpoContact: "" });
  useEffect(() => {
    if (s.data) setF({ name: s.data.name, udiseCode: /^\d{11}$/.test(s.data.udiseCode) ? s.data.udiseCode : "", affiliationNo: /^\d{6,10}$/.test(s.data.affiliationNo) ? s.data.affiliationNo : "", address: s.data.address, dpoContact: s.data.dpoContact });
  }, [s.data]);
  if (!s.data) return <Skeleton className="h-80 rounded-2xl" />;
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
      <Button className="mt-6" loading={busy} onClick={() => run(async () => { await api.admin.saveSchool(f); await s.reload(); }, { title: "School profile saved" })}>Save changes</Button>
    </Card>
  );
}

/** Lists the office keeps for its own use. Religion and caste are deliberately not collected. */
const LISTS: { type: string; label: string }[] = [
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
                return <td key={x} className="text-center"><span className={cn("mx-auto grid h-7 w-7 place-items-center rounded-lg", on ? "bg-success text-white" : "bg-surface-2 text-subtle")}>{on ? <Check className="h-4 w-4" /> : <Minus className="h-3.5 w-3.5" />}</span></td>;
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
  const [f, setF] = useState({ fullName: "", email: "", role: "PARENT" as Role, password: "", staffId: "", studentIds: [] as string[] });
  const [sq, setSq] = useState(""); const dsq = useDebounced(sq, 250);
  const found = useApi(() => (open && dsq.trim() ? api.students.list({ q: dsq, pageSize: 8 }) : Promise.resolve(null)), [open, dsq]);
  const [picked, setPicked] = useState<{ id: string; label: string }[]>([]);
  const family = f.role === "PARENT" || f.role === "STUDENT";
  const staffRole = f.role === "TEACHER" || f.role === "PRINCIPAL";
  const rows = useMemo(() => (users.data ?? []).filter((u) => !q || (u.fullName + u.email + ROLE_LABEL[u.role]).toLowerCase().includes(q.toLowerCase())), [users.data, q]);

  const start = () => { setF({ fullName: "", email: "", role: "PARENT", password: suggestPassword(), staffId: "", studentIds: [] }); setPicked([]); setSq(""); setOpen(true); };
  const create = async () => {
    const body = {
      fullName: f.fullName.trim(), email: f.email.trim().toLowerCase(), role: f.role, password: f.password,
      ...(staffRole && f.staffId ? { staffId: f.staffId } : {}), ...(family ? { studentIds: picked.map((p) => p.id) } : {}),
    };
    if (await run(() => api.admin.createUser(body), { title: "Account created", description: `Give ${body.email} this password: ${f.password}` })) { setOpen(false); users.reload(); }
  };

  return (
    <Card>
      <CardHeader title="User accounts" subtitle="Who can sign in, and with which role" icon={<Users className="h-4 w-4" />} action={<Button size="sm" onClick={start}><UserPlus className="h-4 w-4" /> Add user</Button>} />
      <div className="p-4 pb-0"><Input icon={<Search className="h-4 w-4" />} placeholder="Search name, email or role…" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-sm" /></div>
      {!users.data ? <Skeleton className="m-5 h-60" /> : rows.length === 0 ? <EmptyState title="No accounts found" /> : (
        <div className="mt-4 overflow-x-auto"><table className="table-base">
          <thead><tr><th>User</th><th>Role</th><th>Status</th><th>Last sign-in</th><th /></tr></thead>
          <tbody>{rows.map((u) => (
            <tr key={u.id}>
              <td><div className="flex items-center gap-2.5"><Avatar name={u.fullName} size={32} /><div><p className="font-medium">{u.fullName}</p><p className="text-xs text-subtle">{u.email}</p></div></div></td>
              <td><Badge tone="primary">{ROLE_LABEL[u.role]}</Badge>{u.studentIds.length > 0 && <span className="ml-1.5 text-xs text-subtle">{u.studentIds.length} child{u.studentIds.length > 1 ? "ren" : ""}</span>}</td>
              <td><Badge tone={u.status === "ACTIVE" ? "success" : "danger"} dot>{u.status === "ACTIVE" ? "Active" : "Inactive"}</Badge></td>
              <td className="text-muted">{u.lastLoginAt ? fmtDate(u.lastLoginAt, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "Never"}</td>
              <td className="whitespace-nowrap text-right">
                <Button size="sm" variant="ghost" onClick={() => { setPw(u); setNewPw(suggestPassword()); }}><KeyRound className="h-3.5 w-3.5" /> Set password</Button>
                {u.id !== me?.id && <Button size="sm" variant="ghost" disabled={busy} onClick={async () => { if (await run(() => api.admin.updateUser(u.id, { status: u.status === "ACTIVE" ? "INACTIVE" : "ACTIVE" }), { title: u.status === "ACTIVE" ? "Account turned off" : "Account turned on", description: u.email })) users.reload(); }}>{u.status === "ACTIVE" ? "Turn off" : "Turn on"}</Button>}
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Add a user" subtitle="The person signs in with this email and password. Share the password privately."
        footer={<><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button loading={busy} disabled={!f.fullName.trim() || !f.email.includes("@") || f.password.length < 10 || (family && !picked.length)} onClick={create}>Create account</Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Role"><Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select></Field>
          <Field label="Full name"><Input value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} placeholder="e.g. Jyoti Patil" /></Field>
          <Field label="Email" className="sm:col-span-2"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="name@example.com" /></Field>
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

      <Modal open={!!pw} onClose={() => setPw(null)} title="Set a new password" subtitle={pw ? `${pw.fullName} · ${pw.email}. They are signed out everywhere and use the new password next time.` : ""}
        footer={<><Button variant="outline" onClick={() => setPw(null)}>Cancel</Button><Button loading={busy} disabled={newPw.length < 10} onClick={async () => { if (pw && await run(() => api.admin.updateUser(pw.id, { password: newPw }), { title: "Password changed", description: `New password for ${pw.email}: ${newPw}` })) setPw(null); }}>Save password</Button></>}>
        <Field label="New password" hint="At least 10 characters with letters and numbers"><Input value={newPw} onChange={(e) => setNewPw(e.target.value)} /></Field>
      </Modal>
    </Card>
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
        <p className="mt-3 text-sm text-muted">The school&apos;s data is stored in a managed PostgreSQL database. The database host keeps automatic backups and can restore the data to an earlier point in time. Restores are done by your software provider on request.</p>
      </Card>
      <Card className="p-5">
        <h3 className="font-display font-semibold">Security</h3>
        <ul className="mt-3 space-y-2 text-sm">
          {["Passwords are stored only as secure hashes, never in plain text", "After 5 wrong passwords, sign-in is paused for up to 15 minutes", "People are signed out after 30 minutes without activity", "Every sign-in and every change is recorded in the Audit Log", "Aadhaar numbers are never stored, only their last 4 digits"].map((l) => (
            <li key={l} className="flex items-start gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-success" /> {l}</li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
