"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Bell, CalendarClock, Check, ChevronDown, ChevronsLeft, ChevronsRight, CircleUserRound, FileCheck2,
  LogOut, Menu, Repeat2, Search, ShieldAlert, Sparkles, X,
} from "lucide-react";
import { navFor } from "@/lib/nav";
import { ROLE_LABEL, useAuth } from "@/lib/auth";
import { api, USE_MOCK } from "@/lib/api";
import { useApi, useAcademicYear } from "@/lib/hooks";
import type { Role } from "@/lib/types";
import { cn, fmtDate, todayIso } from "@/lib/utils";
import { Avatar } from "@/components/ui";
import { Logo } from "./Logo";
import { ThemeToggle } from "./ThemeToggle";
import { CommandPalette } from "./CommandPalette";

/** Live counts for the sidebar badges: pending approvals and new admission enquiries (only for roles that see those pages). */
function useBadges(role?: Role) {
  const mgmt = role === "SCHOOL_ADMIN" || role === "PRINCIPAL";
  const ap = useApi(() => (mgmt ? api.approvals.list() : Promise.resolve([])), [mgmt]);
  const ad = useApi(() => (mgmt || role === "STAFF" ? api.admissions.list() : Promise.resolve([])), [mgmt, role]);
  return {
    approvals: ap.data?.filter((a) => a.status === "PENDING").length ?? 0,
    admissions: ad.data?.filter((a) => a.stage === "INQUIRY" || (a.source === "WEBSITE" && a.stage === "APPLICATION")).length ?? 0,
  };
}

