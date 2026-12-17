import { Body, Controller, Get, Inject, Param, Patch, Post } from "@nestjs/common";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { AuditService } from "../../common/audit.service";
import { Ctx, type RequestCtx, RequirePermission } from "../../common/context";
import { badRequest, conflict, notFound, ZodPipe } from "../../common/errors";
import { newId } from "../../common/util";
import { zId, zLifecycle, zName } from "../../common/validation";
import { DB, type Db, type Tx } from "../../database/db";
import { schoolMemberships, sessions, staff, students, userStudentLinks, users } from "../../database/schema";
import { hashPassword, passwordProblem } from "../auth/password";
import { AuthService } from "../auth/auth.service";

const zRole = z.enum(["SCHOOL_ADMIN", "PRINCIPAL", "TEACHER", "ACCOUNTANT", "STAFF", "PARENT", "STUDENT"]);
const Create = z.object({
  email: z.string().trim().email().max(200), fullName: zName, password: z.string().max(200), role: zRole,
  title: z.string().trim().max(100).optional(), staffId: zId.optional(), studentIds: z.array(zId).max(10).optional(),
}).strict();
const Patch_ = z.object({
  fullName: zName.optional(), password: z.string().max(200).optional(), role: zRole.optional(), title: z.string().trim().max(100).optional(),
  staffId: zId.nullable().optional(), studentIds: z.array(zId).max(10).optional(), status: zLifecycle.optional(),
}).strict();

/** User accounts and their role in this school (admin only). Passwords are never returned. */
@Controller("users")
export class UsersController {
  constructor(@Inject(DB) private readonly db: Db, private readonly audit: AuditService, private readonly auth: AuthService) {}

  @RequirePermission("users:read")
  @Get()
  async list(@Ctx() ctx: RequestCtx) {
    const rows = await this.db.select({ u: users, m: schoolMemberships }).from(schoolMemberships).innerJoin(users, eq(users.id, schoolMemberships.userId))
      .where(eq(schoolMemberships.schoolId, ctx.schoolId)).orderBy(asc(schoolMemberships.role), asc(users.fullName));
    const links = await this.db.select().from(userStudentLinks).where(eq(userStudentLinks.schoolId, ctx.schoolId));
    return rows.map(({ u, m }) => ({
      id: u.id, email: u.email, fullName: u.fullName, role: m.role, title: m.title, staffId: m.staffId ?? undefined,
      studentIds: links.filter((l) => l.userId === u.id).map((l) => l.studentId),
      status: u.status === "ACTIVE" && m.status === "ACTIVE" ? "ACTIVE" : "INACTIVE", lastLoginAt: u.lastLoginAt?.toISOString(),
    }));
  }

  @RequirePermission("users:write")
  @Post()
  async create(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(Create)) b: z.infer<typeof Create>) {
    const problem = passwordProblem(b.password);
    if (problem) throw badRequest(problem);
    const [dup] = await this.db.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${b.email.toLowerCase()}`);
    if (dup) throw conflict("A user with this email already exists");
    await this.checkLinks(ctx, b.role, b.staffId, b.studentIds);
    const passwordHash = await hashPassword(b.password);
    const id = newId("u");
    await this.db.transaction(async (tx) => {
      await tx.insert(users).values({ id, email: b.email, fullName: b.fullName, passwordHash });
      await tx.insert(schoolMemberships).values({ id: newId("mem"), schoolId: ctx.schoolId, userId: id, role: b.role, title: b.title ?? "", staffId: b.staffId ?? null });
      await this.setStudents(tx, ctx, id, b.studentIds ?? []);
      await this.audit.record(tx, ctx, "CREATE", "user", id, `Created ${b.role} account ${id}`);
    });
    return (await this.list(ctx)).find((u) => u.id === id);
  }

  /** Updates a user. Changing password, role or status signs the user out everywhere. */
  @RequirePermission("users:write")
  @Patch(":id")
  async update(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(Patch_)) b: z.infer<typeof Patch_>) {
    const [m] = await this.db.select().from(schoolMemberships).where(and(eq(schoolMemberships.userId, id), eq(schoolMemberships.schoolId, ctx.schoolId)));
    if (!m) throw notFound("User");
    if (id === ctx.userId && (b.status === "INACTIVE" || (b.role && b.role !== m.role))) throw badRequest("You cannot deactivate yourself or change your own role");
    if (b.password) { const p = passwordProblem(b.password); if (p) throw badRequest(p); }
    const role = b.role ?? m.role;
    await this.checkLinks(ctx, role, b.staffId === null ? undefined : b.staffId ?? m.staffId ?? undefined, b.studentIds);
    const passwordHash = b.password ? await hashPassword(b.password) : undefined;
    await this.db.transaction(async (tx) => {
      if (b.fullName || passwordHash) await tx.update(users).set({ ...(b.fullName ? { fullName: b.fullName } : {}), ...(passwordHash ? { passwordHash } : {}) }).where(eq(users.id, id));
      const membership = {
        ...(b.role ? { role: b.role } : {}), ...(b.title !== undefined ? { title: b.title } : {}),
        ...(b.staffId !== undefined ? { staffId: b.staffId } : {}), ...(b.status ? { status: b.status } : {}),
      };
      // Only a password or name change leaves nothing to update here (an empty update is an error).
      if (Object.keys(membership).length) await tx.update(schoolMemberships).set(membership).where(eq(schoolMemberships.id, m.id));
      if (b.studentIds) await this.setStudents(tx, ctx, id, b.studentIds);
      if (passwordHash || b.role || b.status === "INACTIVE") {
        await tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, id), isNull(sessions.revokedAt)));
      }
      await this.audit.record(tx, ctx, b.status === "INACTIVE" ? "ARCHIVE" : "UPDATE", "user", id, `Updated user ${id} (${Object.keys(b).filter((k) => k !== "password").concat(b.password ? ["password"] : []).join(", ")})`);
    });
    if (passwordHash) {
      // A new password from the office also lifts any wait caused by wrong passwords from unknown devices.
      const [u] = await this.db.select({ email: users.email }).from(users).where(eq(users.id, id));
      if (u) this.auth.unlockAccount(u.email);
    }
    return (await this.list(ctx)).find((u) => u.id === id);
  }

  private async checkLinks(ctx: RequestCtx, role: string, staffId?: string, studentIds?: string[]) {
    if (staffId) {
      const [s] = await this.db.select({ id: staff.id }).from(staff).where(and(eq(staff.id, staffId), eq(staff.schoolId, ctx.schoolId)));
      if (!s) throw notFound("Staff");
    }
    if (role === "TEACHER" && !staffId) throw badRequest("A teacher account must be linked to a staff record");
    if (studentIds?.length) {
      if (role !== "PARENT" && role !== "STUDENT") throw badRequest("Only parent and student accounts link to students");
      if (role === "STUDENT" && studentIds.length !== 1) throw badRequest("A student account links to exactly one student");
      const found = await this.db.select({ id: students.id }).from(students).where(and(eq(students.schoolId, ctx.schoolId), inArray(students.id, studentIds)));
      if (found.length !== new Set(studentIds).size) throw notFound("Student");
    }
  }

  private async setStudents(tx: Tx, ctx: RequestCtx, userId: string, studentIds: string[]) {
    await tx.delete(userStudentLinks).where(and(eq(userStudentLinks.userId, userId), eq(userStudentLinks.schoolId, ctx.schoolId)));
    if (studentIds.length) await tx.insert(userStudentLinks).values([...new Set(studentIds)].map((studentId) => ({ schoolId: ctx.schoolId, userId, studentId })));
  }
}
