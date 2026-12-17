"use client";
import { useState } from "react";
import { KeyRound, LogOut } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth, ROLE_LABEL } from "@/lib/auth";
import { Avatar, Badge, Button, Card, CardHeader, Field, Input, PageHeader } from "@/components/ui";
import { ThemeSegment } from "@/components/layout/ThemeToggle";
import { useAction } from "@/components/ui/toast";

export default function ProfilePage() {
  const { user, signOut } = useAuth();
  const { run, busy } = useAction();
  const [pw, setPw] = useState({ current: "", next: "", again: "" });
  if (!user) return null;
  const problem = !pw.next ? "" : pw.next.length < 10 ? "At least 10 characters" : !/[A-Za-z]/.test(pw.next) || !/\d/.test(pw.next) ? "Use letters and numbers" : pw.again && pw.again !== pw.next ? "The two new passwords are different" : "";
  return (
    <>
      <PageHeader title="My profile" subtitle="Your account, password and display preferences" />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-6 text-center">
          <Avatar name={user.name} size={96} className="mx-auto" />
          <p className="mt-4 font-display text-xl font-bold">{user.name}</p>
          <p className="text-sm text-muted">{user.email}</p>
          <div className="mt-3 flex justify-center gap-2"><Badge tone="primary">{ROLE_LABEL[user.role]}</Badge>{user.title && <Badge>{user.title}</Badge>}</div>
          <p className="mt-4 text-xs text-subtle">To change your name or email, ask the school office.</p>
        </Card>
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader title="Change password" icon={<KeyRound className="h-4 w-4" />} subtitle="Your other devices are signed out; this one stays signed in." />
            <form className="grid gap-4 p-5 sm:grid-cols-3" onSubmit={async (e) => {
              e.preventDefault();
              if (await run(() => api.admin.changePassword(pw.current, pw.next), { title: "Password changed" })) setPw({ current: "", next: "", again: "" });
            }}>
              <Field label="Current password"><Input type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
              <Field label="New password" hint={problem || "10+ characters, letters and numbers"}><Input type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
              <Field label="New password again"><Input type="password" autoComplete="new-password" value={pw.again} onChange={(e) => setPw({ ...pw, again: e.target.value })} /></Field>
              <div className="sm:col-span-3"><Button type="submit" loading={busy} disabled={!pw.current || !pw.next || !!problem || pw.again !== pw.next}>Change password</Button></div>
            </form>
          </Card>
          <Card>
            <CardHeader title="Appearance" subtitle="Choose light, dark, or follow your device" />
            <div className="max-w-sm p-5"><ThemeSegment /></div>
          </Card>
          <Card className="flex items-center justify-between p-5">
            <div><p className="font-semibold">Sign out</p><p className="text-sm text-muted">Ends your session on this device.</p></div>
            <Button variant="outline" onClick={() => signOut()}><LogOut className="h-4 w-4" /> Sign out</Button>
          </Card>
        </div>
      </div>
    </>
  );
}
