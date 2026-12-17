"use client";
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight, BookOpenCheck, Briefcase, Calculator, CheckCircle2, Eye, EyeOff, GraduationCap, HeartHandshake,
  Loader2, Lock, Mail, ShieldCheck, Sparkles, TrendingUp, UserCog, Users,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { ApiError, USE_MOCK } from "@/lib/api";
import type { Role } from "@/lib/types";
import { cn } from "@/lib/utils";
import { SCHOOL } from "@/lib/school";
import { Button } from "@/components/ui";
import { Logo, LogoMark } from "@/components/layout/Logo";
import { ThemeToggle } from "@/components/layout/ThemeToggle";

const ROLES: { role: Role; label: string; icon: React.ComponentType<{ className?: string }>; email: string }[] = [
  { role: "SCHOOL_ADMIN", label: "Admin", icon: UserCog, email: "admin@aasiom.in" },
  { role: "PRINCIPAL", label: "Principal", icon: Briefcase, email: "principal@aasiom.in" },
  { role: "TEACHER", label: "Teacher", icon: BookOpenCheck, email: "rakesh.joshi@aasiom.in" },
  { role: "ACCOUNTANT", label: "Accounts", icon: Calculator, email: "accounts@aasiom.in" },
  { role: "PARENT", label: "Parent", icon: HeartHandshake, email: "parent@mail.com" },
  { role: "STUDENT", label: "Student", icon: GraduationCap, email: "student@aasiom.in" },
];

