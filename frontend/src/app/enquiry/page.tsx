"use client";
import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Clock, Mail, MapPin, MessageCircle, Phone, Send } from "lucide-react";
import { api } from "@/lib/api";
import { SCHOOL } from "@/lib/school";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { Logo } from "@/components/layout/Logo";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import { EnquiryChat } from "@/components/ai/EnquiryChat";

const CLASSES = ["Nursery", "Jr. KG", "Sr. KG", ...Array.from({ length: 10 }, (_, i) => `Class ${i + 1}`)];

/** Public admission enquiry (no sign-in). Saved through POST /public/applications; it appears on the Admissions
 *  board for the office. If saving fails the parent is told to call, never shown a false "received". */
export default function EnquiryPage() {
  const [f, setF] = useState({ applicantName: "", gradeApplied: "Nursery", guardianName: "", phone: "", note: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [ref, setRef] = useState("");
  const [failed, setFailed] = useState("");
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));

  const waText = encodeURIComponent(`Admission enquiry — ${f.applicantName} for ${f.gradeApplied}. Parent: ${f.guardianName}, ${f.phone}. ${f.note}`.trim());

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const err: Record<string, string> = {};
    if (f.applicantName.trim().length < 2) err.applicantName = "Enter the student's name";
    if (f.guardianName.trim().length < 2) err.guardianName = "Enter the parent's name";
    if (!/^[6-9]\d{9}$/.test(f.phone.replace(/\D/g, "").slice(-10))) err.phone = "Enter a valid 10-digit mobile number";
    setErrors(err);
    if (Object.keys(err).length) return;
    setBusy(true);
    setFailed("");
    try {
      const r = await api.admissions.apply({ applicantName: f.applicantName.trim(), gradeApplied: f.gradeApplied, guardianName: f.guardianName.trim(), phone: f.phone.trim(), ...(f.note.trim() ? { note: f.note.trim() } : {}) });
      setRef(r.referenceNo);
      setDone(true);
    } catch (e) {
      // Never pretend it was received: the parent must know to call instead.
      setFailed((e as Error).message || "Your enquiry could not be sent.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-dvh bg-bg">
      <header className="sticky top-0 z-10 border-b bg-surface/80 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
          <Link href="/login"><Logo /></Link>
          <div className="flex items-center gap-2"><ThemeToggle /><Link href="/login"><Button variant="outline" size="sm"><ArrowLeft className="h-4 w-4" /> Sign in</Button></Link></div>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl gap-8 px-4 py-10 lg:grid-cols-[1fr_380px]">
        <section>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Admissions open · 2027-28</p>
          <h1 className="mt-2 font-display text-3xl font-extrabold tracking-tight sm:text-4xl">Admission enquiry</h1>
          <p className="mt-2 max-w-xl text-muted">{SCHOOL.tagline ? `${SCHOOL.tagline} ` : ""}Share a few details and our admission in-charge will call you back within one working day.</p>

          {done ? (
            <div className="card mt-8 p-8 text-center">
              <CheckCircle2 className="mx-auto h-14 w-14 text-success" />
              <h2 className="mt-4 font-display text-2xl font-bold">Thank you, {f.guardianName.split(" ")[0]}!</h2>
              <p className="mt-2 text-muted">We have received the enquiry for <b className="text-fg">{f.applicantName}</b> ({f.gradeApplied}). Our team will contact you on {f.phone}.</p>
              {ref && <p className="mt-3 text-sm">Your reference number: <b className="font-mono">{ref}</b>. Please keep it if you call the office.</p>}
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                {SCHOOL.social.whatsapp && <a href={`${SCHOOL.social.whatsapp}?text=${waText}`} target="_blank" rel="noreferrer"><Button><MessageCircle className="h-4 w-4" /> Also send on WhatsApp</Button></a>}
                <Button variant="outline" onClick={() => { setDone(false); setRef(""); setF({ applicantName: "", gradeApplied: "Nursery", guardianName: "", phone: "", note: "" }); }}>New enquiry</Button>
              </div>
            </div>
          ) : (
            <form onSubmit={submit} className="card mt-8 grid gap-4 p-6 sm:grid-cols-2">
              <Field label="Student's full name" error={errors.applicantName}><Input value={f.applicantName} onChange={set("applicantName")} placeholder="e.g. Aarav Patil" /></Field>
              <Field label="Class applying for"><Select value={f.gradeApplied} onChange={set("gradeApplied")}>{CLASSES.map((c) => <option key={c}>{c}</option>)}</Select></Field>
              <Field label="Parent / guardian name" error={errors.guardianName}><Input value={f.guardianName} onChange={set("guardianName")} placeholder="e.g. Sunil Patil" /></Field>
              <Field label="Mobile number" error={errors.phone}><Input value={f.phone} onChange={set("phone")} inputMode="tel" placeholder="98XXXXXXXX" /></Field>
              <Field label="Message (optional)" className="sm:col-span-2"><Textarea rows={3} value={f.note} onChange={set("note")} placeholder="Previous school, preferred visit time, transport need…" /></Field>
              <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
                <Button type="submit" loading={busy}><Send className="h-4 w-4" /> Submit enquiry</Button>
                {failed && <p className="w-full text-sm text-danger">{failed} {SCHOOL.phone ? `Please call ${SCHOOL.phone}.` : "Please contact the school office."}</p>}
                <p className="text-xs text-subtle">By submitting you agree to be contacted by the school about admissions.</p>
              </div>
            </form>
          )}
        </section>

        <aside className="grid content-start gap-4">
          <EnquiryChat />
          <div className="card p-5">
            <p className="font-display font-bold">{SCHOOL.name}</p>
            <p className="text-xs text-muted">{SCHOOL.society}</p>
            <ul className="mt-4 grid gap-3 text-sm">
              <li className="flex gap-2.5"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><a href={SCHOOL.mapUrl} target="_blank" rel="noreferrer" className="hover:text-primary">{SCHOOL.address}</a></li>
              {SCHOOL.phone && <li className="flex gap-2.5"><Phone className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><a href={`tel:+${SCHOOL.phoneRaw}`} className="hover:text-primary">{SCHOOL.phone}</a></li>}
              {SCHOOL.email && <li className="flex gap-2.5"><Mail className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><a href={`mailto:${SCHOOL.email}`} className="hover:text-primary">{SCHOOL.email}</a></li>}
            </ul>
          </div>
          {SCHOOL.hours.length > 0 && <div className="card p-5">
            <p className="flex items-center gap-2 font-semibold"><Clock className="h-4 w-4 text-primary" /> Office hours</p>
            <div className="mt-3 grid gap-2 text-sm">{SCHOOL.hours.map((h) => <div key={h.day} className="flex justify-between"><span className="text-muted">{h.day}</span><span className="font-medium">{h.time}</span></div>)}</div>
          </div>}
        </aside>
      </main>
    </div>
  );
}
