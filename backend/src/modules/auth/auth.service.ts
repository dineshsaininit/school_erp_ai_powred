import { Inject, Injectable, Logger } from "@nestjs/common";
import { and, eq, isNull, sql } from "drizzle-orm";
import { type AppConfig } from "../../config";
import { AuditService } from "../../common/audit.service";
import type { RequestCtx, Role } from "../../common/context";
import { badRequest, tooMany, unauthorized } from "../../common/errors";
import { newId } from "../../common/util";
import { DB, type Db } from "../../database/db";
import { schoolMemberships, schools, sessions, userStudentLinks, users } from "../../database/schema";
import { hashPassword, hashToken, newSessionToken, passwordProblem, verifyPassword } from "./password";

export const APP_CONFIG = Symbol("APP_CONFIG");

export interface SessionUser {
  id: string; name: string; email: string; role: Role; title: string; linkedIds?: string[];
}

/** In-memory sign-in throttle: N failures inside the window lock the account for the window. */
class LoginThrottle {
  private failures = new Map<string, number[]>();
  constructor(private max: number, private windowMs: number) {}
  private recent(key: string, now: number) {
    const xs = (this.failures.get(key) ?? []).filter((t) => now - t < this.windowMs);
    this.failures.set(key, xs);
    return xs;
  }
  lockedFor(key: string, now = Date.now()): number {
    const xs = this.recent(key, now);
    return xs.length >= this.max ? Math.ceil((xs[0] + this.windowMs - now) / 60000) : 0;
  }
  fail(key: string, now = Date.now()) { this.recent(key, now).push(now); }
  clear(key: string) { this.failures.delete(key); }
}

@Injectable()
export class AuthService {
  private readonly log = new Logger("Auth");
  private readonly throttle: LoginThrottle;

  constructor(@Inject(DB) private readonly db: Db, @Inject(APP_CONFIG) private readonly cfg: AppConfig, private readonly audit: AuditService) {
    this.throttle = new LoginThrottle(cfg.loginMaxFailures, cfg.loginWindowMinutes * 60_000);
  }

  /** Credential sign-in. Returns the session token (for the cookie) and the session user. */
  async signIn(email: string, password: string, role: Role | undefined, ip?: string, userAgent?: string) {
    const key = email.trim().toLowerCase();
    const locked = this.throttle.lockedFor(key);
    if (locked) throw tooMany(`Too many failed attempts. Try again in ${locked} minute${locked === 1 ? "" : "s"}.`);

    const [row] = await this.db
      .select({ user: users, membership: schoolMemberships })
      .from(users)
      .innerJoin(schoolMemberships, eq(schoolMemberships.userId, users.id))
      .innerJoin(schools, eq(schools.id, schoolMemberships.schoolId))
      .where(and(sql`lower(${users.email}) = ${key}`, eq(schoolMemberships.status, "ACTIVE"), eq(schools.status, "ACTIVE")))
      .limit(1);

    const ok = await verifyPassword(password, row?.user.passwordHash);
    // One generic message for every failure so the response does not reveal which part was wrong.
    if (!row || !ok || row.user.status !== "ACTIVE" || (role && row.membership.role !== role)) {
      this.throttle.fail(key);
      this.log.warn(`Failed sign-in for ${key} from ${ip ?? "?"}`);
      throw unauthorized("Email, password or role is incorrect");
    }
    this.throttle.clear(key);

    const token = newSessionToken();
    const now = new Date();
    const sessionId = newId("ses");
    const ctx = { schoolId: row.membership.schoolId, userId: row.user.id, name: row.user.fullName, ip };
    await this.db.transaction(async (tx) => {
      await tx.insert(sessions).values({
        id: sessionId, schoolId: row.membership.schoolId, userId: row.user.id, tokenHash: hashToken(token),
        createdAt: now, lastSeenAt: now, expiresAt: new Date(now.getTime() + this.cfg.sessionAbsoluteHours * 3_600_000),
        ip: ip ?? null, userAgent: userAgent?.slice(0, 300) ?? null,
      });
      await tx.update(users).set({ lastLoginAt: now }).where(eq(users.id, row.user.id));
      await this.audit.record(tx, ctx, "LOGIN", "session", sessionId, `Signed in as ${row.membership.role}`);
    });
    const ctxFull = await this.resolve(token, false);
    return { token, user: this.toSessionUser(ctxFull!) };
  }

