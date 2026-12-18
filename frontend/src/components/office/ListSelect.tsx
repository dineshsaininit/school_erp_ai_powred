"use client";
import { useState } from "react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { Button, Input, Select } from "@/components/ui";
import { useAction } from "@/components/ui/toast";

const ADD = "\u0000add";
/** A drop-down whose list the office can extend on the spot with "+ Add new". The lists are also under Settings → Lists. */
export function ListSelect({ type, value, onChange, defaults = [], label }: { type: string; value: string; onChange: (v: string) => void; defaults?: string[]; label: string }) {
  const list = useApi(() => api.admin.masters(type).catch(() => []), [type]);
  const { run, busy } = useAction();
  const [adding, setAdding] = useState(false);
  const [v, setV] = useState("");
  const all = [...new Set([...defaults, ...(list.data ?? []).map((x) => x.value), ...(value ? [value] : [])])];
  const add = async () => {
    const t = v.trim();
    if (!t) return;
    const same = all.find((x) => x.toLowerCase() === t.toLowerCase());
    if (same || await run(() => api.admin.addMaster(type, t), { title: `${t} added` })) { onChange(same ?? t); setAdding(false); setV(""); list.reload(); }
  };
  if (adding) return (
    <div className="flex gap-2">
      <Input autoFocus aria-label={`New ${label}`} value={v} maxLength={80} placeholder={`New ${label}`} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
      <Button type="button" loading={busy} disabled={!v.trim()} onClick={add}>Add</Button>
      <Button type="button" variant="ghost" onClick={() => setAdding(false)}>Cancel</Button>
    </div>
  );
  return (
    <Select aria-label={label} value={value} onChange={(e) => (e.target.value === ADD ? setAdding(true) : onChange(e.target.value))}>
      <option value="">Choose…</option>
      {all.map((x) => <option key={x} value={x}>{x}</option>)}
      <option value={ADD}>+ Add new…</option>
    </Select>
  );
}
export const CASTE_CATEGORIES = ["Open", "OBC", "SC", "ST", "VJ/NT", "SBC", "SEBC", "EWS"];
export const EXPENSE_CATEGORIES = ["Books given to students", "Notebooks given to students", "Stationery", "Electricity", "Repairs & maintenance", "Cleaning", "Transport & fuel", "Events", "Printing"];
