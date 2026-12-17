"use client";
import { useMemo, useState } from "react";
import { BookCopy, BookMarked, BookOpen, Clock, Plus, RotateCcw, Search, TriangleAlert } from "lucide-react";
import { api } from "@/lib/api";
import { useApi, useDebounced } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import { cn, fmtDate, todayIso } from "@/lib/utils";
import { Badge, Button, Card, Field, Input, Modal, PageHeader, Select, Skeleton, StatCard, Tabs } from "@/components/ui";
import { useAction } from "@/components/ui/toast";

const covers = ["from-indigo-500 to-blue-600", "from-emerald-500 to-teal-600", "from-rose-500 to-orange-500", "from-amber-400 to-orange-500", "from-fuchsia-500 to-purple-600", "from-sky-500 to-cyan-500"];

export default function LibraryPage() {
  const TODAY = todayIso();
  const { run, busy } = useAction();
  const [issuing, setIssuing] = useState(false);
  const [sq, setSq] = useState(""); const dsq = useDebounced(sq, 250);
  const [pick, setPick] = useState({ studentId: "", bookId: "" });
  const found = useApi(() => (issuing && dsq.trim() ? api.students.list({ q: dsq, pageSize: 8 }) : Promise.resolve(null)), [issuing, dsq]);
  const { user } = useAuth();
  const books = useApi(() => api.library.books());
  const issues = useApi(() => api.library.issues());
  const [tab, setTab] = useState<"catalogue" | "issued">("catalogue");
  const [q, setQ] = useState("");
  const rows = useMemo(() => (books.data ?? []).filter((b) => !q || (b.title + b.author + b.category).toLowerCase().includes(q.toLowerCase())), [books.data, q]);
  const out = issues.data?.filter((i) => !i.returnedOn) ?? [];
  const overdue = out.filter((i) => i.dueOn < TODAY);
  const staff = user?.role !== "STUDENT";

  return (
    <>
      <PageHeader title="Library" subtitle="Catalogue, issue & return, overdue tracking" actions={staff && <Button onClick={() => { setPick({ studentId: "", bookId: "" }); setSq(""); setIssuing(true); }}><Plus className="h-4 w-4" /> Issue book</Button>} />
      <div className="mb-4 grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard label="Titles" value={books.data?.length ?? "–"} icon={<BookOpen className="h-5 w-5" />} />
        <StatCard label="Total copies" value={books.data?.reduce((a, b) => a + b.copies, 0) ?? "–"} icon={<BookCopy className="h-5 w-5" />} accent="violet" />
        <StatCard label="Currently issued" value={out.length} icon={<BookMarked className="h-5 w-5" />} accent="info" />
        <StatCard label="Overdue" value={overdue.length} icon={<TriangleAlert className="h-5 w-5" />} accent="danger" hint="Fine ₹2 per day" />
      </div>
      <Tabs className="mb-4" value={tab} onChange={setTab} items={[{ value: "catalogue", label: "Catalogue" }, { value: "issued", label: "Issued books", count: out.length }]} />
      {tab === "catalogue" ? (
        <>
          <div className="mb-4 max-w-md"><Input icon={<Search className="h-4 w-4" />} placeholder="Search title, author, category…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          {!books.data ? <Skeleton className="h-96 rounded-2xl" /> : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
              {rows.map((b, i) => (
                <Card key={b.id} hover className="overflow-hidden">
                  <div className={cn("relative flex h-40 flex-col justify-end bg-gradient-to-br p-4 text-white", covers[i % covers.length])}>
                    <span className="absolute inset-y-0 left-3 w-px bg-white/30" />
                    <p className="line-clamp-3 font-display text-base font-bold leading-tight">{b.title}</p>
                    <p className="mt-1 text-xs text-white/80">{b.author}</p>
                  </div>
                  <div className="flex items-center justify-between p-3.5">
                    <Badge>{b.category}</Badge>
                    <span className={cn("text-xs font-semibold", b.available ? "text-success" : "text-danger")}>{b.available}/{b.copies} available</span>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </>
      ) : (
        <Card className="overflow-x-auto p-2">
          <table className="table-base">
            <thead><tr><th>Book</th><th>Student</th><th>Issued</th><th>Due</th><th>Status</th>{staff && <th />}</tr></thead>
            <tbody>{out.map((i) => {
              const late = i.dueOn < TODAY;
              const days = Math.round((new Date(TODAY).getTime() - new Date(i.dueOn).getTime()) / 864e5);
              return (
                <tr key={i.id}>
                  <td className="font-medium">{i.book}</td><td><p>{i.student}</p><p className="text-xs text-subtle">{i.className}</p></td>
                  <td>{fmtDate(i.issuedOn, { day: "numeric", month: "short" })}</td><td>{fmtDate(i.dueOn, { day: "numeric", month: "short" })}</td>
                  <td>{late ? <Badge tone="danger" dot>{days}d late · ₹{days * 2}</Badge> : <Badge tone="info"><Clock className="h-3 w-3" /> On loan</Badge>}</td>
                  {staff && <td className="text-right">{"accessionNo" in i && i.accessionNo ? <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
                    if (await run(() => api.admin.returnBook(String(i.accessionNo)), { title: "Book returned", description: `${i.book} · ${i.student}${late ? ` · fine ₹${days * 2}` : ""}` })) { issues.reload(); books.reload(); }
                  }}><RotateCcw className="h-3.5 w-3.5" /> Return</Button> : <span className="text-xs text-subtle">Old register entry</span>}</td>}
                </tr>
              );
            })}</tbody>
          </table>
        </Card>
      )}
      <Modal open={issuing} onClose={() => setIssuing(false)} title="Issue a book" subtitle="Lent for 14 days (Sundays and holidays skipped). Fine ₹2 per late day."
        footer={<><Button variant="outline" onClick={() => setIssuing(false)}>Cancel</Button><Button loading={busy} disabled={!pick.studentId || !pick.bookId}
          onClick={async () => { if (await run(() => api.admin.issueBook(pick), { title: "Book issued", description: books.data?.find((b) => b.id === pick.bookId)?.title })) { setIssuing(false); issues.reload(); books.reload(); } }}>Issue</Button></>}>
        <div className="grid gap-4">
          <Field label="Student" hint="Search by name, admission no. or class">
            <Input icon={<Search className="h-4 w-4" />} placeholder="e.g. Harshit or IOS-0002" value={sq} onChange={(e) => { setSq(e.target.value); setPick({ ...pick, studentId: "" }); }} />
          </Field>
          {found.data && <div className="max-h-48 overflow-y-auto rounded-xl border">{found.data.items.length ? found.data.items.map((st) => (
            <button key={st.id} type="button" onClick={() => setPick({ ...pick, studentId: st.id })}
              className={cn("flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-surface-2", pick.studentId === st.id && "bg-primary-soft text-primary")}>
              <span className="font-medium">{st.fullName}</span><span className="text-xs text-subtle">{st.className} · {st.admissionNumber}</span>
            </button>)) : <p className="px-3 py-2 text-sm text-muted">No student found</p>}</div>}
          <Field label="Book"><Select value={pick.bookId} onChange={(e) => setPick({ ...pick, bookId: e.target.value })}>
            <option value="">Choose a book…</option>
            {books.data?.map((b) => <option key={b.id} value={b.id} disabled={!b.available}>{b.title} — {b.available ? `${b.available} available` : "none available"}</option>)}
          </Select></Field>
        </div>
      </Modal>
    </>
  );
}
