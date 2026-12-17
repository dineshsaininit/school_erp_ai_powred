import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { and, asc, eq, gte, inArray } from "drizzle-orm";
import { LookupsService } from "../../common/lookups.service";
import { stageForGradeName } from "../../common/stages";
import { addDays, newId, todayIn } from "../../common/util";
import { DB, type Db } from "../../database/db";
import { aiInbox, attendanceEntries, hpcCompetencies, hpcObservations, schools } from "../../database/schema";
import { APP_CONFIG } from "../auth/auth.service";
import type { AppConfig } from "../../config";
import { AiDataService } from "./ai-data.service";
import { type AttendanceFinding, detectAttendancePatterns } from "./analytics";

export interface SectionCoverage {
  sectionId: string; label: string; stage: string; term: string; learners: number;
  learnersWithNoEvidence: { id: string; name: string }[];
  gaps: { competencyId: string; code: string; domain: string; text: string; missing: number; names: string[] }[];
}

/**
 * The two "weekly nudge" features. They only read records and write an internal alert to the class teacher,
 * so they need no approval. They can be run by the principal, or by the scheduler on Mondays (AI_SCHEDULER=true).
 */
@Injectable()
export class AiAlertsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger("AiAlerts");
  private timer?: NodeJS.Timeout;
  constructor(@Inject(DB) private readonly db: Db, @Inject(APP_CONFIG) private readonly config: AppConfig, private readonly lookups: LookupsService, private readonly data: AiDataService) {}

  onModuleInit() {
    if (!this.config.aiScheduler) return;
    this.timer = setInterval(() => { this.weekly().catch((e) => this.log.warn(`Weekly AI alerts failed: ${e instanceof Error ? e.message : e}`)); }, 6 * 60 * 60 * 1000);
    this.timer.unref?.();
    this.log.log("Weekly coverage nudges and attendance alerts are scheduled (Mondays).");
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async weekly() {
    const today = todayIn();
    if (new Date(today + "T00:00:00Z").getUTCDay() !== 1) return;
    for (const s of await this.db.select({ id: schools.id }).from(schools).where(eq(schools.status, "ACTIVE"))) {
      await this.runCoverage(s.id); await this.runAttendance(s.id);
    }
  }

  /** Which learners and competencies still have no evidence this term (HPC-W-08, as a message instead of a screen). */
  async coverage(schoolId: string, sectionId: string, term: string): Promise<SectionCoverage | undefined> {
    const lk = await this.lookups.load(schoolId);
    const sec = lk.section.get(sectionId);
    if (!sec) return undefined;
    const stage = stageForGradeName(lk.grade.get(sec.gradeId)?.name ?? "");
    const roster = await this.data.roster(schoolId, sectionId);
    const comps = await this.db.select().from(hpcCompetencies).where(and(eq(hpcCompetencies.schoolId, schoolId), eq(hpcCompetencies.stage, stage))).orderBy(asc(hpcCompetencies.position));
    const obs = roster.length ? await this.db.select({ s: hpcObservations.studentId, c: hpcObservations.competencyId }).from(hpcObservations)
      .where(and(eq(hpcObservations.schoolId, schoolId), eq(hpcObservations.term, term), inArray(hpcObservations.studentId, roster.map((r) => r.id)))) : [];
    const seen = new Set(obs.map((o) => `${o.s}|${o.c}`));
    const withAny = new Set(obs.map((o) => o.s));
    return {
      sectionId, label: lk.label(sectionId), stage, term, learners: roster.length,
      learnersWithNoEvidence: roster.filter((r) => !withAny.has(r.id)),
      gaps: comps.map((c) => {
        const miss = roster.filter((r) => !seen.has(`${r.id}|${c.id}`));
        return { competencyId: c.id, code: c.code, domain: c.domain, text: c.text, missing: miss.length, names: miss.map((m) => m.name) };
      }).filter((g) => g.missing > 0).sort((a, b) => b.missing - a.missing),
    };
  }

  coverageMessage(c: SectionCoverage): string {
    const lines: string[] = [];
    if (c.learnersWithNoEvidence.length) {
      const names = c.learnersWithNoEvidence.slice(0, 8).map((l) => l.name).join(", ");
      lines.push(`${c.learnersWithNoEvidence.length} of ${c.learners} children have no evidence at all for ${c.term}: ${names}${c.learnersWithNoEvidence.length > 8 ? " and others" : ""}.`);
    }
    const top = c.gaps.slice(0, 3);
    if (top.length) lines.push(`Competencies with the most gaps: ${top.map((g) => `${g.code} (${g.missing} children)`).join("; ")}.`);
    lines.push("A 30 second observation from your phone is enough. Open Progress Cards, then Observations.");
    return lines.join("\n");
  }

  private async put(schoolId: string, userId: string, kind: "COVERAGE_NUDGE" | "ATTENDANCE_ALERT", title: string, body: string, link: string) {
    const day = todayIn();
    const [dupe] = await this.db.select({ id: aiInbox.id }).from(aiInbox).where(and(eq(aiInbox.userId, userId), eq(aiInbox.kind, kind), eq(aiInbox.day, day), eq(aiInbox.title, title))).limit(1);
    if (dupe) return false;
    await this.db.insert(aiInbox).values({ id: newId("inb"), schoolId, userId, kind, title, body, link, day });
    return true;
  }

  /** One message per class teacher listing children and competencies without evidence. */
  async runCoverage(schoolId: string, term?: string) {
    const t = term ?? (await this.data.currentTerm(schoolId));
    const teachers = await this.data.classTeachers(schoolId);
    let sent = 0, skipped = 0;
    for (const [sectionId, staffId] of teachers) {
      const c = await this.coverage(schoolId, sectionId, t);
      const userId = await this.data.userIdOfStaff(schoolId, staffId);
      if (!c || !userId || !c.learners || (!c.learnersWithNoEvidence.length && !c.gaps.length)) { skipped++; continue; }
      (await this.put(schoolId, userId, "COVERAGE_NUDGE", `${c.label}: evidence gaps for ${t}`, this.coverageMessage(c), "/hpc")) ? sent++ : skipped++;
    }
    return { term: t, sent, skipped };
  }

  /** Patterns for each learner of a section, from the last 60 days of registers. */
  async attendanceFindings(schoolId: string, sectionId: string): Promise<{ studentId: string; name: string; findings: AttendanceFinding[] }[]> {
    const roster = await this.data.roster(schoolId, sectionId);
    if (!roster.length) return [];
    const since = addDays(todayIn(), -60);
    const rows = await this.db.select({ s: attendanceEntries.studentId, date: attendanceEntries.date, mark: attendanceEntries.mark }).from(attendanceEntries)
      .where(and(eq(attendanceEntries.schoolId, schoolId), eq(attendanceEntries.sectionId, sectionId), gte(attendanceEntries.date, since), inArray(attendanceEntries.studentId, roster.map((r) => r.id))));
    const by = new Map<string, { date: string; mark: "P" | "A" | "L" | "H" }[]>();
    for (const r of rows) (by.get(r.s) ?? by.set(r.s, []).get(r.s)!).push({ date: r.date, mark: r.mark });
    return roster.map((r) => ({ studentId: r.id, name: r.name, findings: detectAttendancePatterns(by.get(r.id) ?? []) })).filter((x) => x.findings.length);
  }

  async runAttendance(schoolId: string) {
    const lk = await this.lookups.load(schoolId);
    const teachers = await this.data.classTeachers(schoolId);
    let sent = 0, skipped = 0;
    for (const [sectionId, staffId] of teachers) {
      const found = await this.attendanceFindings(schoolId, sectionId);
      const userId = await this.data.userIdOfStaff(schoolId, staffId);
      if (!found.length || !userId) { skipped++; continue; }
      const body = found.slice(0, 10).map((f) => `${f.name}: ${f.findings.map((x) => x.detail).join("; ")}`).join("\n") + (found.length > 10 ? `\n…and ${found.length - 10} more.` : "");
      (await this.put(schoolId, userId, "ATTENDANCE_ALERT", `${lk.label(sectionId)}: attendance patterns to look at`, body + "\nPlease check in with the family. These are patterns in the register, not reasons.", "/attendance")) ? sent++ : skipped++;
    }
    return { sent, skipped };
  }
}
