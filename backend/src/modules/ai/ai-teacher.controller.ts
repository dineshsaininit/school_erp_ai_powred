/**
 * AI for teachers: progress-card narratives, quick observation capture, coverage nudges,
 * attendance insight, and lesson / worksheet / homework drafts.
 */
import { Body, Controller, Get, Inject, Post, Query } from "@nestjs/common";
import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { Ctx, type RequestCtx, RequirePermission } from "../../common/context";
import { badRequest, forbidden, notFound, ZodPipe } from "../../common/errors";
import { LookupsService } from "../../common/lookups.service";
import { ScopeService } from "../../common/scope.service";
import { stageForGradeName } from "../../common/stages";
import { zId, zOpt } from "../../common/validation";
import { DB, type Db } from "../../database/db";
import { enrollments, hpcCompetencies, hpcObservations, students } from "../../database/schema";
import { AiAlertsService } from "./ai-alerts.service";
import { AiDataService } from "./ai-data.service";
import { AiService } from "./ai.service";
import { matchCompetencies } from "./analytics";
import { Pseudonymizer, sanitizeExtracted, untrusted } from "./safety";

const Narrative = z.object({ studentId: zId, term: z.string().trim().min(1).max(30) }).strict();
const Suggest = z.object({ studentId: zId, note: z.string().trim().min(3).max(2000) }).strict();
const CoverageQ = z.object({ sectionId: zOpt(zId), term: zOpt(z.string().trim().min(1).max(30)) });
const RunBody = z.object({ term: z.string().trim().min(1).max(30).optional() }).strict();
const AttQ = z.object({ sectionId: zId });
const Lesson = z.object({
  sectionId: zId, subjectId: zId, chapter: z.string().trim().min(2).max(200),
  kind: z.enum(["LESSON_PLAN", "WORKSHEET", "DIFFERENTIATED_HOMEWORK"]),
  minutes: z.number().int().min(10).max(120).default(40),
  notes: z.string().trim().max(1000).optional(),
  language: z.enum(["en", "mr"]).default("en"),
}).strict();

const LEVEL_WORD = { BEGINNER: "Beginner", PROGRESSING: "Progressing", PROFICIENT: "Proficient" } as const;

@Controller("ai")
export class AiTeacherController {
  constructor(
    @Inject(DB) private readonly db: Db, private readonly ai: AiService, private readonly scope: ScopeService, private readonly lookups: LookupsService,
    private readonly alerts: AiAlertsService, private readonly data: AiDataService,
  ) {}

  /* ------------------------------------------------------------ progress card narrative */

