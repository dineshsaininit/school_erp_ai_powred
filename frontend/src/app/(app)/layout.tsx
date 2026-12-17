"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { ShieldX } from "lucide-react";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { canAccess } from "@/lib/nav";
import { AppShell } from "@/components/layout/AppShell";
import { LogoMark } from "@/components/layout/Logo";
import { Button, EmptyState } from "@/components/ui";
import { FirstPasswordScreen } from "@/components/account/Security";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, ready } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => { if (ready && !user) router.replace(`/login?next=${encodeURIComponent(pathname)}`); }, [ready, user, router, pathname]);

  if (!ready || !user) {
    return (
      <div className="grid h-dvh place-items-center">
        <div className="flex flex-col items-center gap-4">
          <LogoMark className="h-12 w-12 animate-pulse" />
          <p className="text-sm text-muted">Loading School OS…</p>
        </div>
      </div>
    );
  }
  // A temporary password from the office: set your own before anything else (the server enforces this too).
  if (user.mustChangePassword) return <FirstPasswordScreen />;
  return (
    <AppShell>
      {canAccess(user.role, pathname) ? children : (
        <div className="card mx-auto mt-10 max-w-lg">
          <EmptyState icon={<ShieldX className="h-6 w-6" />} title="You don’t have access to this page"
            description="Access is role-based and fail-closed. Ask the school administrator if you need this permission."
            action={<Link href="/dashboard"><Button>Back to dashboard</Button></Link>} />
        </div>
      )}
    </AppShell>
  );
}
