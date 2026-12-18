/** Admission papers, photos and full Aadhaar numbers of students and their parents (office only). */
import { Body, Controller, Delete, Get, Inject, Param, Post, Put, Res, StreamableFile } from "@nestjs/common";
import { and, asc, eq } from "drizzle-orm";
import type { Response } from "express";
import { z } from "zod";
import { decryptAadhaar, encryptAadhaar, validAadhaar } from "../../common/aadhaar";
import { AuditService } from "../../common/audit.service";
import { Ctx, type RequestCtx, RequirePermission } from "../../common/context";
import { badRequest, conflict, notFound, ZodPipe } from "../../common/errors";
import { newId } from "../../common/util";
import type { AppConfig } from "../../config";
import { DB, type Db } from "../../database/db";
import { enrollments, grades, guardians, photos, studentDocuments, studentGuardians, students } from "../../database/schema";
import { APP_CONFIG } from "../auth/auth.service";

/** The client's list (18 Dec 2026). "required" only marks what is still missing; it never blocks an admission. */
const KINDS = [
  { kind: "BIRTH_CERTIFICATE", label: "Birth certificate (original)", required: true, from1st: false },
  { kind: "STUDENT_AADHAAR", label: "Student's Aadhaar card", required: true, from1st: false },
  { kind: "PARENT_AADHAAR", label: "Aadhaar card of one parent", required: true, from1st: false },
  { kind: "PARENT2_AADHAAR", label: "Aadhaar card of the other parent", required: false, from1st: false },
  { kind: "CASTE_CERTIFICATE", label: "Caste certificate", required: false, from1st: false },
  { kind: "CASTE_VALIDITY", label: "Caste validity certificate", required: false, from1st: false },
  { kind: "LEAVING_CERTIFICATE", label: "Leaving certificate of the previous school", required: true, from1st: true },
  { kind: "MARK_LIST", label: "Last year's mark list", required: true, from1st: true },
];
const TYPES: Record<string, (b: Buffer) => boolean> = {
  "application/pdf": (b) => b.subarray(0, 5).toString("latin1") === "%PDF-",
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/png": (b) => b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
};
const zFile = z.object({ fileName: z.string().trim().min(1).max(200), mimeType: z.enum(["application/pdf", "image/jpeg", "image/png"]), dataBase64: z.string().min(1).max(7_000_000) }).strict();
const AddDoc = z.object({
  kind: z.string().refine((k) => k === "OTHER" || KINDS.some((x) => x.kind === k), "Unknown document"),
  label: z.string().trim().min(2).max(80).optional(), originalSeen: z.boolean().default(false), file: zFile.optional(),
}).strict()
  .refine((b) => b.kind !== "OTHER" || !!b.label, { message: "Give the document a name", path: ["label"] })
  .refine((b) => !!b.file || b.originalSeen, "Attach a file or tick that the original was seen");
const Photo = z.object({ mimeType: z.enum(["image/jpeg", "image/png"]), dataBase64: z.string().min(1).max(2_800_000) }).strict();
const Aadhaar = z.object({ aadhaar: z.string().transform((s) => s.replace(/[\s-]/g, "")).refine(validAadhaar, "This is not a valid Aadhaar number. Please check the 12 digits.") }).strict();

function bytes(f: { mimeType: string; dataBase64: string }, max: number) {
  const data = Buffer.from(f.dataBase64, "base64");
  if (!data.length) throw badRequest("The file is empty");
  if (data.length > max) throw badRequest(`The file is too big (at most ${max / 1_000_000} MB)`);
  if (!TYPES[f.mimeType](data)) throw badRequest("The file is damaged or is not a PDF, JPG or PNG");
  return data;
}