  @RequirePermission("ai:teach")
  @Post("hpc/narrative")
  async narrative(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(Narrative)) b: z.infer<typeof Narrative>) {
    await this.scope.assertStudent(ctx, b.studentId);
    const [st] = await this.db.select({ name: students.fullName }).from(students).where(and(eq(students.id, b.studentId), eq(students.schoolId, ctx.schoolId)));
    if (!st) throw notFound("Student");
    const [en] = await this.db.select({ gradeId: enrollments.gradeId }).from(enrollments).where(and(eq(enrollments.studentId, b.studentId), eq(enrollments.status, "ACTIVE")));
    if (!en) throw badRequest("Student is not actively enrolled");
    const lk = await this.lookups.load(ctx.schoolId);
    const stage = stageForGradeName(lk.grade.get(en.gradeId)?.name ?? "");

    const obs = await this.db.select({ code: hpcCompetencies.code, domain: hpcCompetencies.domain, text: hpcCompetencies.text, level: hpcObservations.level, note: hpcObservations.note, on: hpcObservations.observedOn })
      .from(hpcObservations).innerJoin(hpcCompetencies, eq(hpcCompetencies.id, hpcObservations.competencyId))
      .where(and(eq(hpcObservations.schoolId, ctx.schoolId), eq(hpcObservations.studentId, b.studentId), eq(hpcObservations.term, b.term)))
      .orderBy(desc(hpcObservations.observedOn));
    if (!obs.length) throw badRequest(`No observations are recorded for ${b.term} yet. A narrative needs evidence to stand on.`);

    // Only this child's recorded evidence: competency, the level the teacher set, and the teacher's notes. Nothing else.
    const byComp = new Map<string, { domain: string; text: string; level?: keyof typeof LEVEL_WORD; notes: string[] }>();
    for (const o of obs) {
      const e = byComp.get(o.code) ?? byComp.set(o.code, { domain: o.domain, text: o.text, notes: [] }).get(o.code)!;
      if (o.level && !e.level) e.level = o.level;
      if (o.note && e.notes.length < 4) e.notes.push(o.note);
    }
    const px = new Pseudonymizer();
    const child = px.add(st.name, "CHILD");
    const evidence = [...byComp].map(([code, e]) =>
      `- ${code} (${e.domain}) ${e.text}\n  Level set by teacher: ${e.level ? LEVEL_WORD[e.level] : "not set"}${e.notes.length ? `\n  ${untrusted("teacher note", px.encode(e.notes.join(" | ")))}` : ""}`).join("\n");
    const noteCount = obs.filter((o) => o.note).length;

    const g = await this.ai.generate(ctx, {
      feature: "NARRATIVE",
      dataUsed: [`competency evidence (${byComp.size})`, `teacher notes (${noteCount})`, "child first name as a code"],
      system: "Write the class teacher's learner profile for a holistic progress card. Use exactly three short headed parts: 'Strengths', 'Challenges', 'Suggestions' (for school and home). About 120 to 180 words in total, in simple warm English. Every statement must rest on the evidence given; if a part has no evidence, say that more observation is needed. Refer to the child by their code.",
      user: `${child} is in the ${stage.toLowerCase()} stage. Recorded evidence for ${b.term}:\n${evidence}`,
      maxTokens: 700,
    }, () => templateNarrative(child, [...byComp.values()]), (t) => px.decode(t));
    const text = g.source === "TEMPLATE" ? px.decode(g.text) : g.text;
    const draft = await this.ai.saveDraft(this.db, ctx, {
      feature: "NARRATIVE", title: `Learner profile, ${b.term}`, text, source: g.source, model: g.model,
      payload: { studentId: b.studentId, term: b.term }, dataUsed: [`competency evidence (${byComp.size})`, `teacher notes (${noteCount})`, "child first name as a code"],
    });
    return { draft: strip(draft), note: g.note, evidence: { competencies: byComp.size, notes: noteCount } };
  }

  /* ------------------------------------------------------------ quick observation capture */

  /**
   * Suggests which competency a short note (typed, or dictated in the browser) relates to.
   * Audio never reaches the server: the browser turns speech into text and only the text is sent.
   * The teacher picks the competency and sets any level herself; this never records anything.
   */
  @RequirePermission("ai:teach")
  @Post("hpc/suggest-competency")
  async suggest(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(Suggest)) b: z.infer<typeof Suggest>) {
    await this.scope.assertStudent(ctx, b.studentId);
    const [st] = await this.db.select({ name: students.fullName }).from(students).where(and(eq(students.id, b.studentId), eq(students.schoolId, ctx.schoolId)));
    const [en] = await this.db.select({ gradeId: enrollments.gradeId }).from(enrollments).where(and(eq(enrollments.studentId, b.studentId), eq(enrollments.status, "ACTIVE")));
    if (!st || !en) throw badRequest("Student is not actively enrolled");
    const lk = await this.lookups.load(ctx.schoolId);
    const stage = stageForGradeName(lk.grade.get(en.gradeId)?.name ?? "");
    const comps = await this.db.select({ id: hpcCompetencies.id, code: hpcCompetencies.code, domain: hpcCompetencies.domain, text: hpcCompetencies.text }).from(hpcCompetencies)
      .where(and(eq(hpcCompetencies.schoolId, ctx.schoolId), eq(hpcCompetencies.stage, stage))).orderBy(asc(hpcCompetencies.position));

    let results = matchCompetencies(b.note, comps, 3).map((c) => ({ ...c, by: "keywords" as "keywords" | "ai" }));
    const px = new Pseudonymizer(); px.add(st.name, "CHILD");
    const r = await this.ai.complete(ctx, {
      feature: "OBSERVATION", dataUsed: ["one observation note, name replaced by a code", `competency list (${comps.length})`],
      system: 'Pick up to 3 competencies from the list that the teacher\'s note gives evidence for. Answer with JSON only: {"codes":["CODE1","CODE2"]}. Use only codes from the list. Do not judge the child.',
      user: `Competencies:\n${comps.map((c) => `${c.code}: ${c.text}`).join("\n")}\n\n${untrusted("teacher note", px.encode(b.note))}`, maxTokens: 120,
    });
    if (r) {
      const parsed = z.object({ codes: z.array(z.string()).max(3) }).safeParse(AiService.json(r.text));
      if (parsed.success) {
        const picked = parsed.data.codes.map((code) => comps.find((c) => c.code === code)).filter((c): c is (typeof comps)[number] => !!c);
        if (picked.length) results = picked.map((c, i) => ({ ...c, score: 1 - i * 0.1, by: "ai" as const }));
      }
    } else await this.ai.logLocal(ctx, "OBSERVATION", ["one observation note (keyword match on this server)"], "keyword match");
    return { stage, suggestions: results.map((c) => ({ ...c, domain: sanitizeExtracted(c.domain), text: sanitizeExtracted(c.text, 400) })), note: "Suggestions only. Choose the competency and set any level yourself, then record the observation." };
  }

  /* ------------------------------------------------------------ coverage nudges */

  @RequirePermission("ai:teach")
  @Get("coverage")
  async coverage(@Ctx() ctx: RequestCtx, @Query(new ZodPipe(CoverageQ)) q: z.infer<typeof CoverageQ>) {
    const term = q.term ?? (await this.data.currentTerm(ctx.schoolId));
    const secs = await this.scope.sectionIds(ctx);
    const ids = q.sectionId ? [q.sectionId] : secs ?? [...(await this.data.classTeachers(ctx.schoolId)).keys()];
    for (const id of ids) await this.scope.assertSection(ctx, id);
    const out = [];
    for (const id of ids) { const c = await this.alerts.coverage(ctx.schoolId, id, term); if (c) out.push({ ...c, message: this.alerts.coverageMessage(c) }); }
    return { term, sections: out };
  }

  /** The weekly run, on demand: one message to each class teacher. */
  @RequirePermission("ai:approve")
  @Post("coverage/run")
  async runCoverage(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(RunBody)) b: z.infer<typeof RunBody>) {
    await this.ai.logLocal(ctx, "COVERAGE", ["observation counts per child and competency"]);
    return this.alerts.runCoverage(ctx.schoolId, b.term);
  }

  /* ------------------------------------------------------------ attendance insight */

  @RequirePermission("ai:teach")
  @Get("attendance/insights")
  async attendance(@Ctx() ctx: RequestCtx, @Query(new ZodPipe(AttQ)) q: z.infer<typeof AttQ>) {
    await this.scope.assertSection(ctx, q.sectionId);
    const lk = await this.lookups.load(ctx.schoolId);
    if (!lk.section.get(q.sectionId)) throw notFound("Section");
    return { section: lk.label(q.sectionId), window: "last 60 days", students: await this.alerts.attendanceFindings(ctx.schoolId, q.sectionId) };
  }

  @RequirePermission("ai:approve")
  @Post("attendance/alerts/run")
  async runAttendance(@Ctx() ctx: RequestCtx) {
    await this.ai.logLocal(ctx, "ATTENDANCE", ["attendance marks per child"]);
    return this.alerts.runAttendance(ctx.schoolId);
  }

  /* ------------------------------------------------------------ homework and lesson help */

  @RequirePermission("ai:teach")
  @Post("lessons/draft")
  async lesson(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(Lesson)) b: z.infer<typeof Lesson>) {
    await this.scope.assertSection(ctx, b.sectionId);
    if (ctx.role === "TEACHER") { try { await this.scope.assertTeaches(ctx, b.sectionId, b.subjectId); } catch { throw forbidden("You can draft lessons for the subjects you teach"); } }
    const lk = await this.lookups.load(ctx.schoolId);
    const sec = lk.section.get(b.sectionId), subject = lk.subject.get(b.subjectId);
    if (!sec || !subject) throw notFound("Section or subject");
    const grade = lk.grade.get(sec.gradeId)?.name ?? "";
    const kindName = { LESSON_PLAN: "lesson plan", WORKSHEET: "worksheet with an answer key", DIFFERENTIATED_HOMEWORK: "differentiated homework with three tiers (support, core, challenge)" }[b.kind];
    const dataUsed = ["grade name", "subject name", "chapter title typed by the teacher"];
    const g = await this.ai.generate(ctx, {
      feature: "LESSON", dataUsed, maxTokens: 1400,
      system: `You help a teacher prepare a ${kindName}. Follow the NCERT / CBSE approach for the grade: concrete examples, activity first, no rote marks-heavy tasks. Plain text, short headings, no tables. ${b.language === "mr" ? "Write in Marathi (Devanagari)." : "Write in simple English."} Do not mention any individual child.`,
      user: `Grade: ${grade}\nSubject: ${subject.name}\nChapter: ${untrusted("chapter", b.chapter)}\nPeriod length: ${b.minutes} minutes${b.notes ? `\nTeacher's notes: ${untrusted("notes", b.notes)}` : ""}`,
    }, () => templateLesson(b.kind, grade, subject.name, b.chapter, b.minutes));
    const draft = await this.ai.saveDraft(this.db, ctx, {
      feature: "LESSON", title: `${b.kind === "LESSON_PLAN" ? "Lesson plan" : b.kind === "WORKSHEET" ? "Worksheet" : "Homework"}: ${b.chapter}`.slice(0, 200), language: b.language,
      text: g.text, source: g.source, model: g.model, payload: { sectionId: b.sectionId, subjectId: b.subjectId, kind: b.kind, chapter: b.chapter }, dataUsed, allowMarks: true,
    });
    return { draft: strip(draft), note: g.note };
  }
}

