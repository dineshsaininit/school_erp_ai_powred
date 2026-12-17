"use client";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { Role, SessionUser } from "./types";
import { api, USE_MOCK } from "./api";

/**
 * Session handling. In mock mode the session is kept in localStorage.
 * With the real backend the session is an httpOnly cookie set by
 * POST /api/v1/auth/session — the user object here is just UI state.
 */
interface AuthState {
  user: SessionUser | null;
  ready: boolean;
  signIn: (email: string, password: string, role?: Role) => Promise<SessionUser>;
  signOut: () => void;
  switchRole: (role: Role) => Promise<void>;
}
const Ctx = createContext<AuthState | null>(null);
const KEY = "aasiom.session";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try { const raw = localStorage.getItem(KEY); if (raw) setUser(JSON.parse(raw)); } catch { /* ignore */ }
    if (USE_MOCK) { setReady(true); return; }
    // With the real backend the cookie is the source of truth: confirm the stored user is still signed in.
    api.auth.me().then((u) => persist(u)).catch(() => persist(null)).finally(() => setReady(true));
  }, []);

  const persist = (u: SessionUser | null) => {
    setUser(u);
    try { u ? localStorage.setItem(KEY, JSON.stringify(u)) : localStorage.removeItem(KEY); } catch { /* ignore */ }
  };
  const signIn = useCallback(async (email: string, password: string, role?: Role) => {
    const u = await api.auth.signIn(email, password, role);
    persist(u);
    return u;
  }, []);
  const signOut = useCallback(() => {
    api.auth.signOut().catch(() => { /* already signed out */ });
    persist(null);
  }, []);
  const switchRole = useCallback(async (role: Role) => { const u = await api.auth.signIn("demo@aasiom.in", "", role); persist(u); }, []);

  return <Ctx.Provider value={{ user, ready, signIn, signOut, switchRole }}>{children}</Ctx.Provider>;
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
