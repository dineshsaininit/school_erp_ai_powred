"use client";
import { useState } from "react";
import { Download, KeyRound, LogOut, ShieldCheck, Smartphone } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { TwoStepSetup } from "@/lib/types";
import { Badge, Button, Card, CardHeader, Field, Input } from "@/components/ui";
import { Logo } from "@/components/layout/Logo";
import { useAction } from "@/components/ui/toast";

const DEMO = ["aasiom@2026"];

/** Change-password form. `first` = the office set a temporary password and this is the first sign-in. */
export function ChangePasswordForm({ first, onDone }: { first?: boolean; onDone?: () => void }) {
  const { run, busy } = useAction();
  const [pw, setPw] = useState({ current: "", next: "", again: "" });
  const problem = !pw.next ? "" : pw.next.length < 10 ? "At least 10 characters" : !/[A-Za-z]/.test(pw.next) || !/\d/.test(pw.next) ? "Use letters and numbers"
    : DEMO.includes(pw.next.toLowerCase()) ? "Choose a different password" : pw.next === pw.current ? "Must differ from the current password" : pw.again && pw.again !== pw.next ? "The two new passwords are different" : "";
  return (
    <form className="grid gap-4 p-5 sm:grid-cols-3" onSubmit={async (e) => {
      e.preventDefault();
      if (await run(() => api.admin.changePassword(pw.current, pw.next), { title: "Password changed" })) { setPw({ current: "", next: "", again: "" }); onDone?.(); }
    }}>
      <Field label={first ? "Password from the school" : "Current password"}><Input type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
      <Field label="New password" hint={problem || "10+ characters, letters and numbers"}><Input type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
      <Field label="New password again"><Input type="password" autoComplete="new-password" value={pw.again} onChange={(e) => setPw({ ...pw, again: e.target.value })} /></Field>
      <div className="sm:col-span-3"><Button type="submit" loading={busy} disabled={!pw.current || !pw.next || !!problem || pw.again !== pw.next}>{first ? "Save my password" : "Change password"}</Button></div>
    </form>
  );
}

/** Full-screen step after signing in with a password the office gave out: nothing else opens until it is changed. */
export function FirstPasswordScreen() {
  const { user, refresh, signOut } = useAuth();
  return (
    <div className="flex min-h-dvh items-center justify-center bg-bg p-4">
      <div className="w-full min-w-0 max-w-2xl">
        <div className="mb-6 flex items-center justify-between"><Logo /><Button variant="ghost" onClick={() => signOut()}><LogOut className="h-4 w-4" /> Sign out</Button></div>
        <Card>
          <CardHeader title="Set your own password" icon={<KeyRound className="h-4 w-4" />}
            subtitle={`Welcome${user ? `, ${user.name.split(" ")[0]}` : ""}! The school gave you a temporary password. Choose a new one that only you know; you will use it from now on.`} />
          <ChangePasswordForm first onDone={() => { void refresh(); }} />
        </Card>
      </div>
    </div>
  );
}

/** Two-step sign-in with an authenticator app (Google Authenticator, Microsoft Authenticator, …). */
export function TwoStepCard() {
  const { user, refresh } = useAuth();
  const { run, busy } = useAction();
  const [setup, setSetup] = useState<TwoStepSetup | null>(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [off, setOff] = useState({ open: false, password: "", code: "" });
  const on = !!user?.twoStep;
  const key = setup?.secret.replace(/(.{4})/g, "$1 ").trim();
  const download = () => {
    const blob = new Blob([`Recovery codes for ${setup?.account ?? user?.name}\nEach code works once, if you cannot use your authenticator app.\n\n${codes!.join("\n")}\n`], { type: "text/plain" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "recovery-codes.txt"; a.click(); URL.revokeObjectURL(a.href);
  };
  return (
    <Card>
      <CardHeader title="Two-step sign-in" icon={<ShieldCheck className="h-4 w-4" />} action={on ? <Badge tone="success" dot>On</Badge> : <Badge>Off</Badge>}
        subtitle="After your password, also enter a 6-digit code from an app on your phone. Strongly recommended for office and admin accounts." />
      <div className="space-y-4 p-5 text-sm">
        {codes ? (
          <>
            <p className="rounded-xl bg-success-soft px-3 py-2 text-success">Two-step sign-in is on. Save these recovery codes now: each one works once if you lose your phone. They will not be shown again.</p>
            <div className="grid grid-cols-2 gap-2 font-mono sm:grid-cols-5">{codes.map((c) => <span key={c} className="rounded-lg bg-surface-2 px-2 py-1.5 text-center">{c}</span>)}</div>
            <div className="flex gap-2"><Button variant="outline" onClick={download}><Download className="h-4 w-4" /> Download codes</Button><Button onClick={() => { setCodes(null); setSetup(null); void refresh(); }}>I have saved them</Button></div>
          </>
        ) : setup ? (
          <>
            <ol className="list-decimal space-y-2 pl-5">
              <li>Open <b>Google Authenticator</b> or <b>Microsoft Authenticator</b> on your phone and choose <b>Add / Enter a setup key</b>.</li>
              <li>Account name: <b>{setup.account}</b>. Key: <span className="select-all rounded bg-surface-2 px-2 py-1 font-mono">{key}</span> (time-based).</li>
              <li>On a phone you can also <a className="font-semibold text-primary underline" href={setup.otpauthUrl}>open the app directly</a>.</li>
              <li>Type the 6-digit code the app shows:</li>
            </ol>
            <div className="flex max-w-sm gap-2">
              <Input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="123456" className="text-center font-mono tracking-[0.3em]" />
              <Button loading={busy} disabled={code.length !== 6} onClick={async () => { let r: { recoveryCodes: string[] } | undefined; if (await run(async () => { r = await api.admin.twoStepEnable(code); })) { setCodes(r!.recoveryCodes); setCode(""); } }}>Turn on</Button>
            </div>
            <Button variant="ghost" onClick={() => { setSetup(null); setCode(""); }}>Cancel</Button>
          </>
        ) : on ? (
          off.open ? (
            <div className="grid max-w-lg gap-3 sm:grid-cols-2">
              <Field label="Your password"><Input type="password" value={off.password} onChange={(e) => setOff({ ...off, password: e.target.value })} /></Field>
              <Field label="Code from the app (or a recovery code)"><Input value={off.code} onChange={(e) => setOff({ ...off, code: e.target.value.slice(0, 12) })} /></Field>
              <div className="flex gap-2 sm:col-span-2">
                <Button variant="danger" loading={busy} disabled={!off.password || off.code.length < 6} onClick={async () => { if (await run(() => api.admin.twoStepDisable(off.password, off.code), { title: "Two-step sign-in turned off" })) { setOff({ open: false, password: "", code: "" }); void refresh(); } }}>Turn off</Button>
                <Button variant="ghost" onClick={() => setOff({ open: false, password: "", code: "" })}>Cancel</Button>
              </div>
            </div>
          ) : <Button variant="outline" onClick={() => setOff({ ...off, open: true })}>Turn off two-step sign-in</Button>
        ) : (
          <Button loading={busy} onClick={async () => { let r: TwoStepSetup | undefined; if (await run(async () => { r = await api.admin.twoStepSetup(); })) setSetup(r!); }}><Smartphone className="h-4 w-4" /> Set up two-step sign-in</Button>
        )}
      </div>
    </Card>
  );
}
