"use client";
import { KeyRound, LogOut } from "lucide-react";
import { useAuth, ROLE_LABEL } from "@/lib/auth";
import { Avatar, Badge, Button, Card, CardHeader, PageHeader } from "@/components/ui";
import { ChangePasswordForm, TwoStepCard } from "@/components/account/Security";
import { ThemeSegment } from "@/components/layout/ThemeToggle";

export default function ProfilePage() {
  const { user, signOut } = useAuth();
  if (!user) return null;
  return (
    <>
      <PageHeader title="My profile" subtitle="Your account, password and display preferences" />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-6 text-center">
          <Avatar name={user.name} size={96} className="mx-auto" />
          <p className="mt-4 font-display text-xl font-bold">{user.name}</p>
          <p className="text-sm text-muted">{[user.email, user.phone].filter(Boolean).join(" · ")}</p>
          <div className="mt-3 flex justify-center gap-2"><Badge tone="primary">{ROLE_LABEL[user.role]}</Badge>{user.title && <Badge>{user.title}</Badge>}</div>
          <p className="mt-4 text-xs text-subtle">To change your name, email or mobile number, ask the school office.</p>
        </Card>
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader title="Change password" icon={<KeyRound className="h-4 w-4" />} subtitle="Your other devices are signed out; this one stays signed in." />
            <ChangePasswordForm />
          </Card>
          <TwoStepCard />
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
