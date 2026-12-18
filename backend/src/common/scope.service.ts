import { Inject, Injectable } from "@nestjs/common";
import { and, eq, inArray } from "drizzle-orm";
import { DB, type Db } from "../database/db";
import { enrollments, teachingAssignments } from "../database/schema";
import type { RequestCtx } from "./context";
import { forbidden } from "./errors";
import { FreshService } from "./fresh.service";

/**
 * Record-level access (which students/sections a caller may touch).
 *
 *   SCHOOL_ADMIN, PRINCIPAL, ACCOUNTANT, STAFF → whole school
 *   TEACHER  → sections with an ACTIVE teaching assignment (SRS proposal, G09/Q4)
 *   PARENT   → linked children (SD-033);  STUDENT → self
 *
 * `null` means "no restriction".
 */
@Injectable()
export class ScopeService {
  constructor(@Inject(DB) private readonly db: Db, private readonly fresh: FreshService) {}

  isFamily(ctx: RequestCtx) { return ctx.role === "PARENT" || ctx.role === "STUDENT"; }

  /** Sections the caller is limited to, or null for the whole school. */
  async sectionIds(ctx: RequestCtx): Promise<string[] | null> {
    if (ctx.role !== "TEACHER" && !this.isFamily(ctx)) return null;
    return this.fresh.get(`sections:${ctx.schoolId}:${ctx.role}:${ctx.staffId ?? ""}:${ctx.studentIds.join()}`, 20_000, () => this.readSectionIds(ctx));
  }

  private async readSectionIds(ctx: RequestCtx): Promise<string[] | null> {
    if (ctx.role === "TEACHER") {
      if (!ctx.staffId) return [];
      const rows = await this.db.selectDistinct({ id: teachingAssignments.sectionId }).from(teachingAssignments)
        .where(and(eq(teachingAssignments.schoolId, ctx.schoolId), eq(teachingAssignments.staffId, ctx.staffId), eq(teachingAssignments.status, "ACTIVE")));
      return rows.map((r) => r.id);
    }
    if (this.isFamily(ctx)) {
      if (!ctx.studentIds.length) return [];
      const rows = await this.db.selectDistinct({ id: enrollments.sectionId }).from(enrollments)
        .where(and(eq(enrollments.schoolId, ctx.schoolId), inArray(enrollments.studentId, ctx.studentIds), eq(enrollments.status, "ACTIVE")));
      return rows.map((r) => r.id);
    }
    return null;
  }

  /** Students the caller is limited to (family roles), or null. Teachers are limited by section instead. */
  studentIds(ctx: RequestCtx): string[] | null {
    return this.isFamily(ctx) ? ctx.studentIds : null;
  }

  async assertStudent(ctx: RequestCtx, studentId: string) {
    if (this.isFamily(ctx)) {
      if (!ctx.studentIds.includes(studentId)) throw forbidden("You can only view your own records");
      return;
    }
    const secs = await this.sectionIds(ctx);
    if (secs === null) return;
    const [e] = await this.db.select({ id: enrollments.id }).from(enrollments)
      .where(and(eq(enrollments.studentId, studentId), eq(enrollments.status, "ACTIVE"), inArray(enrollments.sectionId, secs.length ? secs : ["-"]))).limit(1);
    if (!e) throw forbidden("This student is not in one of your sections");
  }

  async assertSection(ctx: RequestCtx, sectionId: string) {
    const secs = await this.sectionIds(ctx);
    if (secs !== null && !secs.includes(sectionId)) throw forbidden("This section is not assigned to you");
  }

  /** TEACHER may only write for a (section, subject) they teach; class teachers may write for any subject in their section. */
  async assertTeaches(ctx: RequestCtx, sectionId: string, subjectId: string) {
    if (ctx.role !== "TEACHER") return;
    const rows = await this.db.select({ r: teachingAssignments.responsibility, s: teachingAssignments.subjectId }).from(teachingAssignments)
      .where(and(eq(teachingAssignments.schoolId, ctx.schoolId), eq(teachingAssignments.staffId, ctx.staffId ?? "-"),
        eq(teachingAssignments.sectionId, sectionId), eq(teachingAssignments.status, "ACTIVE")));
    if (!rows.some((x) => x.r === "CLASS_TEACHER" || x.s === subjectId)) throw forbidden("You do not teach this subject in this section");
  }
}
