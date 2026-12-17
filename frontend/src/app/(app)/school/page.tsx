"use client";
import { useState } from "react";
import Link from "next/link";
import {
  Award, BookOpen, Brain, CalendarClock, CheckCircle2, ClipboardList, Clock, Cpu, ExternalLink, FileCheck2, FlaskConical, Globe,
  GraduationCap, Library, Mail, MapPin, MessageCircle, Monitor, Music, Phone, ShieldCheck, Shirt, Trophy, Users, Youtube, Instagram, ChevronDown,
} from "lucide-react";
import { SCHOOL } from "@/lib/school";
import { Avatar, Badge, Button, Card, CardHeader, PageHeader, Tabs } from "@/components/ui";
import { LogoMark } from "@/components/layout/Logo";
import { cn } from "@/lib/utils";

type Tab = "about" | "messages" | "admission" | "disclosure" | "contact";

const FACILITIES = [
  { icon: Monitor, title: "Smart classrooms", desc: "Spacious, well-lit rooms with whiteboards and digital teaching aids." },
  { icon: Cpu, title: "Computer lab", desc: "Hands-on computer-based learning and coding for every class." },
  { icon: Library, title: "Library", desc: "A growing collection of books, periodicals and reference material." },
  { icon: FlaskConical, title: "Chemistry laboratory", desc: "Safe, fully equipped lab for practical science learning." },
  { icon: Brain, title: "Innovation lab", desc: "Science, robotics and project-based innovation activities." },
  { icon: Trophy, title: "Playgrounds & sports", desc: "Dynamic playgrounds for athletics, team sports and fitness." },
  { icon: Music, title: "Arts & music", desc: "Music, dance, drawing and clubs to build confidence and creativity." },
  { icon: ShieldCheck, title: "Safe campus", desc: "Anti-bullying policy, counselling and special-education support." },
];

const WHY = [
  "Strong academic programme with concept-based learning",
  "Phonics and spoken-English focus from the early years",
  "Project-based learning and technology in every classroom",
  "Character education, discipline and life skills",
  "Sports, arts, music, clubs and community service",
  "Parents as partners — regular PTMs and live updates in this app",
];

const ADMISSION_STEPS = [
  { title: "Notification", desc: "Admissions are announced on the website, notice boards and local newspapers. Forms are available at the school office." },
  { title: "Form submission", desc: "Parents fill the form with the student's details and submit it with the required documents before the deadline." },
  { title: "Entrance test & interaction", desc: "An entrance test (for higher classes) and an interaction with the student and parents. Campus visits are encouraged." },
  { title: "Merit list", desc: "Selected students are informed by SMS, email or the notice board." },
  { title: "Fee payment", desc: "Pay the admission fee and the first tuition instalment at the school office." },
  { title: "Formalities & induction", desc: "Sign the admission agreement, collect the ID card and uniform, and attend the orientation programme." },
];

const DOCS_REQUIRED = [
  "Birth certificate", "Transfer / leaving certificate (if applicable)", "Previous report cards", "Proof of residence",
  "Passport-size photos of student and parents", "Caste certificate (if applicable)", "Aadhaar card of student",
];

const DISCLOSURES = [
  { title: "General information", desc: "School name, address, society, contact details" },
  { title: "Documents & information", desc: "Recognition, NOC, society registration, building safety" },
  { title: "Results & academics", desc: "Fee structure, academic calendar, SMC, PTA members" },
  { title: "Staff (teaching)", desc: "Principal, teacher count and qualifications" },
  { title: "School infrastructure", desc: "Campus area, classrooms, labs, internet, toilets" },
  { title: "Fee structure", desc: "Class-wise tuition and other fees" },
];

const FAQ = [
  { q: "What are the school timings?", a: "Please check the timings with the school office. They may change on special days and during exams." },
  { q: "How do I apply for admission?", a: "Send an admission enquiry from the link on this page or the sign-in screen, or visit the school office. Our admission in-charge will call you back." },
  { q: "Can I pay fees online?", a: "Not yet. Please pay at the school office. Parents can see what is due and download receipts in the Fees section of this app." },
  { q: "How will I know about my child's attendance and homework?", a: "Attendance, homework, results and notices appear in the parent dashboard as soon as teachers publish them." },
  { q: "What uniform is required?", a: "The regular uniform is worn Monday to Friday and the sports uniform on Saturday. Uniform is issued at the time of admission." },
];

