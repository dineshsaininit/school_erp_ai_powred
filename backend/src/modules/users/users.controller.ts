import { Body, Controller, Get, Inject, Param, Patch, Post } from "@nestjs/common";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { AuditService } from "../../common/audit.service";
import { Ctx, type RequestCtx, RequirePermission } from "../../common/context";
import { badRequest, conflict, notFound, ZodPipe } from "../../common/errors";
import { newId } from "../../common/util";
import { zId, zLifecycle, zName } from "../../common/validation";
import { DB, type Db, type Tx } from "../../database/db";
import { enrollments, guardians, schoolMemberships, sessions, staff, studentGuardians, students, userStudentLinks, users } from "../../database/schema";
import { hashPassword, passwordProblem } from "../auth/password";
import { AuthService, parseLogin } from "../auth/auth.service";
import { randomBytes } from "node:crypto";

const zRole = z.enum(["SCHOOL_ADMIN", "PRINCIPAL", "TEACHER", "ACCOUNTANT", "STAFF", "PARENT", "STUDENT"]);
const zPhone = z.string().trim().max(20).transform((v, c) => {
  const p = parseLogin(v);
  if (!p || !("phone" in p)) { c.addIssue({ code: "custom", message: "Enter a 10-digit Indian mobile number" }); return z.NEVER; }
  return p.phone;
});
const Create = z.object({
  email: z.string().trim().email().max(200).optional(), phone: zPhone.optional(), fullName: zName, password: z.string().max(200), role: zRole,
  title: z.string().trim().max(100).optional(), staffId: zId.optional(), studentIds: z.array(zId).max(10).optional(),
}).strict().refine((b) => b.email || b.phone, { message: "Give an email or a mobile number", path: ["email"] });
const Patch_ = z.object({
  fullName: zName.optional(), password: z.string().max(200).optional(), role: zRole.optional(), title: z.string().trim().max(100).optional(),
  staffId: zId.nullable().optional(), studentIds: z.array(zId).max(10).optional(), status: zLifecycle.optional(),
  email: z.string().trim().email().max(200).nullable().optional(), phone: zPhone.nullable().optional(),
  /** The office turns off two-step sign-in for someone who lost their phone. */
  resetTwoStep: z.literal(true).optional(),
}).strict();
const Bulk = z.object({ dryRun: z.boolean().optional() }).strict();

/** Temporary password for a slip: 10 characters, no look-alike letters, always letters and digits. */
function tempPassword() {
  const letters = "abcdefghjkmnpqrstuvwxyz", digits = "23456789";
  const b = randomBytes(10);
  const chars = [...b].map((x, i) => (i % 3 === 2 ? digits[x % digits.length] : letters[x % letters.length]));
  return chars.join("");
}

/** User accounts and their role in this school (admin only). Passwords are never returned. */
@Controller("users")
export class UsersController {
  constructor(@Inject(DB) private readonly db: Db, private readonly audit: AuditService, private readonly auth: AuthService) {}

  @RequirePermission("users:read")
  @Get()
  async list(@Ctx() ctx: RequestCtx) {
    const [rows, links] = await Promise.all([
      this.db.select({ u: users, m: schoolMemberships }).from(schoolMemberships).innerJoin(users, eq(users.id, schoolMemberships.userId))
      .where(eq(schoolMemberships.schoolId, ctx.schoolId)).orderBy(asc(schoolMemberships.role), asc(users.fullName)),
      this.db.select().from(userStudentLinks).where(eq(userStudentLinks.schoolId, ctx.schoolId)),
    ]);
    return rows.map(({ u, m }) => ({
      id: u.id, email: u.email ?? "", phone: u.phone ?? undefined, fullName: u.fullName, role: m.role, title: m.title, staffId: m.staffId ?? undefined,
      twoStep: !!u.totpEnabledAt, mustChangePassword: u.mustChangePassword,
      studentIds: links.filter((l) => l.userId === u.id).map((l) => l.studentId),
      status: u.status === "ACTIVE" && m.status === "ACTIVE" ? "ACTIVE" : "INACTIVE", lastLoginAt: u.lastLoginAt?.toISOString(),
    }));
  }

