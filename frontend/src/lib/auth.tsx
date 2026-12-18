"use client";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { Role, SessionUser } from "./types";
import { api, USE_MOCK } from "./api";
import { forgetAll } from "./api/remember";

/**
 * Session handling. In mock mode the session is kept in localStorage.
 * With the real backend the session is an httpOnly cookie set by
 * POST /api/v1/auth/session — the user object here is just UI state.
 */
interface AuthState {
  user: SessionUser | null;
  ready: boolean;
  signIn: (email: string, password: string, role?: Role, otp?: string) => Promise<SessionUser>;
  /** Re-reads the signed-in user (e.g. after changing a temporary password). */
  refresh: () => Promise<void>;
  signOut: () => void;
  switchRole: (role: Role) => Promise<void>;
}
const Ctx = createContext<AuthState | null>(null);
const KEY = "aasiom.session";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let known = false;
    try { const raw = localStorage.getItem(KEY); if (raw) { setUser(JSON.parse(raw)); known = true; } } catch { /* ignore */ }
    if (USE_MOCK) { setReady(true); return; }
    // Someone who was signed in here sees the page straight away. The cookie stays the source of truth: the server checks it on
    // every request, and this confirms the stored user and sends them to the sign-in page if the session has ended.
    if (known) setReady(true);
    api.auth.me().then((u) => persist(u)).catch(() => { if (!known) persist(null); }).finally(() => setReady(true));
  }, []);

  const persist = (u: SessionUser | null) => {
    // Keep the same object when nothing changed, so the page is not drawn again.
    setUser((old) => (JSON.stringify(old) === JSON.stringify(u) ? old : u));
    try { u ? localStorage.setItem(KEY, JSON.stringify(u)) : localStorage.removeItem(KEY); } catch { /* ignore */ }
  };
  const signIn = useCallback(async (email: string, password: string, role?: Role, otp?: string) => {
    const u = await api.auth.signIn(email, password, role, otp);
    persist(u);
    return u;
  }, []);
  const refresh = useCallback(async () => {
    if (USE_MOCK) { setUser((u) => (u ? { ...u, mustChangePassword: false } : u)); return; }
    const u = await api.auth.me();
    persist(u);
  }, []);
  const signOut = useCallback(() => {
    forgetAll();
    api.auth.signOut().catch(() => { /* already signed out */ });
    persist(null);
  }, []);
  const switchRole = useCallback(async (role: Role) => { const u = await api.auth.signIn("demo@aasiom.in", "", role); persist(u); }, []);

  return <Ctx.Provider value={{ user, ready, signIn, signOut, switchRole, refresh }}>{children}</Ctx.Provider>;
}
export const useAuth = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth must be used inside AuthProvider");
  return c;
};

export const ROLE_LABEL: Record<Role, string> = {
  SCHOOL_ADMIN: "School Admin", PRINCIPAL: "Principal", TEACHER: "Teacher", ACCOUNTANT: "Accountant",
  STAFF: "Office Staff", PARENT: "Parent", STUDENT: "Student",
};
