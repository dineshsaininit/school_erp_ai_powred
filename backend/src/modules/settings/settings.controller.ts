/**
 * Settings, master data, live role matrix, and the public admissions portal (SRS v2.1 §8, §10, P0-04..07).
 */
import { randomBytes } from "node:crypto";
import { Body, Controller, Delete, Get, Inject, Param, Post, Put, Req } from "@nestjs/common";
import type { Request } from "express";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { AuditService } from "../../common/audit.service";
import { Ctx, Public, type RequestCtx, RequirePermission } from "../../common/context";
import { badRequest, notFound, ZodPipe } from "../../common/errors";
import { CountersService } from "../../common/counters.service";
import { limitPublic, RateLimiter } from "../../common/rate-limit";
import { PERMISSIONS, ROLE_PERMISSIONS } from "../../common/permissions";
import { screeningAllowed, stageForGradeName } from "../../common/stages";
import { newId, todayIn } from "../../common/util";
import { zDate, zName } from "../../common/validation";
import { DB, type Db } from "../../database/db";
import { admissions, masterDataValues, schoolProfile, schools } from "../../database/schema";
import { isPlaceholder } from "../documents/documents.controller";

const Profile = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  /** Each field is optional and may be left blank until the school has it; a value that is given must be valid. */
  udiseCode: z.string().trim().regex(/^(\d{11})?$/, "UDISE code must be 11 digits").optional(),
  affiliationNo: z.string().trim().regex(/^(\d{6,10})?$/, "Affiliation number must be 6-10 digits").optional(),
  address: z.string().trim().max(300).refine((v) => !v || v.length >= 10, "Address is too short").optional(),
  dpoContact: z.string().trim().max(200).optional(),
  bankAccountName: z.string().trim().max(120).optional(), bankName: z.string().trim().max(80).optional(), bankBranch: z.string().trim().max(80).optional(),
  bankAccountNo: z.string().trim().regex(/^(\d{9,18})?$/, "Account number must be 9 to 18 digits").optional(),
  bankIfsc: z.string().trim().toUpperCase().regex(/^([A-Z]{4}0[A-Z0-9]{6})?$/, "IFSC must look like SBIN0001234").optional(),
  upiId: z.string().trim().regex(/^([\w.-]{2,64}@[A-Za-z][\w.-]{1,30})?$/, "UPI ID must look like name@bank").optional(),
  staffWardPercent: z.number().int().min(0).max(100).optional(),
  autoFeeReminders: z.boolean().optional(), feeReminderDays: z.number().int().min(1).max(60).optional(),
}).strict();
const Master = z.object({ value: z.string().trim().min(1).max(80) }).strict();
const TYPE = z.string().regex(/^[a-z_]{2,30}$/);
const Apply = z.object({
  applicantName: zName, gradeApplied: z.string().trim().min(1).max(40), guardianName: zName,
  phone: z.string().trim().regex(/^[+0-9 ()-]{7,20}$/, "must be a phone number"), email: z.string().trim().email().max(150).optional(),
  dateOfBirth: zDate.optional(), ageProof: z.string().trim().max(100).optional(), route: z.enum(["GENERAL", "RTE"]).default("GENERAL"),
  note: z.string().trim().max(500).optional(),
}).strict(); // no Aadhaar field exists: an Aadhaar number can never be a condition of applying (RTE s.14)

@Controller()
export class SettingsController {
  private readonly limiter = new RateLimiter();
  constructor(@Inject(DB) private readonly db: Db, private readonly audit: AuditService, private readonly counters: CountersService) {}

  // The school's name and address appear on certificates and ID cards, so every signed-in role may read them.
  @RequirePermission("academics:read")
  @Get("settings/school")
  async school(@Ctx() ctx: RequestCtx) {
    const [[s], [p]] = await Promise.all([
      this.db.select().from(schools).where(eq(schools.id, ctx.schoolId)),
      this.db.select().from(schoolProfile).where(eq(schoolProfile.schoolId, ctx.schoolId)),
    ]);
    const complete = !!p && !isPlaceholder(p.udiseCode) && !isPlaceholder(p.affiliationNo) && !isPlaceholder(p.address);
    return { name: s.name, code: s.code, udiseCode: p?.udiseCode ?? "", affiliationNo: p?.affiliationNo ?? "", address: p?.address ?? "", dpoContact: p?.dpoContact ?? "", identityComplete: complete,
      bankAccountName: p?.bankAccountName ?? "", bankName: p?.bankName ?? "", bankBranch: p?.bankBranch ?? "", bankAccountNo: p?.bankAccountNo ?? "", bankIfsc: p?.bankIfsc ?? "", upiId: p?.upiId ?? "",
      staffWardPercent: p?.staffWardPercent ?? 35, autoFeeReminders: p?.autoFeeReminders ?? false, feeReminderDays: p?.feeReminderDays ?? 7 };
  }

