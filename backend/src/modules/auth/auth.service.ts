import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { and, eq, isNull, sql } from "drizzle-orm";
import { type AppConfig } from "../../config";
import { AuditService } from "../../common/audit.service";
import { FreshService } from "../../common/fresh.service";
import type { RequestCtx, Role } from "../../common/context";
import { ApiException, badRequest, tooMany, unauthorized } from "../../common/errors";
import { newId } from "../../common/util";
import { DB, type Db } from "../../database/db";
import { loginFailures, schoolMemberships, schools, sessions, userRecoveryCodes, userStudentLinks, users } from "../../database/schema";
import { hashPassword, hashToken, newSessionToken, passwordProblem, verifyPassword } from "./password";
import { newRecoveryCodes, newTotpSecret, normalizeRecovery, otpauthUrl, verifyTotp } from "./totp";

export const APP_CONFIG = Symbol("APP_CONFIG");

/** Passwords published with the demo (README, seed output). */
export const DEMO_PASSWORDS = () => ["Aasiom@2026", process.env.SEED_DEMO_PASSWORD ?? ""].filter(Boolean);

export interface SessionUser {
  id: string; name: string; email: string; phone?: string; role: Role; title: string; linkedIds?: string[];
  /** The office set a temporary password: the app shows only the change-password screen until it is changed. */
  mustChangePassword?: boolean;
  /** Two-step sign-in is on for this account. */
  twoStep?: boolean;
}

/** "Email or mobile number" as typed at sign-in, normalised. Mobile numbers keep their last 10 digits. */
export function parseLogin(raw: string): { email: string } | { phone: string } | null {
  const v = raw.trim();
  if (v.includes("@")) return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? { email: v.toLowerCase() } : null;
  const d = v.replace(/\D/g, "");
  const ten = d.length === 12 && d.startsWith("91") ? d.slice(2) : d.length === 11 && d.startsWith("0") ? d.slice(1) : d;
  return /^[6-9]\d{9}$/.test(ten) ? { phone: ten } : null;
}

/**
 * Failure counter kept in the database (table login_failures), so limits survive restarts and deploys:
 * `max` failures inside the window block that key until the oldest one ages out.
 */
class LoginThrottle {
  constructor(private db: Db, private windowMs: number) {}
  /** Minutes left before `key` may try again, or 0. */
  async lockedFor(key: string, max: number, now = Date.now()): Promise<number> {
    const since = new Date(now - this.windowMs);
    const rows = await this.db.select({ at: loginFailures.at }).from(loginFailures)
      .where(and(eq(loginFailures.bucket, key), sql`${loginFailures.at} > ${since}`)).orderBy(sql`${loginFailures.at} desc`).limit(max);
    if (rows.length < max) return 0;
    const oldest = rows[max - 1].at.getTime();
    return Math.max(1, Math.ceil((oldest + this.windowMs - now) / 60000));
  }
  async fail(key: string) {
    await this.db.insert(loginFailures).values({ bucket: key, at: new Date() });
    // Housekeeping: now and then drop rows older than the window.
    if (Math.random() < 0.05) await this.db.delete(loginFailures).where(sql`${loginFailures.at} < ${new Date(Date.now() - this.windowMs)}`);
  }
  async clear(key: string) { await this.db.delete(loginFailures).where(eq(loginFailures.bucket, key)); }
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

  constructor(@Inject(DB) private readonly db: Db, @Inject(APP_CONFIG) private readonly cfg: AppConfig, private readonly audit: AuditService, private readonly fresh: FreshService) {
    this.throttle = new LoginThrottle(db, cfg.loginWindowMinutes * 60_000);
    this.devices = new DeviceTrust(cfg.deviceSecret, cfg.databaseUrl);
  }

  /** Lets an account that was slowed down by wrong passwords from unknown devices sign in again (office password reset). */
  async unlockAccount(userId: string) { await this.throttle.clear(`acct:${userId}`); }

