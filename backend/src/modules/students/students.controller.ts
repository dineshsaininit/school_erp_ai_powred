import { Body, Controller, Get, Inject, Param, Patch, Post, Query, Res, StreamableFile } from "@nestjs/common";
import type { Response } from "express";
import { and, asc, eq, ilike, or } from "drizzle-orm";
import { z } from "zod";
import { AuditService } from "../../common/audit.service";
import { Ctx, type RequestCtx, RequirePermission } from "../../common/context";
import { notFound, ZodPipe } from "../../common/errors";
import { ScopeService } from "../../common/scope.service";
import { clean, compact, zDate, zId, zLifecycle, zName, zOpt, zPage } from "../../common/validation";
import { DB, type Db } from "../../database/db";
import { enrollments, guardians, studentGuardians } from "../../database/schema";
import { enrollmentOut, StudentsService } from "./students.service";

const zRel = z.enum(["MOTHER", "FATHER", "GUARDIAN", "OTHER"]);
const zPhone = z.string().trim().regex(/^[+0-9 ()-]{7,20}$/, "must be a phone number");
/** Full Aadhaar numbers go through records.controller.ts (encrypted); here only the last 4 digits. */
const zAadhaar4 = z.string().trim().regex(/^[0-9]{4}$/, "must be the last 4 digits of the Aadhaar number");
const zText = (max: number) => z.string().trim().max(max).nullable().optional();

const zStudentExtra = {
  caste: zText(80), casteCategory: zText(40), previousSchool: zText(200), isStaffWard: z.boolean().optional(),
  grNumber: z.string().trim().regex(/^[A-Za-z0-9/_-]{1,30}$/, "General Register number may contain letters, digits, / _ -").nullable().optional(),
  penNumber: z.string().trim().regex(/^\d{11}$/, "PEN must be 11 digits").nullable().optional(),
  studentIdNumber: z.string().trim().min(1).max(30).nullable().optional(), nationality: z.string().trim().min(2).max(40).nullable().optional(), motherTongue: z.string().trim().min(2).max(40).nullable().optional(),
};

const ListQuery = z.object({
  q: zOpt(z.string().max(100)), gradeId: zOpt(zId), sectionId: zOpt(zId), status: zOpt(zLifecycle), ...zPage,
});
const Create = z.object({
  fullName: zName,
  admissionNumber: z.string().trim().regex(/^[A-Za-z0-9/_-]{1,40}$/, "may contain letters, digits, / _ -"),
  dateOfBirth: z.union([zDate, z.literal("")]).optional(),
  gender: z.enum(["M", "F"]),
  sectionId: zId,
  guardianName: zName,
  guardianPhone: zPhone,
  relationship: zRel,
  ...zStudentExtra,
}).strict();
const Patch_ = z.object({
  fullName: zName.optional(), dateOfBirth: zDate.nullable().optional(), gender: z.enum(["M", "F"]).optional(),
  bloodGroup: z.string().trim().max(5).nullable().optional(), address: z.string().trim().max(300).nullable().optional(),
  city: z.string().trim().max(80).nullable().optional(), status: zLifecycle.optional(),
  placeOfBirth: zText(80), ...zStudentExtra, motherName: zText(80), aadhaarLast4: zAadhaar4.nullable().optional(), remarks: zText(1000),
}).strict();
const AddGuardian = z.object({
  guardianId: zId.optional(), fullName: zName.optional(), phone: zPhone.optional(), email: z.string().trim().email().max(200).optional(),
  occupation: z.string().trim().max(80).optional(), relationship: zRel, isPrimary: z.boolean().optional(),
  altPhone: zPhone.optional(), qualification: z.string().trim().max(80).optional(), aadhaarLast4: zAadhaar4.optional(),
}).strict();
const PatchGuardianLink = z.object({ relationship: zRel.optional(), isPrimary: z.boolean().optional(), status: zLifecycle.optional() }).strict();
const Enroll = z.object({ sectionId: zId, startDate: zDate.optional() }).strict();
const CloseEnrollment = z.object({ status: z.enum(["COMPLETED", "WITHDRAWN"]), endDate: zDate.optional() }).strict();
const GuardianQuery = z.object({ q: zOpt(z.string().max(100)) });
const GuardianPatch = z.object({
  fullName: zName.optional(), phone: zPhone.nullable().optional(), email: z.string().trim().email().max(200).nullable().optional(), occupation: z.string().trim().max(80).nullable().optional(),
  altPhone: zPhone.nullable().optional(), qualification: zText(80), aadhaarLast4: zAadhaar4.nullable().optional(), status: zLifecycle.optional(),
}).strict();

/** Photos are fetched by <img> tags; allow the frontend's origin to embed them and let the browser cache them briefly. */
function sendPhoto(res: Response, p: { mimeType: string; data: Buffer } | null) {
  if (!p) throw notFound("Photo");
  res.setHeader("Content-Type", p.mimeType);
  res.setHeader("Cache-Control", "private, max-age=3600");
  res.setHeader("Cross-Origin-Resource-Policy", "same-site");
  return new StreamableFile(p.data);
}

@Controller()
export class StudentsController {
  constructor(private readonly svc: StudentsService, private readonly scope: ScopeService, private readonly audit: AuditService, @Inject(DB) private readonly db: Db) {}

  @RequirePermission("students:read")
  @Get("students")
  list(@Ctx() ctx: RequestCtx, @Query(new ZodPipe(ListQuery)) q: z.infer<typeof ListQuery>) {
    return this.svc.list(ctx, q);
  }

