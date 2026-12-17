"use client";
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { CheckCircle2, Info, TriangleAlert, X, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";

type ToastKind = "success" | "error" | "info" | "warning";
interface ToastItem { id: number; kind: ToastKind; title: string; description?: string }
const Ctx = createContext<(t: Omit<ToastItem, "id">) => void>(() => {});
export const useToast = () => useContext(Ctx);

const icon = { success: CheckCircle2, error: XCircle, info: Info, warning: TriangleAlert };
const color = { success: "text-success", error: "text-danger", info: "text-info", warning: "text-warning" };

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((t: Omit<ToastItem, "id">) => {
    const id = Date.now() + Math.random();
    setItems((s) => [...s, { ...t, id }]);
    setTimeout(() => setItems((s) => s.filter((x) => x.id !== id)), 4200);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[80] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
        {items.map((t) => {
          const I = icon[t.kind];
          return (
            <div key={t.id} className="pointer-events-auto flex animate-slide-up items-start gap-3 rounded-2xl border bg-surface p-4 shadow-lift">
              <I className={cn("mt-0.5 h-5 w-5 shrink-0", color[t.kind])} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">{t.title}</p>
                {t.description && <p className="mt-0.5 text-xs text-muted">{t.description}</p>}
              </div>
              <button onClick={() => setItems((s) => s.filter((x) => x.id !== t.id))} className="text-subtle hover:text-fg" aria-label="Dismiss"><X className="h-4 w-4" /></button>
            </div>
          );
        })}
      </div>
    </Ctx.Provider>
  );
}

/**
 * Runs a save and reports the real outcome: the success toast appears only after the server accepted the change,
 * and a failure shows the server's reason. Returns true when it saved.
 */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (fn: () => Promise<unknown>, ok?: { title: string; description?: string }) => {
    setBusy(true);
    try {
      await fn();
      if (ok) toast({ kind: "success", ...ok });
      return true;
    } catch (e) {
      toast({ kind: "error", title: "Not saved", description: (e as Error).message || "Please try again." });
      return false;
    } finally {
      setBusy(false);
    }
  }, [toast]);
  return { run, busy };
}
