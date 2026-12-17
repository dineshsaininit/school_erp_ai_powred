"use client";
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import type { CalendarEvent } from "@/lib/types";
import { cn, fmtDate, todayIso } from "@/lib/utils";
import { Badge, Button, Card, CardHeader, Field, Input, Modal, PageHeader, Select } from "@/components/ui";
import { useAction } from "@/components/ui/toast";

const KIND: Record<CalendarEvent["kind"], { label: string; dot: string; chip: string }> = {
  HOLIDAY: { label: "Holiday", dot: "bg-success", chip: "bg-success-soft text-success" },
  EXAM: { label: "Exam", dot: "bg-danger", chip: "bg-danger-soft text-danger" },
  EVENT: { label: "Event", dot: "bg-primary", chip: "bg-primary-soft text-primary" },
  MEETING: { label: "Meeting", dot: "bg-violet-500", chip: "bg-violet-500/10 text-violet-600 dark:text-violet-300" },
  DEADLINE: { label: "Deadline", dot: "bg-warning", chip: "bg-warning-soft text-warning" },
};
const TODAY = todayIso();
const iso = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

export default function CalendarPage() {
  const { run, busy } = useAction();
  const { user } = useAuth();
  const ev = useApi(() => api.calendar.events());
  const [ym, setYm] = useState({ y: Number(TODAY.slice(0, 4)), m: Number(TODAY.slice(5, 7)) - 1 });
  const [sel, setSel] = useState(TODAY);
  const [filter, setFilter] = useState<Set<CalendarEvent["kind"]>>(new Set(Object.keys(KIND) as CalendarEvent["kind"][]));
  const [open, setOpen] = useState(false);
  const [extra, setExtra] = useState<CalendarEvent[]>([]);
  const [draft, setDraft] = useState({ title: "", date: TODAY, kind: "EVENT" as CalendarEvent["kind"] });
  const all = useMemo(() => [...(ev.data ?? []), ...extra].filter((e) => filter.has(e.kind)), [ev.data, extra, filter]);
  const on = (d: string) => all.filter((e) => d >= e.date && d <= (e.endDate ?? e.date));

  const first = new Date(ym.y, ym.m, 1);
  const offset = (first.getDay() + 6) % 7;
  const dim = new Date(ym.y, ym.m + 1, 0).getDate();
  const cells = Array.from({ length: Math.ceil((offset + dim) / 7) * 7 }, (_, i) => { const d = i - offset + 1; return d >= 1 && d <= dim ? d : null; });
  const shift = (n: number) => setYm(({ y, m }) => { const t = new Date(y, m + n, 1); return { y: t.getFullYear(), m: t.getMonth() }; });
  const upcoming = all.filter((e) => (e.endDate ?? e.date) >= TODAY).sort((a, b) => (a.date < b.date ? -1 : 1));

  return (
    <>
      <PageHeader title="School Calendar" subtitle="Holidays, exams, events, meetings and deadlines"
        actions={user?.role === "SCHOOL_ADMIN" || user?.role === "PRINCIPAL" ? <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" /> Add event</Button> : undefined} />
      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <Card className="p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Button variant="outline" size="icon" onClick={() => shift(-1)} aria-label="Previous month"><ChevronLeft className="h-4 w-4" /></Button>
              <h2 className="min-w-[180px] text-center font-display text-xl font-bold">{first.toLocaleString("en-IN", { month: "long", year: "numeric" })}</h2>
              <Button variant="outline" size="icon" onClick={() => shift(1)} aria-label="Next month"><ChevronRight className="h-4 w-4" /></Button>
              <Button variant="ghost" size="sm" onClick={() => { setYm({ y: Number(TODAY.slice(0, 4)), m: Number(TODAY.slice(5, 7)) - 1 }); setSel(TODAY); }}>Today</Button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(KIND) as CalendarEvent["kind"][]).map((k) => (
                <button key={k} onClick={() => { const f = new Set(filter); f.has(k) ? f.delete(k) : f.add(k); setFilter(f); }} className={cn("flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition", filter.has(k) ? "text-fg" : "text-subtle opacity-50")}>
                  <span className={cn("h-2 w-2 rounded-full", KIND[k].dot)} />{KIND[k].label}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-7 gap-px overflow-hidden rounded-xl border bg-border">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="bg-surface-2 py-2 text-center text-xs font-bold uppercase tracking-wider text-muted">{d}</div>)}
            {cells.map((d, i) => {
              if (!d) return <div key={i} className="min-h-[96px] bg-surface-2/50" />;
              const ds = iso(ym.y, ym.m, d), es = on(ds);
              return (
                <button key={i} onClick={() => setSel(ds)} className={cn("flex min-h-[96px] flex-col items-stretch gap-1 bg-surface p-1.5 text-left transition hover:bg-surface-2", sel === ds && "ring-2 ring-inset ring-primary", i % 7 === 6 && "bg-surface-2/40")}>
                  <span className={cn("grid h-7 w-7 place-items-center rounded-full text-sm font-semibold", ds === TODAY ? "bg-primary text-primary-fg" : i % 7 === 6 ? "text-danger" : "")}>{d}</span>
                  {es.slice(0, 2).map((e) => <span key={e.id} className={cn("truncate rounded-md px-1.5 py-0.5 text-[10px] font-semibold", KIND[e.kind].chip)}>{e.title}</span>)}
                  {es.length > 2 && <span className="px-1.5 text-[10px] text-subtle">+{es.length - 2} more</span>}
                </button>
              );
            })}
          </div>
        </Card>
        <div className="space-y-4">
          <Card>
            <CardHeader title={fmtDate(sel, { weekday: "long", day: "numeric", month: "long" })} />
            <ul className="space-y-2 p-4">
              {on(sel).map((e) => <li key={e.id} className="flex items-center gap-3 rounded-xl border p-3"><span className={cn("h-8 w-1 rounded-full", KIND[e.kind].dot)} /><div><p className="text-sm font-semibold">{e.title}</p><p className="text-xs text-muted">{KIND[e.kind].label}</p></div></li>)}
              {!on(sel).length && <li className="py-6 text-center text-sm text-muted">No events on this day</li>}
            </ul>
          </Card>
          <Card>
            <CardHeader title="Coming up" />
            <ul className="divide-y p-2">
              {upcoming.slice(0, 7).map((e) => (
                <li key={e.id} className="flex items-center gap-3 px-3 py-2.5">
                  <div className="w-11 shrink-0 text-center"><p className="text-[10px] font-bold uppercase text-primary">{fmtDate(e.date, { month: "short" })}</p><p className="font-display text-lg font-bold leading-none">{new Date(e.date).getDate()}</p></div>
                  <p className="flex-1 text-sm font-medium">{e.title}</p>
                  <Badge className={KIND[e.kind].chip}>{KIND[e.kind].label}</Badge>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
      <Modal open={open} onClose={() => setOpen(false)} title="Add calendar event"
        footer={<><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button disabled={!draft.title.trim()} loading={busy} onClick={async () => { if (await run(() => api.admin.createEvent({ ...draft, title: draft.title.trim() }), { title: "Event added", description: "Visible to everyone on the school calendar." })) { setOpen(false); setDraft({ ...draft, title: "" }); ev.reload(); } }}>Add</Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Title" className="sm:col-span-2"><Input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></Field>
          <Field label="Date"><Input type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} /></Field>
          <Field label="Type"><Select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as CalendarEvent["kind"] })}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select></Field>
        </div>
      </Modal>
    </>
  );
}