  @RequirePermission("settings:write")
  @Put("settings/school")
  async saveSchool(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(Profile)) b: z.infer<typeof Profile>) {
    const { name, ...profile } = b;
    await this.db.transaction(async (tx) => {
      if (name) await tx.update(schools).set({ name }).where(eq(schools.id, ctx.schoolId));
      const set = Object.fromEntries(Object.entries(profile).filter(([, v]) => v !== undefined));
      if (Object.keys(set).length) {
        await tx.insert(schoolProfile).values({ schoolId: ctx.schoolId, ...set }).onConflictDoUpdate({ target: schoolProfile.schoolId, set: { ...set, updatedAt: new Date() } });
      }
      await this.audit.record(tx, ctx, "UPDATE", "school_profile", ctx.schoolId, `Updated school identity (${[name && "name", ...Object.keys(set)].filter(Boolean).join(", ") || "no changes"})`);
    });
    return this.school(ctx);
  }

  @RequirePermission("masters:read")
  @Get("settings/masters/:type")
  async masters(@Ctx() ctx: RequestCtx, @Param("type") type: string) {
    const rows = await this.db.select().from(masterDataValues).where(and(eq(masterDataValues.schoolId, ctx.schoolId), eq(masterDataValues.type, type))).orderBy(asc(masterDataValues.value));
    return rows.map((r) => ({ id: r.id, value: r.value }));
  }

  @RequirePermission("masters:write")
  @Post("settings/masters/:type")
  async addMaster(@Ctx() ctx: RequestCtx, @Param("type") type: string, @Body(new ZodPipe(Master)) b: z.infer<typeof Master>) {
    if (!TYPE.safeParse(type).success) throw badRequest("Invalid master data type");
    return this.db.transaction(async (tx) => {
      const [m] = await tx.insert(masterDataValues).values({ id: newId("md"), schoolId: ctx.schoolId, type, value: b.value }).returning();
      await this.audit.record(tx, ctx, "CREATE", "master_data", m.id, `Added ${type} value`);
      return { id: m.id, value: m.value };
    });
  }

  @RequirePermission("masters:write")
  @Delete("settings/masters/:type/:id")
  async delMaster(@Ctx() ctx: RequestCtx, @Param("type") type: string, @Param("id") id: string) {
    const r = await this.db.delete(masterDataValues).where(and(eq(masterDataValues.id, id), eq(masterDataValues.schoolId, ctx.schoolId), eq(masterDataValues.type, type))).returning({ id: masterDataValues.id });
    if (!r.length) throw notFound("Value");
    await this.audit.record(this.db, ctx, "ARCHIVE", "master_data", id, `Removed ${type} value`);
    return { ok: true };
  }

  /** The live permission matrix, replacing the static one the UI used to draw. */
  @RequirePermission("settings:read")
  @Get("settings/roles")
  roles() {
    return { permissions: PERMISSIONS, roles: Object.fromEntries(Object.entries(ROLE_PERMISSIONS).map(([r, s]) => [r, [...s]])) };
  }

  /* ----- public admissions portal ----- */
  @Public()
  @Post("public/applications")
  async apply(@Req() req: Request, @Body(new ZodPipe(Apply)) b: z.infer<typeof Apply>) {
    // Spam guard: a few enquiries per visitor per hour, and an overall daily cap.
    limitPublic(this.limiter, req, "apply", [5, 3_600_000], [200, 86_400_000], "Too many enquiries right now. Please try again later or call the school office.");
    const [s] = await this.db.select({ id: schools.id }).from(schools).limit(1);
    if (!s) throw notFound("School");
    return this.db.transaction(async (tx) => {
      const n = await this.counters.next(tx, s.id, "application");
      // The random part makes references impossible to guess, so nobody can look up other families' applications.
      const referenceNo = `APP-${new Date().getFullYear()}-${String(n).padStart(5, "0")}-${randomBytes(4).toString("hex").toUpperCase()}`;
      const [a] = await tx.insert(admissions).values({
        id: newId("adm"), schoolId: s.id, applicantName: b.applicantName, gradeApplied: b.gradeApplied, guardianName: b.guardianName, phone: b.phone,
        email: b.email ?? null, dateOfBirth: b.dateOfBirth ?? null, ageProof: b.ageProof ?? null, route: b.route,
        stage: "APPLICATION", source: "WEBSITE", createdAt: todayIn(), referenceNo, note: b.note || null,
      }).returning();
      return {
        referenceNo, stage: a.stage,
        // Missing age proof never rejects an application; it follows the exception path (RTE).
        ageProofStatus: b.ageProof ? "PROVIDED" : b.route === "RTE" ? "EXCEPTION_PATH" : "PENDING",
        screeningScoreAllowed: screeningAllowed(stageForGradeName(b.gradeApplied)),
      };
    });
  }

  /** Public status check by reference. Shows only the stage: no child's name, class or dates (handoff P0-03). */
  @Public()
  @Get("public/applications/:ref")
  async status(@Req() req: Request, @Param("ref") ref: string) {
    limitPublic(this.limiter, req, "status", [30, 3_600_000], [2_000, 86_400_000], "Too many look-ups. Please try again later.");
    const [a] = await this.db.select({ referenceNo: admissions.referenceNo, stage: admissions.stage }).from(admissions).where(eq(admissions.referenceNo, ref.slice(0, 40)));
    if (!a) throw notFound("Application");
    return { referenceNo: a.referenceNo, stage: a.stage };
  }
}
