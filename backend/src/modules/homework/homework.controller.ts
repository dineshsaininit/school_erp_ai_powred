import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Query, Res, StreamableFile } from "@nestjs/common";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Response } from "express";
import { z } from "zod";
import { AuditService } from "../../common/audit.service";
import { Ctx, type RequestCtx, RequirePermission } from "../../common/context";
import { can } from "../../common/permissions";
import { badRequest, forbidden, notFound, ZodPipe } from "../../common/errors";
import { LookupsService } from "../../common/lookups.service";
import { ScopeService } from "../../common/scope.service";
import { newId, todayIn } from "../../common/util";
import { zDate, zId, zOpt } from "../../common/validation";
import { DB, type Db } from "../../database/db";
import { enrollments, homework, homeworkFiles, homeworkSubmissions, students, users } from "../../database/schema";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
  "application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp", "text/plain", "application/zip", "application/x-zip-compressed",
  "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);
const ALLOWED_EXT = /\.(pdf|png|jpe?g|gif|webp|txt|zip|docx?|xlsx?|pptx?)$/i;
const Upload = z.object({
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().max(200).default("application/octet-stream"),
  dataBase64: z.string().min(1).max(7_200_000),
  studentId: zId.optional(),
}).strict();
import { homeworkOut, StudentsService } from "../students/students.service";

const ListQuery = z.object({ sectionId: zOpt(zId) });
const Create = z.object({
  sectionId: zId, subjectId: zId, title: z.string().trim().min(1).max(200), description: z.string().trim().max(2000).default(""),
  dueDate: zDate, assignedBy: zId.optional(),
}).strict();

@Controller("homework")
export class HomeworkController {
  constructor(
    @Inject(DB) private readonly db: Db, private readonly audit: AuditService, private readonly scope: ScopeService,
    private readonly lookups: LookupsService, private readonly students: StudentsService,
  ) {}

  @RequirePermission("homework:read")
  @Get()
  async list(@Ctx() ctx: RequestCtx, @Query(new ZodPipe(ListQuery)) q: z.infer<typeof ListQuery>) {
    const allowed = await this.scope.sectionIds(ctx);
    if (q.sectionId && allowed && !allowed.includes(q.sectionId)) throw forbidden("This section is not yours");
    const secs = q.sectionId ? [q.sectionId] : allowed;
    const [lk, rows] = await Promise.all([
      this.lookups.load(ctx.schoolId),
      this.db.select().from(homework)
        .where(and(eq(homework.schoolId, ctx.schoolId), secs ? inArray(homework.sectionId, secs.length ? secs : ["-"]) : undefined))
        .orderBy(desc(homework.assignedOn), desc(homework.createdAt)),
    ]);
    const counts = await this.students.homeworkCounts(rows.map((r) => r.id));
    return rows.map((h) => ({ ...homeworkOut(h, counts.get(h.id)), subject: lk.subject.get(h.subjectId)?.name ?? "", section: lk.label(h.sectionId), teacher: lk.staffName.get(h.assignedBy) ?? "" }));
  }