  @RequirePermission("users:write")
  @Post()
  async create(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(Create)) b: z.infer<typeof Create>) {
    const problem = passwordProblem(b.password);
    if (problem) throw badRequest(problem);
    await this.assertFree(b.email, b.phone);
    await this.checkLinks(ctx, b.role, b.staffId, b.studentIds);
    const passwordHash = await hashPassword(b.password);
    const id = newId("u");
    await this.db.transaction(async (tx) => {
      // The office chose this password, so the person sets their own at first sign-in.
      await tx.insert(users).values({ id, email: b.email ?? null, phone: b.phone ?? null, fullName: b.fullName, passwordHash, mustChangePassword: true });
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
    const [cur] = await this.db.select().from(users).where(eq(users.id, id));
    if (b.email !== undefined || b.phone !== undefined) {
      await this.assertFree(b.email ?? undefined, b.phone ?? undefined, id);
      if ((b.email === undefined ? cur.email : b.email) == null && (b.phone === undefined ? cur.phone : b.phone) == null) throw badRequest("An account needs an email or a mobile number");
    }
    await this.db.transaction(async (tx) => {
      const userSet = {
        ...(b.fullName ? { fullName: b.fullName } : {}), ...(passwordHash ? { passwordHash, mustChangePassword: id !== ctx.userId } : {}),
        ...(b.email !== undefined ? { email: b.email } : {}), ...(b.phone !== undefined ? { phone: b.phone } : {}),
        ...(b.resetTwoStep ? { totpSecret: null, totpEnabledAt: null, totpLastStep: null } : {}),
      };
      if (Object.keys(userSet).length) await tx.update(users).set(userSet).where(eq(users.id, id));
      if (b.resetTwoStep) await tx.execute(sql`delete from user_recovery_codes where user_id = ${id}`);
      const membership = {
        ...(b.role ? { role: b.role } : {}), ...(b.title !== undefined ? { title: b.title } : {}),
        ...(b.staffId !== undefined ? { staffId: b.staffId } : {}), ...(b.status ? { status: b.status } : {}),
      };
      // Only a password or name change leaves nothing to update here (an empty update is an error).
      if (Object.keys(membership).length) await tx.update(schoolMemberships).set(membership).where(eq(schoolMemberships.id, m.id));
      if (b.studentIds) await this.setStudents(tx, ctx, id, b.studentIds);
      if (passwordHash || b.role || b.status === "INACTIVE" || b.resetTwoStep) {
        await tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, id), isNull(sessions.revokedAt)));
      }
      await this.audit.record(tx, ctx, b.status === "INACTIVE" ? "ARCHIVE" : "UPDATE", "user", id, `Updated user ${id} (${Object.keys(b).filter((k) => k !== "password").concat(b.password ? ["password"] : []).join(", ")})`);
    });
    // A new password from the office also lifts any wait caused by wrong passwords from unknown devices.
    if (passwordHash) await this.auth.unlockAccount(id);
    return (await this.list(ctx)).find((u) => u.id === id);
  }

  /**
   * Parent logins for every family at once. One account per guardian mobile number (siblings share it), linked to
   * all their children; families who already have an account only get newly admitted children linked. Each new
   * account gets a temporary password that must be changed at first sign-in. Passwords are returned once, for the
   * office to print on slips, and are never stored in readable form. dryRun only counts.
   */
  @RequirePermission("users:write")
  @Post("parents/bulk")
  async bulkParents(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(Bulk)) b: z.infer<typeof Bulk>) {
    const sid = ctx.schoolId;
    const [kids, links, accounts, existingLinks] = await Promise.all([
      this.db.select({ id: students.id, name: students.fullName, adm: students.admissionNumber, sectionId: enrollments.sectionId }).from(students)
        .innerJoin(enrollments, and(eq(enrollments.studentId, students.id), eq(enrollments.status, "ACTIVE")))
        .where(and(eq(students.schoolId, sid), eq(students.status, "ACTIVE"))),
      this.db.select({ studentId: studentGuardians.studentId, isPrimary: studentGuardians.isPrimary, name: guardians.fullName, phone: guardians.phone, altPhone: guardians.altPhone, rel: studentGuardians.relationship })
        .from(studentGuardians).innerJoin(guardians, eq(guardians.id, studentGuardians.guardianId))
        .where(and(eq(studentGuardians.schoolId, sid), eq(studentGuardians.status, "ACTIVE"))),
      this.db.select({ id: users.id, phone: users.phone, role: schoolMemberships.role }).from(users)
        .innerJoin(schoolMemberships, and(eq(schoolMemberships.userId, users.id), eq(schoolMemberships.schoolId, sid))).where(sql`${users.phone} is not null`),
      this.db.select().from(userStudentLinks).where(eq(userStudentLinks.schoolId, sid)),
    ]);
    const phoneOf = (v?: string | null) => { const p = v ? parseLogin(v) : null; return p && "phone" in p ? p.phone : null; };
    const byPhone = new Map<string, { name: string; studentIds: Set<string> }>();
    const noPhone: { name: string; admissionNumber: string }[] = [];
    for (const k of kids) {
      const gs = links.filter((l) => l.studentId === k.id).sort((x, y) => Number(y.isPrimary) - Number(x.isPrimary));
      const g = gs.map((x) => ({ x, phone: phoneOf(x.phone) ?? phoneOf(x.altPhone) })).find((y) => y.phone);
      if (!g) { noPhone.push({ name: k.name, admissionNumber: k.adm }); continue; }
      const fam = byPhone.get(g.phone!) ?? { name: g.x.name, studentIds: new Set<string>() };
      fam.studentIds.add(k.id);
      byPhone.set(g.phone!, fam);
    }
    const accountByPhone = new Map(accounts.map((a) => [a.phone!, a]));
    const clash = [...byPhone.keys()].filter((p) => accountByPhone.has(p) && accountByPhone.get(p)!.role !== "PARENT");
    const linked = new Set(existingLinks.map((l) => `${l.userId}:${l.studentId}`));
    const toCreate = [...byPhone.entries()].filter(([p]) => !accountByPhone.has(p));
    const toLink = [...byPhone.entries()].filter(([p]) => accountByPhone.get(p)?.role === "PARENT")
      .flatMap(([p, f]) => [...f.studentIds].filter((s) => !linked.has(`${accountByPhone.get(p)!.id}:${s}`)).map((s) => ({ userId: accountByPhone.get(p)!.id, studentId: s })));
    const summary = { families: byPhone.size, newAccounts: toCreate.length, newLinks: toLink.length, childrenWithoutMobile: noPhone.length, phoneUsedByStaff: clash.length };
    if (b.dryRun) return { ...summary, withoutMobile: noPhone.slice(0, 50), slips: [] };

    const kidById = new Map(kids.map((k) => [k.id, k]));
    const slips: { name: string; phone: string; password: string; children: string[] }[] = [];
    const prepared = await Promise.all(toCreate.map(async ([phone, f]) => {
      const password = tempPassword();
      return { id: newId("u"), phone, f, password, hash: await hashPassword(password) };
    }));
    const chunks = <T>(xs: T[], n = 200) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
    await this.db.transaction(async (tx) => {
      // Inserted in batches: hundreds of families in a few round trips to the database.
      for (const part of chunks(prepared)) {
        await tx.insert(users).values(part.map((x) => ({ id: x.id, phone: x.phone, email: null, fullName: x.f.name, passwordHash: x.hash, mustChangePassword: true })));
        await tx.insert(schoolMemberships).values(part.map((x) => ({ id: newId("mem"), schoolId: sid, userId: x.id, role: "PARENT" as const, title: "Parent", staffId: null })));
        await tx.insert(userStudentLinks).values(part.flatMap((x) => [...x.f.studentIds].map((studentId) => ({ schoolId: sid, userId: x.id, studentId }))));
      }
      for (const x of prepared) slips.push({ name: x.f.name, phone: x.phone, password: x.password, children: [...x.f.studentIds].map((s) => kidById.get(s)!).map((k) => `${k.name} (${k.adm})`) });
      for (const part of chunks(toLink)) await tx.insert(userStudentLinks).values(part.map((l) => ({ schoolId: sid, ...l })));
      await this.audit.record(tx, ctx, "CREATE", "user", "bulk-parents", `Created ${prepared.length} parent logins and linked ${toLink.length} more children to existing parent logins`);
    });
    return { ...summary, withoutMobile: noPhone.slice(0, 50), slips: slips.sort((x, y) => x.children[0].localeCompare(y.children[0])) };
  }

  /** Email and mobile number must each belong to one account only. */
  private async assertFree(email?: string, phone?: string, exceptId?: string) {
    if (email) {
      const [d] = await this.db.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${email.toLowerCase()}`);
      if (d && d.id !== exceptId) throw conflict("A user with this email already exists");
    }
    if (phone) {
      const [d] = await this.db.select({ id: users.id }).from(users).where(eq(users.phone, phone));
      if (d && d.id !== exceptId) throw conflict("A user with this mobile number already exists");
    }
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