const strip = <T extends { schoolId?: string }>(d: T) => { const { schoolId: _s, ...rest } = d; return rest; };

function templateNarrative(child: string, comps: { domain: string; text: string; level?: keyof typeof LEVEL_WORD; notes: string[] }[]) {
  const pick = (lv: string) => comps.filter((c) => c.level === lv).map((c) => `${c.text.replace(/\.$/, "")}`);
  const strong = pick("PROFICIENT"), weak = pick("BEGINNER"), mid = pick("PROGRESSING");
  const list = (xs: string[]) => (xs.length ? xs.slice(0, 3).map((x) => `- ${x}`).join("\n") : "- More observation is needed.");
  return `Strengths\n${list(strong.length ? strong : mid)}\n\nChallenges\n${list(weak)}\n\nSuggestions\n- ${child} would benefit from short, regular practice at home on the areas above, and from praise for effort.\n- (Edit this draft: the AI service was not available, so it is built only from the levels you recorded.)`;
}

function templateLesson(kind: string, grade: string, subject: string, chapter: string, minutes: number) {
  if (kind === "WORKSHEET") return `Worksheet: ${chapter} (${grade}, ${subject})\n\nName: ____________   Date: ________\n\nA. Fill in the blanks\n1.\n2.\n3.\n\nB. Match the following\n\nC. Short answers\n1.\n2.\n\nD. Think and draw\n\nAnswer key\n(Write the answers here.)`;
  if (kind === "DIFFERENTIATED_HOMEWORK") return `Homework: ${chapter} (${grade}, ${subject})\n\nSupport: Read the chapter once and copy and complete 3 sentences.\n\nCore: Answer questions 1 to 5 in your notebook.\n\nChallenge: Make a small poster or example from daily life that shows the main idea.`;
  return `Lesson plan: ${chapter} (${grade}, ${subject}, ${minutes} minutes)\n\nLearning goals\n- \n\nWarm-up (5 min)\n- \n\nMain activity (${Math.max(10, minutes - 15)} min)\n- \n\nCheck for understanding (5 min)\n- \n\nHomework\n- `;
}