  @RequirePermission("homework:write")
  @Post()
  async create(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(Create)) b: z.infer<typeof Create>) {
    const lk = await this.lookups.load(ctx.schoolId);
    if (!lk.section.has(b.sectionId)) throw notFound("Section");
    if (!lk.subject.has(b.subjectId)) throw notFound("Subject");
    // Teachers always assign as themselves, and only where they teach.
    const assignedBy = ctx.role === "TEACHER" ? ctx.staffId : b.assignedBy ?? ctx.staffId;
    if (!assignedBy || !lk.staffName.has(assignedBy)) throw badRequest("assignedBy must be a staff member");
    await this.scope.assertTeaches(ctx, b.sectionId, b.subjectId);
    const today = todayIn();
    if (b.dueDate < today) throw badRequest("Due date cannot be in the past");
    const id = await this.db.transaction(async (tx) => {
      const [h] = await tx.insert(homework).values({ id: newId("hw"), schoolId: ctx.schoolId, sectionId: b.sectionId, subjectId: b.subjectId, title: b.title, description: b.description, assignedOn: today, dueDate: b.dueDate, assignedBy }).returning();
      await this.audit.record(tx, ctx, "CREATE", "homework", h.id, `Assigned homework to ${lk.label(b.sectionId)} (${b.subjectId})`);
      return h.id;
    });
    const [h] = await this.db.select().from(homework).where(eq(homework.id, id));
    return homeworkOut(h, (await this.students.homeworkCounts([id])).get(id));
  }

  /* ----- files: teacher attachments and student submissions ----- */

  /** Loads a homework item the caller is allowed to see. */
  private async visibleHomework(ctx: RequestCtx, id: string) {
    const [h] = await this.db.select().from(homework).where(and(eq(homework.id, id), eq(homework.schoolId, ctx.schoolId)));
    if (!h) throw notFound("Homework");
    const allowed = await this.scope.sectionIds(ctx);
    if (allowed && !allowed.includes(h.sectionId)) throw notFound("Homework");
    return h;
  }

  @RequirePermission("homework:read")
  @Get(":id/files")
  async files(@Ctx() ctx: RequestCtx, @Param("id") id: string) {
    await this.visibleHomework(ctx, id);
    const rows = await this.db.select({
      id: homeworkFiles.id, homeworkId: homeworkFiles.homeworkId, studentId: homeworkFiles.studentId, kind: homeworkFiles.kind,
      fileName: homeworkFiles.fileName, mimeType: homeworkFiles.mimeType, size: homeworkFiles.size, uploadedBy: homeworkFiles.uploadedBy,
      createdAt: homeworkFiles.createdAt, uploaderName: users.fullName, studentName: students.fullName,
    }).from(homeworkFiles)
      .leftJoin(users, eq(users.id, homeworkFiles.uploadedBy))
      .leftJoin(students, eq(students.id, homeworkFiles.studentId))
      .where(and(eq(homeworkFiles.homeworkId, id), eq(homeworkFiles.schoolId, ctx.schoolId)))
      .orderBy(asc(homeworkFiles.createdAt));
    // Families only see the teacher's attachments and their own child's submissions.
    const mine = this.scope.studentIds(ctx);
    return rows
      .filter((r) => r.kind === "ATTACHMENT" || !mine || (r.studentId !== null && mine.includes(r.studentId)))
      .map((r) => ({ ...r, uploadedAt: r.createdAt.toISOString(), createdAt: undefined, canDelete: r.uploadedBy === ctx.userId }));
  }

  @RequirePermission("homework:read")
  @Post(":id/files")
  async upload(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(Upload)) b: z.infer<typeof Upload>) {
    const h = await this.visibleHomework(ctx, id);
    const data = Buffer.from(b.dataBase64, "base64");
    if (!data.length) throw badRequest("The file is empty");
    if (data.length > MAX_FILE_BYTES) throw badRequest("Files can be at most 5 MB");
    const mimeType = ALLOWED_TYPES.has(b.mimeType) ? b.mimeType : "application/octet-stream";
    if (mimeType === "application/octet-stream" && !ALLOWED_EXT.test(b.fileName)) throw badRequest("Upload a PDF, image, Word, Excel, PowerPoint, text or ZIP file");

    let kind: "ATTACHMENT" | "SUBMISSION";
    let studentId: string | null = null;
    if (can(ctx.role, "homework:write")) {
      await this.scope.assertTeaches(ctx, h.sectionId, h.subjectId);
      kind = "ATTACHMENT";
    } else if (can(ctx.role, "homework:submit")) {
      studentId = b.studentId ?? ctx.studentIds[0] ?? null;
      if (!studentId || !ctx.studentIds.includes(studentId)) throw forbidden("You can only submit for your own child");
      const [e] = await this.db.select({ id: enrollments.id }).from(enrollments)
        .where(and(eq(enrollments.studentId, studentId), eq(enrollments.sectionId, h.sectionId), eq(enrollments.status, "ACTIVE")));
      if (!e) throw forbidden("This homework is not for this student's class");
      kind = "SUBMISSION";
    } else throw forbidden("You cannot upload files to homework");

    const fileId = await this.db.transaction(async (tx) => {
      const [f] = await tx.insert(homeworkFiles).values({
        id: newId("hwf"), schoolId: ctx.schoolId, homeworkId: id, studentId, kind, fileName: b.fileName, mimeType, size: data.length, data, uploadedBy: ctx.userId,
      }).returning({ id: homeworkFiles.id });
      if (studentId) await tx.insert(homeworkSubmissions).values({ homeworkId: id, studentId }).onConflictDoNothing();
      await this.audit.record(tx, ctx, "CREATE", "homework_file", f.id, `${kind === "ATTACHMENT" ? "Attached" : "Submitted"} "${b.fileName}" on homework ${id}`);
      return f.id;
    });
    return (await this.files(ctx, id)).find((f) => f.id === fileId);
  }

  @RequirePermission("homework:read")
  @Get("files/:fileId")
  async download(@Ctx() ctx: RequestCtx, @Param("fileId") fileId: string, @Res({ passthrough: true }) res: Response) {
    const [f] = await this.db.select().from(homeworkFiles).where(and(eq(homeworkFiles.id, fileId), eq(homeworkFiles.schoolId, ctx.schoolId)));
    if (!f) throw notFound("File");
    await this.visibleHomework(ctx, f.homeworkId);
    const mine = this.scope.studentIds(ctx);
    if (f.kind === "SUBMISSION" && mine && (!f.studentId || !mine.includes(f.studentId))) throw notFound("File");
    res.setHeader("Content-Type", f.mimeType);
    // Always download (never render inline) so an uploaded file cannot run in our origin.
    res.setHeader("Content-Disposition", `attachment; filename="${f.fileName.replace(/[^\w.\- ]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(f.fileName)}`);
    return new StreamableFile(f.data);
  }

  @RequirePermission("homework:read")
  @Delete("files/:fileId")
  @HttpCode(204)
  async removeFile(@Ctx() ctx: RequestCtx, @Param("fileId") fileId: string) {
    const [f] = await this.db.select({ id: homeworkFiles.id, uploadedBy: homeworkFiles.uploadedBy, fileName: homeworkFiles.fileName, homeworkId: homeworkFiles.homeworkId })
      .from(homeworkFiles).where(and(eq(homeworkFiles.id, fileId), eq(homeworkFiles.schoolId, ctx.schoolId)));
    if (!f) throw notFound("File");
    if (f.uploadedBy !== ctx.userId) throw forbidden("Only the person who uploaded a file can remove it");
    await this.db.transaction(async (tx) => {
      await tx.delete(homeworkFiles).where(eq(homeworkFiles.id, fileId));
      await this.audit.record(tx, ctx, "ARCHIVE", "homework_file", fileId, `Removed "${f.fileName}" from homework ${f.homeworkId}`);
    });
  }

  /** A student marks their own homework as submitted. */
  @RequirePermission("homework:submit")
  @Post(":id/submissions")
  @HttpCode(204)
  async submit(@Ctx() ctx: RequestCtx, @Param("id") id: string) {
    const studentId = ctx.studentIds[0];
    const [h] = await this.db.select().from(homework).where(and(eq(homework.id, id), eq(homework.schoolId, ctx.schoolId)));
    if (!h || !studentId) throw notFound("Homework");
    const [e] = await this.db.select({ id: enrollments.id }).from(enrollments)
      .where(and(eq(enrollments.studentId, studentId), eq(enrollments.sectionId, h.sectionId), eq(enrollments.status, "ACTIVE")));
    if (!e) throw forbidden("This homework is not for your class");
    await this.db.insert(homeworkSubmissions).values({ homeworkId: id, studentId }).onConflictDoNothing();
  }
}