  /** Looks up a live session for a raw token. Returns null when missing, revoked, expired or idle too long. */
  async resolve(token: string, viaCookie: boolean, ip?: string): Promise<RequestCtx | null> {
    if (!token || token.length > 200) return null;
    const [row] = await this.db
      .select({ session: sessions, user: users, membership: schoolMemberships })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .innerJoin(schoolMemberships, and(eq(schoolMemberships.userId, sessions.userId), eq(schoolMemberships.schoolId, sessions.schoolId)))
      .where(and(eq(sessions.tokenHash, hashToken(token)), isNull(sessions.revokedAt)))
      .limit(1);
    if (!row) return null;
    const now = Date.now();
    const idleMs = this.cfg.sessionIdleMinutes * 60_000;
    if (row.session.expiresAt.getTime() <= now || now - row.session.lastSeenAt.getTime() > idleMs
      || row.user.status !== "ACTIVE" || row.membership.status !== "ACTIVE") return null;
    // Touch at most once a minute to keep writes cheap.
    if (now - row.session.lastSeenAt.getTime() > 60_000) {
      await this.db.update(sessions).set({ lastSeenAt: new Date(now) }).where(eq(sessions.id, row.session.id));
    }
    const role = row.membership.role;
    const studentIds = role === "PARENT" || role === "STUDENT"
      ? (await this.db.select({ id: userStudentLinks.studentId }).from(userStudentLinks)
        .where(and(eq(userStudentLinks.userId, row.user.id), eq(userStudentLinks.schoolId, row.session.schoolId)))
        .orderBy(userStudentLinks.studentId)).map((r) => r.id)
      : [];
    return {
      sessionId: row.session.id, schoolId: row.session.schoolId, userId: row.user.id, name: row.user.fullName,
      email: row.user.email, role, title: row.membership.title, staffId: row.membership.staffId ?? undefined,
      studentIds, ip, viaCookie,
    };
  }

  /** A signed-in user changes their own password. Other sessions of this user are signed out; this one stays. */
  async changePassword(ctx: RequestCtx, current: string, next: string) {
    const [u] = await this.db.select().from(users).where(eq(users.id, ctx.userId));
    if (!u || !(await verifyPassword(current, u.passwordHash))) throw badRequest("Your current password is not correct");
    const problem = passwordProblem(next);
    if (problem) throw badRequest(problem);
    if (current === next) throw badRequest("Choose a password different from the current one");
    const passwordHash = await hashPassword(next);
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash }).where(eq(users.id, ctx.userId));
      await tx.update(sessions).set({ revokedAt: new Date() })
        .where(and(eq(sessions.userId, ctx.userId), isNull(sessions.revokedAt), sql`${sessions.id} <> ${ctx.sessionId}`));
      await this.audit.record(tx, ctx, "UPDATE", "user", ctx.userId, "Changed own password");
    });
  }

  async signOut(ctx: RequestCtx) {
    await this.db.transaction(async (tx) => {
      await tx.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, ctx.sessionId));
      await this.audit.record(tx, ctx, "LOGOUT", "session", ctx.sessionId, "Signed out");
    });
  }

  toSessionUser(ctx: RequestCtx): SessionUser {
    const linkedIds = ctx.role === "TEACHER" ? (ctx.staffId ? [ctx.staffId] : []) : ctx.role === "PARENT" || ctx.role === "STUDENT" ? ctx.studentIds : undefined;
    return { id: ctx.userId, name: ctx.name, email: ctx.email, role: ctx.role, title: ctx.title, ...(linkedIds ? { linkedIds } : {}) };
  }
}