  /**
   * Credential sign-in with an email or a mobile number. Returns the session token (for the cookie), the session
   * user and the new value of the known-device cookie. `deviceCookie` is the browser's current known-device cookie.
   * When two-step sign-in is on, `otp` must be the authenticator code or an unused recovery code.
   */
  async signIn(login: string, password: string, role: Role | undefined, ip?: string, userAgent?: string, deviceCookie?: string, otp?: string) {
    const id = parseLogin(login);
    const key = id ? ("email" in id ? id.email : id.phone) : login.trim().toLowerCase().slice(0, 200);
    const [row] = id ? await this.db
      .select({ user: users, membership: schoolMemberships })
      .from(users)
      .innerJoin(schoolMemberships, eq(schoolMemberships.userId, users.id))
      .innerJoin(schools, eq(schools.id, schoolMemberships.schoolId))
      .where(and("email" in id ? sql`lower(${users.email}) = ${id.email}` : eq(users.phone, id.phone), eq(schoolMemberships.status, "ACTIVE"), eq(schools.status, "ACTIVE")))
      .limit(1) : [];

    // A browser that has signed in to this account before has its own small limit; everyone else shares the account's
    // (keyed by the account, so its email and its mobile number share one limit).
    const known = row ? this.devices.parse(deviceCookie).find((e) => e.uid === row.user.id) : undefined;
    const bucket = known ? `dev:${known.uid}:${known.nonce}` : `acct:${row?.user.id ?? key}`;
    const max = known ? this.cfg.loginMaxFailures : this.cfg.loginAccountMaxFailures;
    const locked = await this.throttle.lockedFor(bucket, max);
    if (locked) {
      throw tooMany(`Too many failed attempts. Try again in ${locked} minute${locked === 1 ? "" : "s"}${known ? "" : ", or sign in on a device you have used before. The school office can also reset your password"}.`);
    }

    const ok = await verifyPassword(password, row?.user.passwordHash);
    // One generic message for every failure so the response does not reveal which part was wrong.
    if (!row || !ok || row.user.status !== "ACTIVE" || (role && row.membership.role !== role)) {
      await this.throttle.fail(bucket);
      this.log.warn(`Failed sign-in for ${key} from ${ip ?? "?"}${known ? " (known device)" : ""}`);
      throw unauthorized("Email / mobile number or password is incorrect");
    }
    // The published demo password is never accepted on the live site, even if an account still has it.
    if (this.cfg.nodeEnv === "production" && DEMO_PASSWORDS().includes(password)) {
      this.log.warn(`Blocked demo-password sign-in for ${key}`);
      throw unauthorized("This account still has the demo password. Ask the school office to set a new one in Settings → Users.");
    }
    // Second step: the authenticator code (or a recovery code) once the password is right.
    if (row.user.totpEnabledAt && row.user.totpSecret) {
      if (!otp?.trim()) throw new ApiException(401, "OTP_REQUIRED", "Enter the 6-digit code from your authenticator app.");
      if (!(await this.checkSecondStep(row.user.id, row.user.totpSecret, row.user.totpLastStep, otp))) {
        await this.throttle.fail(bucket);
        throw new ApiException(401, "OTP_INVALID", "That code is not right. Use the current code from your authenticator app, or a recovery code.");
      }
    }
    // The account-wide count is not reset here: a stranger's guesses still count after the owner signs in elsewhere.
    if (known) await this.throttle.clear(bucket);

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
  /** Authenticator code (no replay) or an unused recovery code. Uses the code up on success. */
  private async checkSecondStep(userId: string, secret: string, lastStep: number | null, otp: string) {
    const step = verifyTotp(secret, otp, lastStep);
    if (step != null) {
      // Conditional update: two requests racing with the same code cannot both win.
      const won = await this.db.update(users).set({ totpLastStep: step })
        .where(and(eq(users.id, userId), sql`(${users.totpLastStep} is null or ${users.totpLastStep} < ${step})`)).returning({ id: users.id });
      return won.length > 0;
    }
    const code = normalizeRecovery(otp);
    if (code.length !== 8) return false;
    const codes = await this.db.select().from(userRecoveryCodes).where(and(eq(userRecoveryCodes.userId, userId), isNull(userRecoveryCodes.usedAt)));
    for (const c of codes) {
      if (await verifyPassword(code, c.codeHash)) {
        const used = await this.db.update(userRecoveryCodes).set({ usedAt: new Date() }).where(and(eq(userRecoveryCodes.id, c.id), isNull(userRecoveryCodes.usedAt))).returning({ id: userRecoveryCodes.id });
        return used.length > 0;
      }
    }
    return false;
  }

  /* ----- two-step sign-in management (the user's own account) ----- */

  /** Starts setup: a new secret the user adds to their authenticator app. Not active until confirmed with a code. */
  async twoStepSetup(ctx: RequestCtx) {
    const [u] = await this.db.select().from(users).where(eq(users.id, ctx.userId));
    if (u.totpEnabledAt) throw badRequest("Two-step sign-in is already on");
    const secret = newTotpSecret();
    await this.db.update(users).set({ totpSecret: secret, totpLastStep: null }).where(eq(users.id, ctx.userId));
    const [school] = await this.db.select({ name: schools.name }).from(schools).where(eq(schools.id, ctx.schoolId));
    const account = u.email ?? u.phone ?? u.fullName;
    return { secret, otpauthUrl: otpauthUrl(secret, account, school?.name ?? "School OS"), account };
  }

  /** Confirms setup with a current code; returns ten recovery codes, shown once. */
  async twoStepEnable(ctx: RequestCtx, code: string) {
    const [u] = await this.db.select().from(users).where(eq(users.id, ctx.userId));
    if (u.totpEnabledAt) throw badRequest("Two-step sign-in is already on");
    if (!u.totpSecret) throw badRequest("Start the setup first");
    const step = verifyTotp(u.totpSecret, code, null);
    if (step == null) throw badRequest("That code is not right. Check the time on your phone and try the current code.");
    const codes = newRecoveryCodes();
    const hashes = await Promise.all(codes.map((c) => hashPassword(normalizeRecovery(c))));
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ totpEnabledAt: new Date(), totpLastStep: step }).where(eq(users.id, ctx.userId));
      await tx.delete(userRecoveryCodes).where(eq(userRecoveryCodes.userId, ctx.userId));
      await tx.insert(userRecoveryCodes).values(hashes.map((h) => ({ id: newId("rc"), userId: ctx.userId, codeHash: h })));
      await this.audit.record(tx, ctx, "UPDATE", "user", ctx.userId, "Turned on two-step sign-in");
    });
    return { recoveryCodes: codes };
  }

  /** Turns it off: needs the password and a current code (or a recovery code). */
  async twoStepDisable(ctx: RequestCtx, password: string, code: string) {
    const [u] = await this.db.select().from(users).where(eq(users.id, ctx.userId));
    if (!u.totpEnabledAt || !u.totpSecret) throw badRequest("Two-step sign-in is not on");
    if (!(await verifyPassword(password, u.passwordHash)) || !(await this.checkSecondStep(u.id, u.totpSecret, u.totpLastStep, code))) {
      await this.throttle.fail(`pw:${ctx.userId}`);
      throw badRequest("The password or the code is not right");
    }
    await this.clearTwoStep(ctx, ctx.userId, "Turned off two-step sign-in");
  }

  /** Removes two-step sign-in from an account (the user themself, or the office when a phone is lost). */
  async clearTwoStep(ctx: Pick<RequestCtx, "schoolId" | "userId" | "name"> & { ip?: string }, userId: string, note: string) {
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ totpSecret: null, totpEnabledAt: null, totpLastStep: null }).where(eq(users.id, userId));
      await tx.delete(userRecoveryCodes).where(eq(userRecoveryCodes.userId, userId));
      await this.audit.record(tx, ctx, "UPDATE", "user", userId, note);
    });
  }

  /** The signed-in caller. Remembered for a few seconds; any write (sign-out, password, account changes) forgets it at once. */
  async resolve(token: string, viaCookie: boolean, ip?: string): Promise<RequestCtx | null> {
    if (!token || token.length > 200) return null;
    const who = await this.fresh.get(`session:${hashToken(token)}`, 20_000, () => this.readSession(token));
    return who && { ...who, studentIds: [...who.studentIds], ip, viaCookie };
  }

  private async readSession(token: string): Promise<Omit<RequestCtx, "ip" | "viaCookie"> | null> {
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
    // Touch at most once a minute to keep writes cheap, without making the caller wait for it.
    if (now - row.session.lastSeenAt.getTime() > 60_000) {
      this.db.update(sessions).set({ lastSeenAt: new Date(now) }).where(eq(sessions.id, row.session.id)).catch(() => { /* the next request tries again */ });
    }
    const role = row.membership.role;
    const studentIds = role === "PARENT" || role === "STUDENT"
      ? (await this.db.select({ id: userStudentLinks.studentId }).from(userStudentLinks)
        .where(and(eq(userStudentLinks.userId, row.user.id), eq(userStudentLinks.schoolId, row.session.schoolId)))
        .orderBy(userStudentLinks.studentId)).map((r) => r.id)
      : [];
    return {
      sessionId: row.session.id, schoolId: row.session.schoolId, userId: row.user.id, name: row.user.fullName,
      email: row.user.email ?? "", phone: row.user.phone ?? undefined, role, title: row.membership.title, staffId: row.membership.staffId ?? undefined,
      studentIds, mustChangePassword: row.user.mustChangePassword, twoStep: !!row.user.totpEnabledAt,
    };
  }

  /** A signed-in user changes their own password. Other sessions of this user are signed out; this one stays. */
  async changePassword(ctx: RequestCtx, current: string, next: string) {
    const bucket = `pw:${ctx.userId}`, max = this.cfg.loginMaxFailures;
    const locked = await this.throttle.lockedFor(bucket, max);
    if (locked) throw tooMany(`Too many wrong passwords. Try again in ${locked} minute${locked === 1 ? "" : "s"}.`);
    const [u] = await this.db.select().from(users).where(eq(users.id, ctx.userId));
    if (!u || !(await verifyPassword(current, u.passwordHash))) { await this.throttle.fail(bucket); throw badRequest("Your current password is not correct"); }
    await this.throttle.clear(bucket);
    const problem = passwordProblem(next);
    if (problem) throw badRequest(problem);
    if (current === next) throw badRequest("Choose a password different from the current one");
    const passwordHash = await hashPassword(next);
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash, mustChangePassword: false }).where(eq(users.id, ctx.userId));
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
    return {
      id: ctx.userId, name: ctx.name, email: ctx.email, ...(ctx.phone ? { phone: ctx.phone } : {}), role: ctx.role, title: ctx.title,
      ...(linkedIds ? { linkedIds } : {}), ...(ctx.mustChangePassword ? { mustChangePassword: true } : {}), ...(ctx.twoStep ? { twoStep: true } : {}),
    };
  }
}