/** Current academic year, how far into it we are, and the next calendar date (holiday, exam, event). */
function TermCard() {
  const st = useApi(() => api.academics.structure());
  const ev = useApi(() => api.calendar.events());
  const today = todayIso();
  const y = st.data?.years.find((x) => x.isCurrent);
  if (!y) return null;
  const day = 864e5, t = Date.parse(today), a = Date.parse(y.startDate), b = Date.parse(y.endDate);
  const weeks = Math.max(1, Math.ceil((b - a + day) / (7 * day)));
  const week = Math.min(weeks, Math.max(0, Math.floor((t - a) / (7 * day)) + 1));
  const pct = Math.min(100, Math.max(0, Math.round((100 * (t - a)) / (b - a || 1))));
  const next = ev.data?.filter((e) => (e.endDate ?? e.date) >= today).sort((p, q) => (p.date < q.date ? -1 : 1))[0];
  return (
    <div className="mx-3 mb-3 overflow-hidden rounded-2xl bg-gradient-to-br from-brand to-brand-2 p-4 text-white">
      <div className="flex items-center gap-2 text-xs font-semibold"><Sparkles className="h-4 w-4 text-amber-300" /> AY {y.label}</div>
      <p className="mt-2 text-[11px] leading-relaxed text-white/70">
        {t < a ? `Starts ${fmtDate(y.startDate, { day: "numeric", month: "short" })}` : t > b ? "Year has ended" : `Week ${week} of ${weeks}`}
        {next && <> · {next.date <= today ? "Now" : "Next"}: {next.title}{next.date > today && `, ${fmtDate(next.date, { day: "numeric", month: "short" })}`}</>}
      </p>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full bg-gradient-to-r from-[rgb(var(--gold))] to-[#fbe6b8]" style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

function Sidebar({ collapsed, onToggle, mobile, onNavigate }: { collapsed: boolean; onToggle?: () => void; mobile?: boolean; onNavigate?: () => void }) {
  const { user } = useAuth();
  const pathname = usePathname();
  const groups = useMemo(() => navFor(user!.role), [user]);
  const BADGES = useBadges(user?.role);
  return (
    <aside className={cn("side flex h-full flex-col border-r bg-surface", mobile ? "w-72" : collapsed ? "w-[76px]" : "w-[264px]", "transition-[width] duration-300")}>
      <div className={cn("flex h-16 shrink-0 items-center border-b px-4", collapsed && !mobile ? "justify-center" : "justify-between")}>
        <Link href="/dashboard" onClick={onNavigate}><Logo collapsed={collapsed && !mobile} /></Link>
        {mobile && <button onClick={onNavigate} className="rounded-lg p-2 text-muted hover:bg-surface-2" aria-label="Close menu"><X className="h-5 w-5" /></button>}
      </div>

      <nav className="no-scrollbar flex-1 overflow-y-auto px-3 py-4">
        {groups.map((g) => (
          <div key={g.label} className="side-group mb-5">
            {!(collapsed && !mobile) ? (
              <p className="mb-2 px-3 text-xs font-semibold text-subtle">{g.label}</p>
            ) : <div className="mx-auto mb-2 h-px w-8 bg-border" />}
            <ul className="space-y-0.5">
              {g.items.map((it) => {
                const active = pathname === it.href || pathname.startsWith(it.href + "/");
                const badge = it.badgeKey ? BADGES[it.badgeKey] || undefined : undefined;
                return (
                  <li key={it.href}>
                    <Link
                      href={it.href}
                      onClick={onNavigate}
                      title={collapsed && !mobile ? it.label : undefined}
                      className={cn(
                        "group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13.5px] font-medium transition",
                        active ? "bg-primary-soft text-primary" : "text-muted hover:bg-surface-2 hover:text-fg",
                        collapsed && !mobile && "justify-center px-0",
                      )}
                    >
                      {active && <span className="absolute -left-3 top-1/2 h-6 w-1 -translate-y-1/2 rounded-r-full bg-primary" />}
                      <it.icon className={cn("h-[18px] w-[18px] shrink-0", active ? "text-primary" : "text-[rgb(var(--tint))]")} />
                      {!(collapsed && !mobile) && <span className="flex-1 truncate">{it.label}</span>}
                      {badge && !(collapsed && !mobile) && <span className="rounded-full bg-primary px-1.5 py-px text-[10px] font-bold text-primary-fg">{badge}</span>}
                      {badge && collapsed && !mobile && <span className="absolute right-3 top-2 h-2 w-2 rounded-full bg-primary" />}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {!(collapsed && !mobile) && <TermCard />}
      {onToggle && (
        <button onClick={onToggle} className="flex h-12 shrink-0 items-center justify-center gap-2 border-t text-xs font-semibold text-muted hover:text-fg" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
          {collapsed ? <ChevronsRight className="h-4 w-4" /> : <><ChevronsLeft className="h-4 w-4" /> Collapse</>}
        </button>
      )}
    </aside>
  );
}

/** Bell: things that need the user's attention, from live data — approvals and enquiries for the office, latest notices for everyone. */
function Notifications() {
  const { user } = useAuth();
  const role = user?.role;
  const badges = useBadges(role);
  const notices = useApi(() => api.notices.list());
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const key = `notices-seen:${user?.id ?? ""}`;
  useEffect(() => { try { setSeen(localStorage.getItem(key) ?? ""); } catch { /* storage unavailable */ } }, [key]);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);
  const latest = [...(notices.data ?? [])].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)).slice(0, 6);
  const newest = latest[0] ? `${latest[0].date}|${latest[0].id}` : "";
  const isNew = (n: { date: string; id: string }) => !seen || `${n.date}|${n.id}` > seen;
  const items = [
    ...(badges.approvals ? [{ href: "/approvals", icon: ShieldAlert, tone: "text-danger bg-danger-soft", title: `${badges.approvals} approval${badges.approvals > 1 ? "s" : ""} waiting`, body: "Leave, concessions and other requests", unread: true }] : []),
    ...(badges.admissions ? [{ href: "/admissions", icon: FileCheck2, tone: "text-primary bg-primary-soft", title: `${badges.admissions} new admission enquir${badges.admissions > 1 ? "ies" : "y"}`, body: "Call the parents back", unread: true }] : []),
    ...latest.map((n) => ({ href: "/communication", icon: CalendarClock, tone: "text-warning bg-warning-soft", title: n.title, body: `${fmtDate(n.date)} · ${n.author}`, unread: isNew(n) })),
  ];
  const dot = items.some((n) => n.unread);
  const markRead = () => { setSeen(newest); try { localStorage.setItem(key, newest); } catch { /* storage unavailable */ } };
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className="relative grid h-9 w-9 place-items-center rounded-xl text-muted transition hover:bg-surface-2 hover:text-fg" aria-label="Notifications">
        <Bell className="h-[18px] w-[18px]" />
        {dot && <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-danger ring-2 ring-surface" />}
      </button>
      {open && (
        <div className="absolute right-0 top-11 z-50 w-[min(380px,calc(100vw-2rem))] animate-scale-in overflow-hidden rounded-2xl border bg-surface shadow-lift">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <p className="font-semibold">Notifications</p>
            {latest.some(isNew) && <button onClick={markRead} className="flex items-center gap-1 text-xs font-semibold text-primary"><Check className="h-3.5 w-3.5" /> Mark notices read</button>}
          </div>
          <ul className="max-h-96 overflow-y-auto">
            {!items.length && <li className="px-4 py-8 text-center text-sm text-muted">{notices.data ? "Nothing new." : "Loading…"}</li>}
            {items.map((n, i) => (
              <li key={i} className="border-b last:border-0">
                <Link href={n.href} onClick={() => setOpen(false)} className="flex gap-3 px-4 py-3 hover:bg-surface-2">
                  <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl", n.tone)}><n.icon className="h-4 w-4" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{n.title}</p>
                    <p className="text-xs text-muted">{n.body}</p>
                  </div>
                  {n.unread && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" />}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function UserMenu() {
  const { user, signOut, switchRole } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);
  if (!user) return null;
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-2.5 rounded-xl py-1 pl-1 pr-2 transition hover:bg-surface-2">
        <Avatar name={user.name} size={34} />
        <div className="hidden text-left leading-tight md:block">
          <p className="max-w-[140px] truncate text-[13px] font-semibold">{user.name}</p>
          <p className="text-[11px] text-subtle">{user.title}</p>
        </div>
        <ChevronDown className="hidden h-4 w-4 text-subtle md:block" />
      </button>
      {open && (
        <div className="absolute right-0 top-12 z-50 w-64 animate-scale-in overflow-hidden rounded-2xl border bg-surface p-1.5 shadow-lift">
          <div className="px-3 py-2.5">
            <p className="truncate text-sm font-semibold">{user.name}</p>
            <p className="truncate text-xs text-muted">{user.email}</p>
          </div>
          <div className="my-1 h-px bg-border" />
          <Link href="/profile" onClick={() => setOpen(false)} className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm hover:bg-surface-2"><CircleUserRound className="h-4 w-4 text-subtle" /> My profile</Link>
          {USE_MOCK && (
            <>
              <div className="my-1 h-px bg-border" />
              <p className="flex items-center gap-1.5 px-3 pb-1 pt-2 text-[10px] font-bold uppercase tracking-wider text-subtle"><Repeat2 className="h-3 w-3" /> Preview as role</p>
              <div className="grid grid-cols-2 gap-1 p-1">
                {(Object.keys(ROLE_LABEL) as Role[]).filter((r) => r !== "STAFF").map((r) => (
                  <button key={r} onClick={async () => { await switchRole(r); setOpen(false); router.push("/dashboard"); }}
                    className={cn("rounded-lg px-2 py-1.5 text-left text-xs font-medium", r === user.role ? "bg-primary-soft text-primary" : "hover:bg-surface-2")}>
                    {ROLE_LABEL[r]}
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="my-1 h-px bg-border" />
          <button onClick={() => { signOut(); router.replace("/login"); }} className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-danger hover:bg-danger-soft"><LogOut className="h-4 w-4" /> Sign out</button>
        </div>
      )}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const ay = useAcademicYear();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const { user } = useAuth();

  useEffect(() => {
    try { setCollapsed(localStorage.getItem("aasiom.sidebar") === "1"); } catch { /* ignore */ }
    const h = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPaletteOpen((o) => !o); } };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
  const toggle = () => setCollapsed((c) => { try { localStorage.setItem("aasiom.sidebar", c ? "0" : "1"); } catch { /* ignore */ } return !c; });

  return (
    <div className="flex h-dvh overflow-hidden">
      <div className="hidden lg:block"><Sidebar collapsed={collapsed} onToggle={toggle} /></div>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 animate-fade-in bg-slate-950/50" onClick={() => setMobileOpen(false)} />
          <div className="relative h-full w-72 animate-slide-up"><Sidebar collapsed={false} mobile onNavigate={() => setMobileOpen(false)} /></div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-3 border-b bg-surface/80 px-4 backdrop-blur-xl sm:px-6">
          <button onClick={() => setMobileOpen(true)} className="rounded-lg p-2 text-muted hover:bg-surface-2 lg:hidden" aria-label="Open menu"><Menu className="h-5 w-5" /></button>
          <button onClick={() => setPaletteOpen(true)} className="flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-xl border bg-surface-2 px-3 text-left text-sm text-subtle transition hover:border-primary/40 sm:max-w-md">
            <Search className="h-4 w-4 shrink-0" />
            <span className="truncate">Search students, staff, pages…</span>
            <kbd className="ml-auto hidden rounded-md border bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-muted sm:inline">Ctrl K</kbd>
          </button>
          <div className="ml-auto flex items-center gap-1 sm:gap-2">
            <span className="hidden items-center gap-1.5 rounded-xl border bg-surface-2 px-3 py-1.5 text-xs font-semibold text-muted xl:flex">
              <span className="h-1.5 w-1.5 rounded-full bg-success" /> {ay ? `AY ${ay}` : "…"}
            </span>
            {USE_MOCK && <span className="hidden rounded-xl bg-warning-soft px-2.5 py-1.5 text-[11px] font-bold text-warning md:inline" title="Running on demo data — no backend connected">DEMO DATA</span>}
            <ThemeToggle />
            <Notifications />
            <div className="mx-1 hidden h-6 w-px bg-border sm:block" />
            <UserMenu />
          </div>
        </header>
        <main className="flex-1 overflow-y-auto [background:var(--wash)]">
          <div key={user?.role} className="mx-auto w-full max-w-[1480px] animate-slide-up px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</div>
        </main>
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
