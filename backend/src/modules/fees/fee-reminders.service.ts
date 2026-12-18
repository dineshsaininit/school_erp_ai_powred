import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { addDays, newId, sum, todayIn } from "../../common/util";
import type { AppConfig } from "../../config";
import { DB, type Db } from "../../database/db";
import { auditEvents, familyMessages, feeInvoices, schoolMemberships, schoolProfile, students, userStudentLinks, users } from "../../database/schema";
import { APP_CONFIG } from "../auth/auth.service";

export const REMINDER_KIND = "FEE_OVERDUE";
const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/**
 * "If a student's fees are overdue, message the parents automatically." Messages appear in the parent's login.
 * SMS / WhatsApp need a paid provider account; until then the office sends WhatsApp with one click from the dues list.
 */
@Injectable()
export class FeeRemindersService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger("FeeReminders");
  private timers: NodeJS.Timeout[] = [];
  constructor(@Inject(DB) private readonly db: Db, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  onModuleInit() {
    if (!this.config.aiScheduler) return; // the server's one switch for scheduled jobs
    const go = () => { this.daily().catch((e) => this.log.warn(`Overdue messages failed: ${e instanceof Error ? e.message : e}`)); };
    this.timers = [setTimeout(go, 120_000), setInterval(go, 6 * 60 * 60 * 1000)];
    for (const t of this.timers) t.unref?.();
  }
  onModuleDestroy() { for (const t of this.timers) clearTimeout(t); }

  /** Every school that switched automatic messages on. */
  async daily() {
    for (const p of await this.db.select().from(schoolProfile).where(eq(schoolProfile.autoFeeReminders, true))) {
      const [admin] = await this.db.select({ id: schoolMemberships.userId }).from(schoolMemberships)
        .where(and(eq(schoolMemberships.schoolId, p.schoolId), eq(schoolMemberships.role, "SCHOOL_ADMIN"), eq(schoolMemberships.status, "ACTIVE"))).orderBy(asc(schoolMemberships.createdAt)).limit(1);
      if (admin) await this.run(p.schoolId, admin.id, "Automatic message", p.feeReminderDays);
    }
  }

  /** One message per child with overdue fees, unless one was sent in the last `everyDays` days. */
  async run(schoolId: string, userId: string, actor: string, everyDays: number, opts: { dryRun?: boolean } = {}) {
    const today = todayIn();
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"fee-reminders:" + schoolId}))`); // never twice at once
      const rows = await tx.select({ i: feeInvoices, name: students.fullName }).from(feeInvoices).innerJoin(students, eq(students.id, feeInvoices.studentId))
        .where(and(eq(feeInvoices.schoolId, schoolId), eq(students.status, "ACTIVE"), lt(feeInvoices.dueDate, today), sql`${feeInvoices.amount} - ${feeInvoices.concession} - ${feeInvoices.paid} > 0`)).orderBy(asc(feeInvoices.dueDate));
      const by = new Map<string, typeof rows>();
      for (const r of rows) by.set(r.i.studentId, [...(by.get(r.i.studentId) ?? []), r]);
      const ids = [...by.keys()];
      const recent = new Set(ids.length ? (await tx.select({ s: familyMessages.studentId }).from(familyMessages)
        .where(and(eq(familyMessages.schoolId, schoolId), eq(familyMessages.kind, REMINDER_KIND), inArray(familyMessages.studentId, ids), gte(familyMessages.createdAt, new Date(`${addDays(today, 1 - everyDays)}T00:00:00+05:30`))))).map((r) => r.s) : []);
      const withLogin = new Set(ids.length ? (await tx.select({ s: userStudentLinks.studentId }).from(userStudentLinks).innerJoin(users, eq(users.id, userStudentLinks.userId))
        .innerJoin(schoolMemberships, and(eq(schoolMemberships.userId, users.id), eq(schoolMemberships.schoolId, schoolId)))
        .where(and(inArray(userStudentLinks.studentId, ids), eq(users.status, "ACTIVE"), eq(schoolMemberships.role, "PARENT"), eq(schoolMemberships.status, "ACTIVE")))).map((r) => r.s) : []);
      const send = ids.filter((id) => !recent.has(id));
      const out = { overdueStudents: ids.length, messages: send.length, sentRecently: recent.size, withoutParentLogin: ids.filter((id) => !withLogin.has(id)).length };
      if (opts.dryRun || !send.length) return out;
      const values = send.map((id) => {
        const mine = by.get(id)!, total = sum(mine.map((r) => r.i.amount - r.i.concession - r.i.paid));
        const lines = mine.map((r) => `• ${r.i.installment}: ${inr(r.i.amount - r.i.concession - r.i.paid)}`).join("\n");
        return { id: newId("fm"), schoolId, studentId: id, kind: REMINDER_KIND, language: "en", approvedBy: userId, title: `Fees overdue: ${inr(total)}`,
          body: `Dear Parent,\nThe following fees of ${mine[0].name} are overdue:\n${lines}\nTotal pending: ${inr(total)}.\nPlease pay at the earliest. If you have already paid, please ignore this message or show the receipt at the school office.` };
      });
      for (let k = 0; k < values.length; k += 500) await tx.insert(familyMessages).values(values.slice(k, k + 500));
      await tx.insert(auditEvents).values({ id: newId("au"), schoolId, actorUserId: userId, actor, action: "CREATE", entity: "family_message", summary: `Overdue fee messages sent for ${send.length} students` });
      return out;
    });
  }
}