@Controller("students/:id")
export class RecordsController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(APP_CONFIG) private readonly cfg: AppConfig, private readonly audit: AuditService) {}

  private async student(ctx: RequestCtx, id: string) {
    const [s] = await this.db.select().from(students).where(and(eq(students.id, id), eq(students.schoolId, ctx.schoolId)));
    if (!s) throw notFound("Student");
    return s;
  }
  private async assertParent(ctx: RequestCtx, id: string, gid: string) {
    const [g] = await this.db.select({ id: studentGuardians.guardianId }).from(studentGuardians)
      .where(and(eq(studentGuardians.schoolId, ctx.schoolId), eq(studentGuardians.studentId, id), eq(studentGuardians.guardianId, gid)));
    if (!g) throw notFound("Parent");
  }

  @RequirePermission("aadhaar:read")
  @Get("documents")
  async documents(@Ctx() ctx: RequestCtx, @Param("id") id: string) {
    const s = await this.student(ctx, id);
    const [[cls], docs, parents, pics] = await Promise.all([
      this.db.select({ name: grades.name }).from(enrollments).innerJoin(grades, eq(grades.id, enrollments.gradeId)).where(and(eq(enrollments.studentId, id), eq(enrollments.status, "ACTIVE"))),
      this.db.select({
        id: studentDocuments.id, kind: studentDocuments.kind, label: studentDocuments.label, originalSeen: studentDocuments.originalSeen, fileName: studentDocuments.fileName,
        size: studentDocuments.size, addedBy: studentDocuments.addedBy, createdAt: studentDocuments.createdAt,
      }).from(studentDocuments).where(and(eq(studentDocuments.studentId, id), eq(studentDocuments.schoolId, ctx.schoolId))).orderBy(asc(studentDocuments.createdAt)),
      this.db.select({ id: guardians.id, name: guardians.fullName, relationship: studentGuardians.relationship }).from(studentGuardians)
        .innerJoin(guardians, eq(guardians.id, studentGuardians.guardianId)).where(and(eq(studentGuardians.studentId, id), eq(studentGuardians.status, "ACTIVE"))),
      this.db.select({ owner: photos.ownerId }).from(photos).where(eq(photos.schoolId, ctx.schoolId)),
    ]);
    const has = new Set(pics.map((p) => p.owner)), from1st = /\d/.test(cls?.name ?? s.admittedClass ?? "");
    const list = KINDS.filter((k) => from1st || !k.from1st), out = docs.map((d) => ({ ...d, createdAt: d.createdAt.toISOString() }));
    return {
      stage: from1st ? "Class 1 to 12" : "Pre-primary (Playgroup to Sr. KG)",
      photos: [
        { who: "STUDENT", name: s.fullName, guardianId: null as string | null, present: has.has(id) },
        ...parents.map((p) => ({ who: p.relationship as string, name: p.name, guardianId: p.id as string | null, present: has.has(p.id) })),
      ],
      checklist: list.map((k) => ({ kind: k.kind, label: k.label, required: k.required, document: out.find((d) => d.kind === k.kind) ?? null })),
      others: out.filter((d) => !list.some((k) => k.kind === d.kind)),
    };
  }

  @RequirePermission("students:write")
  @Post("documents")
  async addDocument(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(AddDoc)) b: z.infer<typeof AddDoc>) {
    await this.student(ctx, id);
    const data = b.file ? bytes(b.file, 5_000_000) : null;
    const label = b.kind === "OTHER" ? b.label! : KINDS.find((k) => k.kind === b.kind)!.label;
    return this.db.transaction(async (tx) => {
      // A new copy replaces the old one of the same kind.
      if (b.kind !== "OTHER") await tx.delete(studentDocuments).where(and(eq(studentDocuments.studentId, id), eq(studentDocuments.kind, b.kind)));
      const [d] = await tx.insert(studentDocuments).values({
        id: newId("sd"), schoolId: ctx.schoolId, studentId: id, kind: b.kind, label, originalSeen: b.originalSeen,
        fileName: b.file?.fileName ?? null, mimeType: b.file?.mimeType ?? null, size: data?.length ?? null, data, addedBy: ctx.name,
      }).returning({ id: studentDocuments.id });
      await this.audit.record(tx, ctx, "CREATE", "student_document", d.id, `Added ${label} for student ${id}`);
      return d;
    });
  }

  @RequirePermission("aadhaar:read")
  @Get("documents/:docId/file")
  async file(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Param("docId") docId: string, @Res({ passthrough: true }) res: Response) {
    const [d] = await this.db.select().from(studentDocuments).where(and(eq(studentDocuments.id, docId), eq(studentDocuments.studentId, id), eq(studentDocuments.schoolId, ctx.schoolId)));
    if (!d?.data || !d.fileName) throw notFound("File");
    await this.audit.record(this.db, ctx, "PRINT", "student_document", docId, `Opened ${d.label} of student ${id}`);
    res.setHeader("Content-Type", d.mimeType!);
    res.setHeader("Content-Disposition", `attachment; filename="${d.fileName.replace(/[^\w.\- ]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(d.fileName)}`);
    return new StreamableFile(d.data);
  }

  @RequirePermission("students:write")
  @Delete("documents/:docId")
  async removeDocument(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Param("docId") docId: string) {
    return this.db.transaction(async (tx) => {
      const [d] = await tx.delete(studentDocuments).where(and(eq(studentDocuments.id, docId), eq(studentDocuments.studentId, id), eq(studentDocuments.schoolId, ctx.schoolId))).returning({ label: studentDocuments.label });
      if (!d) throw notFound("Document");
      await this.audit.record(tx, ctx, "ARCHIVE", "student_document", docId, `Removed ${d.label} of student ${id}`);
      return { ok: true };
    });
  }

  private async savePhoto(ctx: RequestCtx, ownerType: "STUDENT" | "GUARDIAN", ownerId: string, b: z.infer<typeof Photo>) {
    const data = bytes(b, 2_000_000), v = { mimeType: b.mimeType, size: data.length, data };
    await this.db.transaction(async (tx) => {
      await tx.insert(photos).values({ id: newId("ph"), schoolId: ctx.schoolId, ownerType, ownerId, ...v }).onConflictDoUpdate({ target: [photos.ownerType, photos.ownerId], set: v });
      await this.audit.record(tx, ctx, "UPDATE", "photo", ownerId, `Saved photo of ${ownerType.toLowerCase()} ${ownerId}`);
    });
    return { ok: true };
  }

  @RequirePermission("students:write")
  @Put("photo")
  async studentPhoto(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(Photo)) b: z.infer<typeof Photo>) {
    await this.student(ctx, id);
    return this.savePhoto(ctx, "STUDENT", id, b);
  }

  @RequirePermission("guardians:write")
  @Put("guardians/:gid/photo")
  async parentPhoto(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Param("gid") gid: string, @Body(new ZodPipe(Photo)) b: z.infer<typeof Photo>) {
    await this.assertParent(ctx, id, gid);
    return this.savePhoto(ctx, "GUARDIAN", gid, b);
  }

  /** Shows the full numbers of the student and parents. Every look is written to the audit log. */
  @RequirePermission("aadhaar:read")
  @Get("aadhaar")
  async aadhaar(@Ctx() ctx: RequestCtx, @Param("id") id: string) {
    const s = await this.student(ctx, id);
    const gs = await this.db.select({ g: guardians }).from(studentGuardians).innerJoin(guardians, eq(guardians.id, studentGuardians.guardianId))
      .where(and(eq(studentGuardians.studentId, id), eq(studentGuardians.schoolId, ctx.schoolId)));
    const open = (enc: string | null, owner: string) => {
      if (!enc) return null;
      try { return decryptAadhaar(enc, this.cfg.aadhaarKey, owner); } catch { throw conflict("The stored Aadhaar number cannot be read: AADHAAR_KEY on the server is missing or was changed."); }
    };
    const out = { student: open(s.aadhaarEnc, s.id), guardians: Object.fromEntries(gs.map(({ g }) => [g.id, open(g.aadhaarEnc, g.id)])) };
    await this.audit.record(this.db, ctx, "PRINT", "aadhaar", id, `Viewed full Aadhaar of student ${id} and parents`);
    return out;
  }

  private seal(digits: string, owner: string) {
    if (this.cfg.aadhaarKey.length < 16) throw conflict("Full Aadhaar numbers cannot be saved yet: AADHAAR_KEY is not set on the server.");
    return { aadhaarLast4: digits.slice(-4), aadhaarEnc: encryptAadhaar(digits, this.cfg.aadhaarKey, owner) };
  }

  @RequirePermission("students:write")
  @Put("aadhaar")
  async setStudentAadhaar(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(Aadhaar)) b: z.infer<typeof Aadhaar>) {
    await this.student(ctx, id);
    const set = this.seal(b.aadhaar, id);
    await this.db.transaction(async (tx) => {
      await tx.update(students).set(set).where(eq(students.id, id));
      await this.audit.record(tx, ctx, "UPDATE", "aadhaar", id, `Saved Aadhaar of student ${id}`);
    });
    return { aadhaarLast4: set.aadhaarLast4 };
  }

  @RequirePermission("guardians:write")
  @Put("guardians/:gid/aadhaar")
  async setParentAadhaar(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Param("gid") gid: string, @Body(new ZodPipe(Aadhaar)) b: z.infer<typeof Aadhaar>) {
    await this.assertParent(ctx, id, gid);
    const set = this.seal(b.aadhaar, gid);
    await this.db.transaction(async (tx) => {
      await tx.update(guardians).set(set).where(eq(guardians.id, gid));
      await this.audit.record(tx, ctx, "UPDATE", "aadhaar", gid, `Saved Aadhaar of parent ${gid}`);
    });
    return { aadhaarLast4: set.aadhaarLast4 };
  }
}