function LoginForm() {
  const { signIn } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const [role, setRole] = useState<Role>("SCHOOL_ADMIN");
  // Real school: the server knows each account's role, so people only type their email and password.
  // The role chips exist only in demo mode, where they pick a demo account.
  const [email, setEmail] = useState(USE_MOCK ? ROLES[0].email : "");
  const [password, setPassword] = useState(USE_MOCK ? "demo1234" : "");
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  /** Second step: shown when the account has two-step sign-in. */
  const [needCode, setNeedCode] = useState(false);
  const [code, setCode] = useState("");

  // Hosted API may be asleep (free tier). Ping it as soon as the page opens so it is awake by the time the user signs in.
  const [server, setServer] = useState<"checking" | "waking" | "ready">(USE_MOCK ? "ready" : "checking");
  useEffect(() => {
    if (USE_MOCK) return;
    let alive = true;
    const slow = setTimeout(() => alive && setServer((s) => (s === "checking" ? "waking" : s)), 2500);
    const ping = async (tries: number): Promise<void> => {
      try {
        const r = await fetch("/api/v1/health", { cache: "no-store" });
        if (r.ok) { if (alive) setServer("ready"); return; }
      } catch { /* still waking */ }
      if (alive && tries > 0) { await new Promise((res) => setTimeout(res, 4000)); return ping(tries - 1); }
    };
    ping(30);
    return () => { alive = false; clearTimeout(slow); };
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    const id = email.trim();
    const digits = id.replace(/\D/g, "");
    if (!id.includes("@") && !(digits.length >= 10 && digits.length <= 12)) return setError("Enter your email address or 10-digit mobile number");
    if (!password) return setError("Enter your password");
    if (needCode && !code.trim()) return setError("Enter the code from your authenticator app");
    setLoading(true);
    // Retry while the server is waking up (network error or 5xx); wrong credentials (4xx) fail immediately.
    for (let attempt = 0; ; attempt++) {
      try {
        await signIn(id, password, USE_MOCK ? role : undefined, needCode ? code.trim() : undefined);
        const next = params.get("next") ?? "";
        // only same-site paths ("/fees"), never "//evil.example" or "https://…"
        router.replace(/^\/(?![\/\\])/.test(next) ? next : "/dashboard");
        return;
      } catch (err) {
        const status = (err as ApiError).status;
        const errCode = ((err as ApiError).body as { code?: string } | undefined)?.code;
        if (errCode === "OTP_REQUIRED") { setNeedCode(true); setError(""); setLoading(false); return; }
        if (errCode === "OTP_INVALID") setCode("");
        const transient = !(err instanceof ApiError) || status >= 500;
        if (transient && attempt < 8) {
          setServer("waking");
          await new Promise((res) => setTimeout(res, 5000));
          continue;
        }
        setError(transient ? "The server is not responding. Please try again in a minute." : (err as Error).message || "Sign-in failed");
        setLoading(false);
        return;
      }
    }
  };

  return (
    <form onSubmit={submit} className="w-full max-w-[420px]">
      <div className="mb-8 lg:hidden"><Logo /></div>
      <h1 className="font-display text-3xl font-bold tracking-tight">Welcome back</h1>
      <p className="mt-2 text-sm text-muted">Sign in to the {SCHOOL.name} portal.</p>
      {params.get("expired") && <p className="mt-4 rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning">Your session expired. Please sign in again.</p>}

      {USE_MOCK && <><p className="label mt-7">I am signing in as</p>
      <div className="grid grid-cols-3 gap-2">
        {ROLES.map((r) => (
          <button suppressHydrationWarning type="button" key={r.role} onClick={() => { setRole(r.role); setEmail(r.email); }}
            className={cn("group flex flex-col items-center gap-1.5 rounded-xl border px-2 py-3 text-xs font-semibold transition",
              role === r.role ? "border-primary bg-primary-soft text-primary shadow-glow" : "bg-surface text-muted hover:border-primary/40 hover:text-fg")}>
            <r.icon className="h-5 w-5" />
            {r.label}
          </button>
        ))}
      </div></>}

      <label className="mt-6 block">
        <span className="label">Email or mobile number</span>
        <div className="relative">
          <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" />
          <input suppressHydrationWarning className="input h-11 pl-10" type="text" inputMode="email" autoComplete="username" value={email} onChange={(e) => { setEmail(e.target.value); setNeedCode(false); setCode(""); }} placeholder="name@school.in or 98XXXXXXXX" />
        </div>
      </label>
      <label className="mt-4 block">
        <span className="label flex justify-between"><span>Password</span><a className="normal-case tracking-normal text-primary hover:underline" href="#" onClick={(e) => { e.preventDefault(); setError("Forgot your password? Ask the school office: they can set a new one for you in Settings → Users."); }}>Forgot password?</a></span>
        <div className="relative">
          <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" />
          <input suppressHydrationWarning className="input h-11 px-10" type={show ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
          <button suppressHydrationWarning type="button" onClick={() => setShow((s) => !s)} className="absolute right-3 top-1/2 -translate-y-1/2 text-subtle hover:text-fg" aria-label={show ? "Hide password" : "Show password"}>
            {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
      </label>
      {needCode && (
        <label className="mt-4 block">
          <span className="label">Code from your authenticator app</span>
          <input suppressHydrationWarning autoFocus className="input h-11 text-center font-mono text-lg tracking-[0.3em]" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.slice(0, 12))} placeholder="123456" />
          <span className="mt-1 block text-xs text-muted">Lost your phone? Type one of your recovery codes instead, or ask the school office to turn two-step sign-in off.</span>
        </label>
      )}
      {server === "waking" && !error && (
        <p className="mt-4 flex items-center gap-2 rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning">
          <Loader2 className="h-4 w-4 animate-spin" /> Waking up the server — this can take up to a minute…
        </p>
      )}
      {error && <p className="mt-4 rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}
      <Button type="submit" size="lg" loading={loading} className="mt-6 w-full">Sign in <ArrowRight className="h-4 w-4" /></Button>

      {USE_MOCK && (
        <p className="mt-5 rounded-xl border border-dashed px-3 py-2.5 text-center text-xs text-muted">
          <Sparkles className="mr-1 inline h-3.5 w-3.5 text-warning" /> Demo mode — pick any role above and sign in. No real data is used.
        </p>
      )}
      <p className="mt-6 text-center text-sm text-muted">New here? <Link href="/enquiry" className="font-semibold text-primary hover:underline">Send an admission enquiry</Link></p>
      <p className="mt-8 flex items-center justify-center gap-1.5 text-xs text-subtle"><ShieldCheck className="h-3.5 w-3.5" /> Secured with role-based access & audit logging</p>
    </form>
  );
}

export default function LoginPage() {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      {/* Brand panel */}
      <div className="relative hidden overflow-hidden bg-gradient-to-br from-[#0b1730] via-[#13294b] to-[#1d3f8f] p-12 text-white lg:flex lg:flex-col">
        <div className="grid-bg absolute inset-0 opacity-60" />
        <div className="absolute -right-32 -top-32 h-[420px] w-[420px] rounded-full bg-indigo-500/30 blur-3xl" />
        <div className="absolute -bottom-40 -left-20 h-[420px] w-[420px] rounded-full bg-emerald-400/20 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <LogoMark className="h-11 w-11" />
          <div>
            <p className="font-display text-lg font-extrabold">{SCHOOL.name}</p>
            <p className="text-xs uppercase tracking-[0.2em] text-white/60">{SCHOOL.society}</p>
          </div>
        </div>

        <div className="relative mt-auto max-w-xl">
          <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-medium text-white/80 backdrop-blur">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> Admissions open · 2027-28
          </span>
          <h2 className="mt-5 font-display text-[44px] font-extrabold leading-[1.08] tracking-tight">
            Explore. Dream. Achieve.<br />
            <span className="bg-gradient-to-r from-sky-300 via-emerald-300 to-amber-200 bg-clip-text text-transparent">Together, at {SCHOOL.short}.</span>
          </h2>
          <p className="mt-4 max-w-md text-[15px] leading-relaxed text-white/70">
            One school app for {SCHOOL.name} — attendance, homework, results, fees and notices for teachers, parents and students.
          </p>
          <ul className="mt-7 grid max-w-md grid-cols-2 gap-3 text-sm text-white/80">
            {["Student & staff records", "Live attendance & homework", "Online fee payments", "Report cards & analytics"].map((t) => (
              <li key={t} className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-emerald-300" /> {t}</li>
            ))}
          </ul>
        </div>

        {/* floating preview cards */}
        <div className="pointer-events-none absolute right-10 top-28 hidden w-56 animate-float rounded-2xl border border-white/10 bg-white/10 p-4 backdrop-blur-xl xl:block">
          <div className="flex items-center gap-2 text-xs text-white/70"><Users className="h-4 w-4" /> Attendance today</div>
          <p className="mt-2 font-display text-3xl font-bold">94.2%</p>
          <div className="mt-3 flex h-10 items-end gap-1">
            {[60, 72, 55, 80, 68, 90, 84, 95].map((h, i) => <span key={i} className="flex-1 rounded-t bg-gradient-to-t from-sky-400/40 to-sky-300" style={{ height: `${h}%` }} />)}
          </div>
        </div>
        <div className="pointer-events-none absolute right-48 top-[290px] hidden w-52 animate-float rounded-2xl border border-white/10 bg-white/10 p-4 backdrop-blur-xl [animation-delay:1.5s] xl:block">
          <div className="flex items-center gap-2 text-xs text-white/70"><TrendingUp className="h-4 w-4" /> Fees collected</div>
          <p className="mt-2 font-display text-2xl font-bold">₹1.42 Cr</p>
          <p className="mt-1 text-xs text-emerald-300">+12.4% vs last term</p>
        </div>

        <p className="relative mt-10 text-xs text-white/40">© 2026 Aasiom Education Society · Powered by Aasiom School OS</p>
      </div>

      {/* Form */}
      <div className="relative flex items-center justify-center bg-surface px-6 py-12 sm:px-10">
        <ThemeToggle className="absolute right-5 top-5" />
        <Suspense><LoginForm /></Suspense>
      </div>
    </div>
  );
}
