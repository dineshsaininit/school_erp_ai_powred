import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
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

/** Passwords published with the demo (README, seed output). */
export const DEMO_PASSWORDS = () => ["Aasiom@2026", process.env.SEED_DEMO_PASSWORD ?? ""].filter(Boolean);

export interface SessionUser {
  id: string; name: string; email: string; role: Role; title: string; linkedIds?: string[];
}

/** In-memory failure counter: `max` failures inside the window block that key until the oldest one ages out. */
class LoginThrottle {
  private failures = new Map<string, number[]>();
  constructor(private windowMs: number) {}
  private recent(key: string, now: number) {
    const xs = (this.failures.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (xs.length) this.failures.set(key, xs); else this.failures.delete(key);
    return xs;
  }
  /** Minutes left before `key` may try again, or 0. */
  lockedFor(key: string, max: number, now = Date.now()): number {
    const xs = this.recent(key, now);
    return xs.length >= max ? Math.max(1, Math.ceil((xs[xs.length - max] + this.windowMs - now) / 60000)) : 0;
  }
  fail(key: string, max: number, now = Date.now()) {
    const xs = this.recent(key, now);
    xs.push(now);
    this.failures.set(key, xs.slice(-max));
    // Keep memory bounded when someone sprays many made-up emails.
    if (this.failures.size > 20_000) for (const k of [...this.failures.keys()]) this.recent(k, now);
  }
  clear(key: string) { this.failures.delete(key); }
}

/**
 * "Known device" cookie (OWASP device-cookie pattern). After a successful sign-in the browser gets a signed
 * entry for that user. Wrong passwords from a known device only slow down that device; wrong passwords from
 * anywhere else count against the account's "unknown devices" limit. So a stranger who knows an email address
 * can still be stopped from guessing, but cannot lock the real owner out of the browser they normally use.
 */
class DeviceTrust {
  private key: Buffer;
  constructor(secret: string, fallback: string) {
    this.key = createHash("sha256").update("sos-device-cookie:" + (secret || fallback)).digest();
  }
  private sig(uid: string, nonce: string) { return createHmac("sha256", this.key).update(`${uid}.${nonce}`).digest("base64url").slice(0, 32); }
  /** Verified entries of a cookie value: [{ uid, nonce }]. Bad or forged entries are dropped. */
  parse(raw?: string) {
    return (raw ?? "").split("~").slice(0, 8).flatMap((e) => {
      const [uid, nonce, sig] = e.split(".");
      if (!uid || !nonce || !sig || sig.length !== 32) return [];
      const want = Buffer.from(this.sig(uid, nonce)), got = Buffer.from(sig);
      return got.length === want.length && timingSafeEqual(got, want) ? [{ uid, nonce }] : [];
    });
  }
  /** Cookie value after a successful sign-in of `uid` (keeps up to 5 accounts used on this browser). */
  issue(raw: string | undefined, uid: string) {
    const kept = this.parse(raw).filter((e) => e.uid !== uid);
    const mine = this.parse(raw).find((e) => e.uid === uid) ?? { uid, nonce: randomBytes(12).toString("base64url") };
    return [mine, ...kept].slice(0, 5).map((e) => `${e.uid}.${e.nonce}.${this.sig(e.uid, e.nonce)}`).join("~");
  }
}

@Injectable()
export class AuthService {
  private readonly log = new Logger("Auth");
  private readonly throttle: LoginThrottle;
  private readonly devices: DeviceTrust;

  constructor(@Inject(DB) private readonly db: Db, @Inject(APP_CONFIG) private readonly cfg: AppConfig, private readonly audit: AuditService) {
    this.throttle = new LoginThrottle(cfg.loginWindowMinutes * 60_000);
    this.devices = new DeviceTrust(cfg.deviceSecret, cfg.databaseUrl);
  }

  /** Lets an account that was slowed down by wrong passwords from unknown devices sign in again (office password reset). */
  unlockAccount(email: string) { this.throttle.clear(`acct:${email.trim().toLowerCase()}`); }

  /**
   * Credential sign-in. Returns the session token (for the cookie), the session user and the new value of the
   * known-device cookie. `deviceCookie` is the browser's current known-device cookie, if any.
   */
  async signIn(email: string, password: string, role: Role | undefined, ip?: string, userAgent?: string, deviceCookie?: string) {
    const key = email.trim().toLowerCase();
    const [row] = await this.db
      .select({ user: users, membership: schoolMemberships })
      .from(users)
      .innerJoin(schoolMemberships, eq(schoolMemberships.userId, users.id))
      .innerJoin(schools, eq(schools.id, schoolMemberships.schoolId))
      .where(and(sql`lower(${users.email}) = ${key}`, eq(schoolMemberships.status, "ACTIVE"), eq(schools.status, "ACTIVE")))
      .limit(1);

    // A browser that has signed in to this account before has its own small limit; everyone else shares the account's.
    const known = row ? this.devices.parse(deviceCookie).find((e) => e.uid === row.user.id) : undefined;
    const bucket = known ? `dev:${known.uid}:${known.nonce}` : `acct:${key}`;
    const max = known ? this.cfg.loginMaxFailures : this.cfg.loginAccountMaxFailures;
    const locked = this.throttle.lockedFor(bucket, max);
    if (locked) {
      throw tooMany(`Too many failed attempts. Try again in ${locked} minute${locked === 1 ? "" : "s"}${known ? "" : ", or sign in on a device you have used before. The school office can also reset your password"}.`);
    }

    const ok = await verifyPassword(password, row?.user.passwordHash);
    // One generic message for every failure so the response does not reveal which part was wrong.
    if (!row || !ok || row.user.status !== "ACTIVE" || (role && row.membership.role !== role)) {
      this.throttle.fail(bucket, max);
      this.log.warn(`Failed sign-in for ${key} from ${ip ?? "?"}${known ? " (known device)" : ""}`);
      throw unauthorized("Email, password or role is incorrect");
    }
    // The account-wide count is not reset here: a stranger's guesses still count after the owner signs in elsewhere.
    if (known) this.throttle.clear(bucket);
    // The published demo password is never accepted on the live site, even if an account still has it.
    if (this.cfg.nodeEnv === "production" && DEMO_PASSWORDS().includes(password)) {
      this.log.warn(`Blocked demo-password sign-in for ${key}`);
      throw unauthorized("This account still has the demo password. Ask the school office to set a new one in Settings → Users.");
    }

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
    return { token, user: this.toSessionUser(ctxFull!), device: this.devices.issue(deviceCookie, row.user.id) };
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
    const bucket = `pw:${ctx.userId}`, max = this.cfg.loginMaxFailures;
    const locked = this.throttle.lockedFor(bucket, max);
    if (locked) throw tooMany(`Too many wrong passwords. Try again in ${locked} minute${locked === 1 ? "" : "s"}.`);
    const [u] = await this.db.select().from(users).where(eq(users.id, ctx.userId));
    if (!u || !(await verifyPassword(current, u.passwordHash))) { this.throttle.fail(bucket, max); throw badRequest("Your current password is not correct"); }
    this.throttle.clear(bucket);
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
