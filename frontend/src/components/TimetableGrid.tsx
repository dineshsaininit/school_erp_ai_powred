"use client";
import { Coffee } from "lucide-react";
import { cn, todayWeekday } from "@/lib/utils";

export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const SLOTS = [
  { label: "P1", time: "08:00 – 08:45" }, { label: "P2", time: "08:45 – 09:30" }, { label: "P3", time: "09:30 – 10:15" },
  { label: "BREAK", time: "10:15 – 10:30" },
  { label: "P4", time: "10:30 – 11:15" }, { label: "P5", time: "11:15 – 12:00" }, { label: "P6", time: "12:00 – 12:45" },
  { label: "LUNCH", time: "12:45 – 13:15" },
  { label: "P7", time: "13:15 – 14:00" },
];
const PERIOD_INDEX = [0, 1, 2, -1, 3, 4, 5, -1, 6];

const subjectHue: Record<string, number> = { ENG: 1, MAR: 2, HIN: 5, MAT: 7, SCI: 3, SST: 4, CSC: 1, EVS: 6, ART: 5, PED: 8 };

export interface GridSlot { day: number; period: number; subject: string; code: string; teacher: string }

export function TimetableGrid({ slots, highlightDay = todayWeekday(), onSlotClick }: { slots: GridSlot[]; highlightDay?: number; onSlotClick?: (s: GridSlot) => void }) {
  const at = (d: number, p: number) => slots.find((s) => s.day === d && s.period === p);
  return (
    <div className="overflow-x-auto">
      <div className="grid min-w-[860px] grid-cols-[110px_repeat(6,minmax(0,1fr))] gap-2">
        <div />
        {DAYS.map((d, i) => (
          <div key={d} className={cn("rounded-xl py-2 text-center text-xs font-bold uppercase tracking-wider", i === highlightDay ? "bg-primary text-primary-fg" : "bg-surface-2 text-muted")}>{d}{i === highlightDay && " · Today"}</div>
        ))}
        {SLOTS.map((sl, row) => {
          const p = PERIOD_INDEX[row];
          if (p === -1) return (
            <div key={sl.label} className="col-span-7 flex items-center gap-3 rounded-xl border border-dashed px-4 py-1.5 text-xs font-semibold text-subtle">
              <Coffee className="h-3.5 w-3.5" /> {sl.label === "BREAK" ? "Short break" : "Lunch break"} · {sl.time}
            </div>
          );
          return (
            <div key={sl.label} className="contents">
              <div className="flex flex-col justify-center rounded-xl bg-surface-2 px-3 py-2"><p className="text-sm font-bold">{sl.label}</p><p className="text-[10px] text-subtle">{sl.time}</p></div>
              {DAYS.map((_, d) => {
                const s = at(d, p);
                if (!s) return <div key={d} className="rounded-xl border border-dashed bg-surface-2/40" />;
                const c = `var(--series-${subjectHue[s.code] ?? 1})`;
                return (
                  <button key={d} onClick={() => onSlotClick?.(s)}
                    className={cn("group relative overflow-hidden rounded-xl border bg-surface px-3 py-2.5 text-left transition hover:-translate-y-0.5 hover:shadow-lift", d === highlightDay && "ring-1 ring-primary/30")}>
                    <span className="absolute inset-y-0 left-0 w-1" style={{ background: c }} />
                    <span className="absolute inset-0 opacity-[0.07]" style={{ background: c }} />
                    <p className="relative truncate text-[13px] font-semibold">{s.subject}</p>
                    <p className="relative truncate text-[11px] text-muted">{s.teacher}</p>
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