export default function SchoolPage() {
  const [tab, setTab] = useState<Tab>("about");
  return (
    <>
      <PageHeader title="About school" subtitle={`${SCHOOL.name} · run by ${SCHOOL.society}`}
        actions={<>
          {SCHOOL.website && <a href={SCHOOL.website} target="_blank" rel="noreferrer"><Button variant="outline"><Globe className="h-4 w-4" /> Website</Button></a>}
          <Link href="/enquiry"><Button><ClipboardList className="h-4 w-4" /> Admission enquiry</Button></Link>
        </>} />

      {/* Hero */}
      <div className="relative mb-6 overflow-hidden rounded-2xl bg-gradient-to-br from-[#13294b] via-[#1d3f8f] to-[#a61e1e] p-6 text-white sm:p-8">
        <div className="grid-bg absolute inset-0 opacity-40" />
        <div className="relative flex flex-col gap-6 sm:flex-row sm:items-center">
          <LogoMark className="h-20 w-20 shrink-0 drop-shadow-xl" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-white/60">{SCHOOL.society}</p>
            <h2 className="mt-1 font-display text-2xl font-extrabold sm:text-3xl">{SCHOOL.name}</h2>
            {SCHOOL.tagline && <p className="mt-2 text-lg font-semibold text-amber-200">{SCHOOL.tagline}</p>}
            <p className="mt-3 flex items-start gap-2 text-sm text-white/75"><MapPin className="mt-0.5 h-4 w-4 shrink-0" /> {SCHOOL.landmark}</p>
          </div>
          <div className="grid shrink-0 grid-cols-2 gap-3 sm:w-72">
            {[[SCHOOL.classes, "Classes"], [SCHOOL.board, "Board"], [SCHOOL.medium, "Medium"]].filter(([v]) => v).map(([v, l]) => (
              <div key={l} className="rounded-xl border border-white/15 bg-white/10 p-3 backdrop-blur"><p className="font-display text-lg font-bold">{v}</p><p className="text-[11px] text-white/65">{l}</p></div>
            ))}
          </div>
        </div>
      </div>

      <Tabs className="mb-6" value={tab} onChange={setTab} items={[
        { value: "about", label: "Overview & facilities" }, ...(SCHOOL.chairman || SCHOOL.principal ? [{ value: "messages" as const, label: "Messages" }] : []),
        { value: "admission", label: "Admission process" }, { value: "disclosure", label: "Public disclosure & FAQ" }, { value: "contact", label: "Contact & hours" },
      ]} />

      {tab === "about" && (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader title="Campus facilities" subtitle="Infrastructure that supports learning beyond textbooks" icon={<GraduationCap className="h-4 w-4" />} />
            <div className="grid gap-3 p-5 sm:grid-cols-2">
              {FACILITIES.map((f) => (
                <div key={f.title} className="flex gap-3 rounded-xl border bg-surface-2/40 p-4 transition hover:border-primary/40">
                  <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary"><f.icon className="h-5 w-5" /></div>
                  <div><p className="font-semibold">{f.title}</p><p className="mt-0.5 text-sm text-muted">{f.desc}</p></div>
                </div>
              ))}
            </div>
          </Card>
          <div className="grid content-start gap-6">
            <Card>
              <CardHeader title="Why choose us" icon={<Award className="h-4 w-4" />} />
              <ul className="grid gap-2.5 p-5 text-sm">
                {WHY.map((w) => <li key={w} className="flex gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />{w}</li>)}
              </ul>
            </Card>
          </div>
        </div>
      )}

      {tab === "messages" && (
        <div className="grid gap-6 lg:grid-cols-2">
          {[SCHOOL.chairman, SCHOOL.principal].filter((p): p is NonNullable<typeof p> => !!p).map((p) => (
            <Card key={p.name} className="relative overflow-hidden">
              <div className="h-24 bg-gradient-to-r from-[#13294b] to-[#a61e1e]" />
              <div className="-mt-10 px-6 pb-6">
                <Avatar name={p.name.replace(/^(Hon\. )?(Mr|Mrs)\. /, "")} size={80} className="ring-4 ring-[rgb(var(--surface))]" />
                <p className="mt-3 text-xs font-semibold uppercase tracking-wider text-primary">{p.title.split(" · ")[0]}&apos;s message</p>
                <h3 className="mt-1 font-display text-xl font-bold">{p.heading ?? "A vision for quality education"}</h3>
                <p className="mt-3 text-[15px] leading-relaxed text-muted">{p.message}</p>
                <div className="mt-5 border-t pt-4"><p className="font-semibold">{p.name}</p><p className="text-sm text-muted">{p.title}</p></div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {tab === "admission" && (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader title="Admission process 2027-28" subtitle="From enquiry to the first day at school" icon={<CalendarClock className="h-4 w-4" />}
              action={<Link href="/enquiry"><Button size="sm">Start enquiry</Button></Link>} />
            <ol className="relative p-5">
              {ADMISSION_STEPS.map((s, i) => (
                <li key={s.title} className="relative flex gap-4 pb-6 last:pb-0">
                  {i < ADMISSION_STEPS.length - 1 && <span className="absolute left-[17px] top-9 h-[calc(100%-36px)] w-0.5 bg-border" />}
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary text-sm font-bold text-white">{i + 1}</span>
                  <div className="pt-1"><p className="font-semibold">{s.title}</p><p className="mt-0.5 text-sm text-muted">{s.desc}</p></div>
                </li>
              ))}
            </ol>
          </Card>
          <div className="grid content-start gap-6">
            <Card>
              <CardHeader title="Documents required" icon={<FileCheck2 className="h-4 w-4" />} />
              <ul className="grid gap-2 p-5 text-sm">{DOCS_REQUIRED.map((d) => <li key={d} className="flex gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />{d}</li>)}</ul>
            </Card>
            <Card>
              <CardHeader title="Uniform" icon={<Shirt className="h-4 w-4" />} />
              <div className="grid gap-2 p-5 text-sm">
                <div className="flex justify-between"><span className="text-muted">Mon – Fri</span><span className="font-medium">Regular uniform</span></div>
                <div className="flex justify-between"><span className="text-muted">Saturday</span><span className="font-medium">Sports uniform</span></div>
                <p className="text-xs text-subtle">Issued by the school office at admission.</p>
              </div>
            </Card>
          </div>
        </div>
      )}

      {tab === "disclosure" && <Disclosure />}

      {tab === "contact" && (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader title="Reach the school" icon={<Phone className="h-4 w-4" />} />
            <div className="grid gap-3 p-5 sm:grid-cols-2">
              {[
                { icon: MapPin, label: "Address", value: SCHOOL.address, href: SCHOOL.mapUrl },
                { icon: Phone, label: "Phone", value: SCHOOL.phone, href: `tel:+${SCHOOL.phoneRaw}` },
                { icon: MessageCircle, label: "WhatsApp", value: SCHOOL.phone, href: SCHOOL.social.whatsapp },
                { icon: Mail, label: "Email", value: SCHOOL.email, href: `mailto:${SCHOOL.email}` },
                { icon: Instagram, label: "Instagram", value: SCHOOL.social.instagramHandle, href: SCHOOL.social.instagram },
                { icon: Youtube, label: "YouTube", value: SCHOOL.social.youtubeHandle, href: SCHOOL.social.youtube },
              ].filter((c) => c.value && c.href && !c.href.endsWith(":") && c.href !== "tel:+").map((c) => (
                <a key={c.label} href={c.href} target="_blank" rel="noreferrer" className={cn("group flex gap-3 rounded-xl border p-4 transition hover:border-primary/40", c.label === "Address" && "sm:col-span-2")}>
                  <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary"><c.icon className="h-5 w-5" /></div>
                  <div className="min-w-0"><p className="text-xs text-muted">{c.label}</p><p className="font-medium group-hover:text-primary">{c.value}</p></div>
                  <ExternalLink className="ml-auto h-4 w-4 shrink-0 text-subtle opacity-0 transition group-hover:opacity-100" />
                </a>
              ))}
            </div>
          </Card>
          <Card>
            <CardHeader title="Office hours" icon={<Clock className="h-4 w-4" />} />
            <div className="grid gap-3 p-5 text-sm">
              {!SCHOOL.hours.length && <p className="text-muted">Please call or visit the school office for timings.</p>}
              {SCHOOL.hours.map((h) => (
                <div key={h.day} className="flex items-center justify-between rounded-xl bg-surface-2/60 px-4 py-3">
                  <span className="font-medium">{h.day}</span>
                  {h.time === "Weekly off" ? <Badge tone="danger">Closed</Badge> : <span className="text-muted">{h.time}</span>}
                </div>
              ))}
              <p className="text-xs text-subtle">Days and timings may vary on festivals and exam days.</p>
              <a href={SCHOOL.mapUrl} target="_blank" rel="noreferrer"><Button variant="outline" className="w-full"><MapPin className="h-4 w-4" /> Get directions</Button></a>
            </div>
          </Card>
        </div>
      )}
    </>
  );
}

function Disclosure() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader title="Mandatory public disclosure" subtitle="Documents the school publishes for parents and authorities. Copies are available at the office." icon={<BookOpen className="h-4 w-4" />} />
        <ul className="divide-y p-2">
          {DISCLOSURES.map((d) => (
            <li key={d.title} className="flex items-center gap-3 px-3 py-3">
              <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-danger-soft text-danger"><FileCheck2 className="h-4 w-4" /></div>
              <div className="min-w-0 flex-1"><p className="font-medium">{d.title}</p><p className="text-xs text-muted">{d.desc}</p></div>
              <Badge>Office to upload</Badge>
            </li>
          ))}
        </ul>
      </Card>
      <Card>
        <CardHeader title="Frequently asked questions" icon={<Users className="h-4 w-4" />} />
        <div className="grid gap-2 p-5">
          {FAQ.map((f, i) => (
            <div key={f.q} className="rounded-xl border">
              <button suppressHydrationWarning onClick={() => setOpen(open === i ? null : i)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-semibold">
                {f.q}<ChevronDown className={cn("h-4 w-4 shrink-0 transition", open === i && "rotate-180")} />
              </button>
              {open === i && <p className="px-4 pb-4 text-sm text-muted">{f.a}</p>}
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
