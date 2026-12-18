import { Body, Controller, Get, Inject, Param, Put } from "@nestjs/common";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { AuditService } from "../../common/audit.service";
import { Ctx, type RequestCtx, RequirePermission } from "../../common/context";
import { badRequest, conflict, notFound, ZodPipe } from "../../common/errors";
import { LookupsService } from "../../common/lookups.service";
import { ScopeService } from "../../common/scope.service";
import { newId } from "../../common/util";
import { zId } from "../../common/validation";
import { DB, type Db } from "../../database/db";
import { timetableSlots } from "../../database/schema";

const SlotBody = z.object({ subjectId: zId, staffId: zId.nullable().optional() }).strict();

@Controller("timetable")
export class TimetableController {
  constructor(@Inject(DB) private readonly db: Db, private readonly audit: AuditService, private readonly scope: ScopeService, private readonly lookups: LookupsService) {}

  @RequirePermission("timetable:read")
  @Get("sections/:sectionId")
  async forSection(@Ctx() ctx: RequestCtx, @Param("sectionId") sectionId: string) {
    // Families see only their own children's sections; staff may view any section's timetable.
    if (this.scope.isFamily(ctx)) await this.scope.assertSection(ctx, sectionId);
    const [lk, rows] = await Promise.all([
      this.lookups.load(ctx.schoolId),
      this.db.select().from(timetableSlots).where(and(eq(timetableSlots.schoolId, ctx.schoolId), eq(timetableSlots.sectionId, sectionId))).orderBy(asc(timetableSlots.day), asc(timetableSlots.period)),
    ]);
    return rows.map((t) => ({
      sectionId: t.sectionId, day: t.day, period: t.period, subjectId: t.subjectId, staffId: t.staffId ?? "",
      subject: lk.subject.get(t.subjectId)?.name ?? "", code: lk.subject.get(t.subjectId)?.code ?? "", teacher: t.staffId ? lk.staffName.get(t.staffId) ?? "—" : "—",
    }));
  }

  @RequirePermission("timetable:read")
  @Get("staff/:staffId")
  async forStaff(@Ctx() ctx: RequestCtx, @Param("staffId") staffId: string) {
    const lk = await this.lookups.load(ctx.schoolId);
    if (!lk.staffName.has(staffId)) throw notFound("Staff");
    const rows = await this.db.select().from(timetableSlots).where(and(eq(timetableSlots.schoolId, ctx.schoolId), eq(timetableSlots.staffId, staffId))).orderBy(asc(timetableSlots.day), asc(timetableSlots.period));
    // `teacher` carries the section label in the by-teacher view (frontend contract).
    return rows.map((t) => ({
      sectionId: t.sectionId, day: t.day, period: t.period, subjectId: t.subjectId, staffId: t.staffId ?? "",
      subject: lk.subject.get(t.subjectId)?.name ?? "", code: lk.subject.get(t.subjectId)?.code ?? "", teacher: lk.label(t.sectionId),
    }));
  }

  /** Sets one period (edit or substitution). Rejects double-booking a teacher in the same period. */
  @RequirePermission("timetable:write")
  @Put("sections/:sectionId/:day/:period")
  async setSlot(@Ctx() ctx: RequestCtx, @Param("sectionId") sectionId: string, @Param("day") dayS: string, @Param("period") periodS: string, @Body(new ZodPipe(SlotBody)) b: z.infer<typeof SlotBody>) {
    const day = Number(dayS), period = Number(periodS);
    if (!Number.isInteger(day) || day < 0 || day > 6 || !Number.isInteger(period) || period < 0 || period > 11) throw badRequest("Invalid day or period");
    const lk = await this.lookups.load(ctx.schoolId);
    if (!lk.section.has(sectionId)) throw notFound("Section");
    if (!lk.subject.has(b.subjectId)) throw notFound("Subject");
    if (b.staffId) {
      const [clash] = await this.db.select({ sectionId: timetableSlots.sectionId }).from(timetableSlots)
        .where(and(eq(timetableSlots.staffId, b.staffId), eq(timetableSlots.day, day), eq(timetableSlots.period, period), sql`${timetableSlots.sectionId} <> ${sectionId}`));
      if (clash) throw conflict(`${lk.staffName.get(b.staffId) ?? "This teacher"} already teaches ${lk.label(clash.sectionId)} in this period`);
    }
    return this.db.transaction(async (tx) => {
      const [t] = await tx.insert(timetableSlots).values({ id: newId("tt"), schoolId: ctx.schoolId, sectionId, day, period, subjectId: b.subjectId, staffId: b.staffId ?? null })
        .onConflictDoUpdate({ target: [timetableSlots.sectionId, timetableSlots.day, timetableSlots.period], set: { subjectId: b.subjectId, staffId: b.staffId ?? null } }).returning();
      await this.audit.record(tx, ctx, "UPDATE", "timetable", `${sectionId}:${day}:${period}`, `Set ${lk.label(sectionId)} day ${day} period ${period} to ${b.subjectId}`);
      return { sectionId: t.sectionId, day: t.day, period: t.period, subjectId: t.subjectId, staffId: t.staffId ?? "" };
    });
  }
}