  @RequirePermission("students:write")
  @Post("students")
  create(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(Create)) b: z.infer<typeof Create>) {
    return this.svc.create(ctx, b);
  }

  @RequirePermission("students:read")
  @Get("students/:id/profile")
  profile(@Ctx() ctx: RequestCtx, @Param("id") id: string) {
    return this.svc.profile(ctx, id);
  }

  @RequirePermission("students:read")
  @Get("students/:id")
  async get(@Ctx() ctx: RequestCtx, @Param("id") id: string) {
    await this.scope.assertStudent(ctx, id);
    return this.svc.row(ctx.schoolId, id);
  }

  @RequirePermission("students:read")
  @Get("students/:id/photo")
  async photo(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Res({ passthrough: true }) res: Response) {
    await this.scope.assertStudent(ctx, id);
    return sendPhoto(res, await this.svc.photo(ctx.schoolId, "STUDENT", id));
  }

  /** A guardian's photo, visible to whoever may see the student the guardian is linked to. */
  @RequirePermission("students:read")
  @Get("students/:id/guardians/:guardianId/photo")
  async guardianPhoto(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Param("guardianId") gid: string, @Res({ passthrough: true }) res: Response) {
    await this.scope.assertStudent(ctx, id);
    const [link] = await this.db.select({ g: studentGuardians.guardianId }).from(studentGuardians)
      .where(and(eq(studentGuardians.schoolId, ctx.schoolId), eq(studentGuardians.studentId, id), eq(studentGuardians.guardianId, gid)));
    if (!link) throw notFound("Photo");
    return sendPhoto(res, await this.svc.photo(ctx.schoolId, "GUARDIAN", gid));
  }

  @RequirePermission("students:write")
  @Patch("students/:id")
  update(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(Patch_)) b: z.infer<typeof Patch_>) {
    return this.svc.update(ctx, id, b);
  }

  @RequirePermission("students:read")
  @Get("students/:id/enrollments")
  async enrollments(@Ctx() ctx: RequestCtx, @Param("id") id: string) {
    await this.scope.assertStudent(ctx, id);
    const rows = await this.db.select().from(enrollments).where(and(eq(enrollments.studentId, id), eq(enrollments.schoolId, ctx.schoolId))).orderBy(asc(enrollments.startDate));
    return rows.map(enrollmentOut);
  }

  @RequirePermission("students:read")
  @Get("students/:id/enrollment")
  async enrollment(@Ctx() ctx: RequestCtx, @Param("id") id: string) {
    await this.scope.assertStudent(ctx, id);
    const [e] = await this.db.select().from(enrollments).where(and(eq(enrollments.studentId, id), eq(enrollments.schoolId, ctx.schoolId), eq(enrollments.status, "ACTIVE")));
    if (!e) throw notFound("Active enrollment");
    return enrollmentOut(e);
  }

  @RequirePermission("enrollments:write")
  @Post("students/:id/enrollments")
  enroll(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(Enroll)) b: z.infer<typeof Enroll>) {
    return this.svc.enroll(ctx, id, b.sectionId, b.startDate);
  }

  @RequirePermission("enrollments:write")
  @Patch("students/:id/enrollments/:enrollmentId")
  close(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Param("enrollmentId") eid: string, @Body(new ZodPipe(CloseEnrollment)) b: z.infer<typeof CloseEnrollment>) {
    return this.svc.closeEnrollment(ctx, id, eid, b.status, b.endDate);
  }

  @RequirePermission("guardians:write")
  @Post("students/:id/guardians")
  addGuardian(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(AddGuardian)) b: z.infer<typeof AddGuardian>) {
    return this.svc.addGuardian(ctx, id, b);
  }

  @RequirePermission("guardians:write")
  @Patch("students/:id/guardians/:guardianId")
  patchLink(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Param("guardianId") gid: string, @Body(new ZodPipe(PatchGuardianLink)) b: z.infer<typeof PatchGuardianLink>) {
    return this.svc.patchGuardianLink(ctx, id, gid, b);
  }

  /* ----- guardians ----- */
  @RequirePermission("guardians:read")
  @Get("guardians")
  async guardians(@Ctx() ctx: RequestCtx, @Query(new ZodPipe(GuardianQuery)) q: z.infer<typeof GuardianQuery>) {
    const like = q.q ? `%${q.q.replace(/[%_]/g, "")}%` : undefined;
    const rows = await this.db.select().from(guardians)
      .where(and(eq(guardians.schoolId, ctx.schoolId), like ? or(ilike(guardians.fullName, like), ilike(guardians.phone, like)) : undefined))
      .orderBy(asc(guardians.fullName)).limit(200);
    return rows.map((g) => compact(clean(g)));
  }

  @RequirePermission("guardians:read")
  @Get("guardians/:id")
  async guardian(@Ctx() ctx: RequestCtx, @Param("id") id: string) {
    const [g] = await this.db.select().from(guardians).where(and(eq(guardians.id, id), eq(guardians.schoolId, ctx.schoolId)));
    if (!g) throw notFound("Guardian");
    return compact(clean(g));
  }

  @RequirePermission("guardians:write")
  @Patch("guardians/:id")
  async patchGuardian(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(GuardianPatch)) b: z.infer<typeof GuardianPatch>) {
    return this.db.transaction(async (tx) => {
      const [g] = await tx.update(guardians).set(b).where(and(eq(guardians.id, id), eq(guardians.schoolId, ctx.schoolId))).returning();
      if (!g) throw notFound("Guardian");
      await this.audit.record(tx, ctx, b.status === "INACTIVE" ? "ARCHIVE" : "UPDATE", "guardian", id, `Updated guardian ${id}`);
      return compact(clean(g));
    });
  }
}
