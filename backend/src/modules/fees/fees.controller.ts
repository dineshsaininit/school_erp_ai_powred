import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Query } from "@nestjs/common";
import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { AuditService } from "../../common/audit.service";
import { Ctx, type RequestCtx, RequirePermission } from "../../common/context";
import { badRequest, conflict, forbidden, notFound, ZodPipe } from "../../common/errors";
import { CountersService } from "../../common/counters.service";
import { LookupsService } from "../../common/lookups.service";
import { can } from "../../common/permissions";
import { ScopeService } from "../../common/scope.service";
import { newId, pageOf, sum, todayIn } from "../../common/util";
import { zDate, zId, zOpt, zPage } from "../../common/validation";
import { DB, type Db } from "../../database/db";
import { academicYears, enrollments, feeComponents, feeInvoices, grades, guardians, payments, schoolProfile, studentGuardians, students } from "../../database/schema";
import { FeeRemindersService } from "./fee-reminders.service";
import { invoiceOut, invoiceStatus, paymentOut } from "../students/students.service";

const zMode = z.enum(["CASH", "UPI", "CARD", "CHEQUE", "NET_BANKING"]);
const InvoiceQuery = z.object({ status: zOpt(z.enum(["PAID", "PARTIAL", "PENDING", "OVERDUE"])), q: zOpt(z.string().max(100)), studentId: zOpt(zId), gradeId: zOpt(zId), ...zPage });
const PaymentQuery = z.object({ studentId: zOpt(zId), ...zPage });
const Collect = z.object({
  invoiceId: zId, amount: z.number().int().positive().max(10_000_000), mode: zMode,
  /** UPI/bank transaction number or cheque number. Required for every mode except cash (handoff A02). */
  reference: z.string().trim().max(60).optional(),
}).strict().refine((b) => b.mode === "CASH" || (b.reference ?? "").length >= 4, { message: "Enter the UPI / bank transaction number or cheque number", path: ["reference"] });
const zFreq = z.enum(["ANNUAL", "TERM", "ONE_TIME"]);
const ComponentCreate = z.object({ name: z.string().trim().min(1).max(80), amount: z.number().int().min(0).max(10_000_000), frequency: zFreq, optional: z.boolean().optional() }).strict();
const ComponentPatch = ComponentCreate.partial().strict();
const Generate = z.object({
  gradeId: zOpt(zId),
  /** Total fee per student for the year; split equally across the installments (remainder on the first). */
  annualAmount: z.number().int().positive().max(10_000_000),
  /** Amounts may be set per installment (all of them, adding up to the yearly fee); without amounts the fee is split equally. */
  installments: z.array(z.object({ name: z.string().trim().min(1).max(40), dueDate: zDate, amount: z.number().int().positive().max(10_000_000).optional() })).min(1).max(12),
  dryRun: z.boolean().optional(),
}).strict().refine((g) => new Set(g.installments.map((i) => i.name.toLowerCase())).size === g.installments.length, "Installment names must be different")
  .refine((g) => g.installments.every((i) => i.amount === undefined) || g.installments.reduce((a, i) => a + (i.amount ?? NaN), 0) === g.annualAmount, "Installment amounts must add up to the yearly fee");
const zInstallment = z.string().trim().min(1).max(60), zMoney = z.number().int().min(0).max(10_000_000);
/** Fee for one student: late admission, a special arrangement, or a one-time full payment. */
const Custom = z.object({
  studentId: zId, staffConcession: z.boolean().optional(), note: z.string().trim().max(200).optional(),
  items: z.array(z.object({ installment: zInstallment, dueDate: zDate, amount: zMoney.positive() }).strict()).min(1).max(12),
}).strict().refine((g) => new Set(g.items.map((i) => i.installment.toLowerCase())).size === g.items.length, "Installment names must be different");
const InvoicePatch = z.object({ installment: zInstallment.optional(), dueDate: zDate.optional(), amount: zMoney.optional(), concession: zMoney.optional(), note: z.string().trim().max(300).nullable().optional() }).strict();
const Ward = z.object({ isStaffWard: z.boolean(), updateBills: z.boolean().default(true) }).strict();
const Remind = z.object({ dryRun: z.boolean().optional() }).strict();
const wardConcession = (amount: number, percent: number) => Math.round((amount * percent) / 100);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

@Controller("fees")
export class FeesController {
  constructor(
    @Inject(DB) private readonly db: Db, private readonly audit: AuditService, private readonly scope: ScopeService,
    private readonly lookups: LookupsService, private readonly counters: CountersService,
    private readonly reminders: FeeRemindersService,
  ) {}

  private async profile(schoolId: string) {
    const [p] = await this.db.select().from(schoolProfile).where(eq(schoolProfile.schoolId, schoolId));
    return { wardPercent: p?.staffWardPercent ?? 35, everyDays: p?.feeReminderDays ?? 7 };
  }
  private async currentYear(schoolId: string) {
    const [year] = await this.db.select().from(academicYears).where(and(eq(academicYears.schoolId, schoolId), eq(academicYears.isCurrent, true)));
    if (!year) throw badRequest("Set a current academic year first");
    return year;
  }

  /** Student name, admission number and class label for each student id. */
  private async studentInfo(schoolId: string, ids?: string[]) {
    const [st, ens, lk] = await Promise.all([
      this.db.select({ id: students.id, fullName: students.fullName, admissionNumber: students.admissionNumber }).from(students)
        .where(and(eq(students.schoolId, schoolId), ids ? inArray(students.id, ids.length ? ids : ["-"]) : undefined)),
      this.db.select({ studentId: enrollments.studentId, sectionId: enrollments.sectionId, gradeId: enrollments.gradeId, status: enrollments.status }).from(enrollments)
        .where(and(eq(enrollments.schoolId, schoolId), ids ? inArray(enrollments.studentId, ids.length ? ids : ["-"]) : undefined)).orderBy(asc(enrollments.startDate)),
      this.lookups.load(schoolId),
    ]);
    const enr = new Map<string, (typeof ens)[number]>();
    for (const e of ens) if (!enr.has(e.studentId) || e.status === "ACTIVE" || enr.get(e.studentId)!.status !== "ACTIVE") enr.set(e.studentId, e);
    return new Map(st.map((s) => [s.id, { studentName: s.fullName, admissionNumber: s.admissionNumber, className: lk.label(enr.get(s.id)?.sectionId), gradeId: enr.get(s.id)?.gradeId }]));
  }

  @RequirePermission("fees:summary")
  @Get("summary")
  async summary(@Ctx() ctx: RequestCtx) {
    const sid = ctx.schoolId, today = todayIn();
    const [all, pays, info, lk, [year]] = await Promise.all([
      this.db.select().from(feeInvoices).where(eq(feeInvoices.schoolId, sid)),
      this.db.select().from(payments).where(eq(payments.schoolId, sid)),
      this.studentInfo(sid),
      this.lookups.load(sid),
      this.db.select().from(academicYears).where(and(eq(academicYears.schoolId, sid), eq(academicYears.isCurrent, true))),
    ]);
    const net = (i: (typeof all)[number]) => i.amount - i.concession;
    const due = (i: (typeof all)[number]) => Math.max(0, net(i) - i.paid);
    // This year's figures only; invoices without a year are from before years were recorded (= this year).
    const inv = all.filter((i) => !i.academicYearId || i.academicYearId === year?.id);
    const past = all.filter((i) => i.academicYearId && i.academicYearId !== year?.id);
    const overdue = sum(inv.filter((i) => i.dueDate < today).map(due)) + sum(past.map(due));
    // Months from the academic year's start to this month.
    const months: { month: string; collected: number }[] = [];
    if (year) {
      for (let d = new Date(year.startDate.slice(0, 7) + "-01T00:00:00Z"); d.toISOString().slice(0, 7) <= today.slice(0, 7); d.setUTCMonth(d.getUTCMonth() + 1)) {
        const ym = d.toISOString().slice(0, 7);
        months.push({ month: MONTHS[d.getUTCMonth()], collected: sum(pays.filter((p) => p.date.startsWith(ym)).map((p) => p.amount)) });
      }
    }
    const modeTotals = new Map<string, number>();
    for (const p of pays) modeTotals.set(p.mode, (modeTotals.get(p.mode) ?? 0) + p.amount);
    const grades = [...lk.grade.values()].filter((g) => g.academicYearId === year?.id).sort((a, b) => a.displayOrder - b.displayOrder);
    return {
      billed: sum(inv.map(net)),
      collected: sum(inv.map((i) => i.paid)),
      overdue,
      concessions: sum(inv.map((i) => i.concession)),
      today: sum(pays.filter((p) => p.date === today).map((p) => p.amount)),
      months,
      modes: [...modeTotals].map(([mode, amount]) => ({ mode, amount })).sort((a, b) => b.amount - a.amount),
      byGrade: grades.map((g) => {
        const gi = inv.filter((i) => info.get(i.studentId)?.gradeId === g.id);
        const gp = past.filter((i) => info.get(i.studentId)?.gradeId === g.id), open = [...gi, ...gp].filter((i) => due(i) > 0);
        return {
          grade: g.name.replace("Class ", ""), billed: sum(gi.map(net)), collected: sum(gi.map((i) => i.paid)),
          gradeId: g.id, name: g.name, students: new Set(gi.map((i) => i.studentId)).size, concession: sum(gi.map((i) => i.concession)), pending: sum(gi.map(due)), pastDues: sum(gp.map(due)),
          overdue: sum(open.filter((i) => i.dueDate < today).map(due)), studentsWithDues: new Set(open.map((i) => i.studentId)).size,
        };
      }),
      defaulters: new Set([...inv, ...past].filter((i) => due(i) > 0 && i.dueDate < today).map((i) => i.studentId)).size,
      /** Unpaid fees of earlier academic years (included in overdue). */
      pastDues: sum(past.map(due)),
      year: year?.label ?? "",
    };
  }

  @RequirePermission("fees:read")
  @Get("invoices")
  async invoices(@Ctx() ctx: RequestCtx, @Query(new ZodPipe(InvoiceQuery)) p: z.infer<typeof InvoiceQuery>) {
    const only = this.scope.studentIds(ctx);
    const ids = only ?? (p.studentId ? [p.studentId] : undefined);
    const [inv, info] = await Promise.all([
      this.db.select().from(feeInvoices).where(and(eq(feeInvoices.schoolId, ctx.schoolId), ids ? inArray(feeInvoices.studentId, ids.length ? ids : ["-"]) : undefined)),
      this.studentInfo(ctx.schoolId, ids),
    ]);
    const today = todayIn();
    // The office sends WhatsApp reminders from this list, so it needs the parent's mobile number.
    const phones = new Map<string, string>();
    if (can(ctx.role, "fees:collect")) {
      const gs = await this.db.select({ s: studentGuardians.studentId, phone: guardians.phone, primary: studentGuardians.isPrimary }).from(studentGuardians).innerJoin(guardians, eq(guardians.id, studentGuardians.guardianId))
        .where(and(eq(studentGuardians.schoolId, ctx.schoolId), eq(studentGuardians.status, "ACTIVE"), ids ? inArray(studentGuardians.studentId, ids.length ? ids : ["-"]) : undefined));
      for (const g of gs) if (g.phone && (g.primary || !phones.has(g.s))) phones.set(g.s, g.phone);
    }
    let rows = inv.filter((i) => !p.gradeId || info.get(i.studentId)?.gradeId === p.gradeId).map((i) => {
      const s = info.get(i.studentId);
      return { ...invoiceOut(i, today), ...(phones.has(i.studentId) ? { guardianPhone: phones.get(i.studentId) } : {}), studentName: s?.studentName ?? "", admissionNumber: s?.admissionNumber ?? "", className: s?.className ?? "—", balance: i.amount - i.concession - i.paid };
    });
    if (p.status) rows = rows.filter((r) => r.status === p.status);
    if (p.q) { const q = p.q.toLowerCase(); rows = rows.filter((r) => r.studentName.toLowerCase().includes(q) || r.admissionNumber.toLowerCase().includes(q)); }
    rows.sort((a, b) => b.balance - a.balance || a.dueDate.localeCompare(b.dueDate));
    return pageOf(rows, p.page, p.pageSize);
  }

  @RequirePermission("fees:read")
  @Get("payments")
  async payments(@Ctx() ctx: RequestCtx, @Query(new ZodPipe(PaymentQuery)) p: z.infer<typeof PaymentQuery>) {
    const only = this.scope.studentIds(ctx);
    const ids = only ?? (p.studentId ? [p.studentId] : undefined);
    const [rows, info] = await Promise.all([
      this.db.select().from(payments).where(and(eq(payments.schoolId, ctx.schoolId), ids ? inArray(payments.studentId, ids.length ? ids : ["-"]) : undefined))
        .orderBy(desc(payments.date), desc(payments.createdAt)),
      this.studentInfo(ctx.schoolId, ids),
    ]);
    return pageOf(rows.map((x) => {
      const s = info.get(x.studentId);
      return { ...paymentOut(x), studentName: s?.studentName ?? "", admissionNumber: s?.admissionNumber ?? "", className: s?.className ?? "—" };
    }), p.page, p.pageSize);
  }

  /**
   * Everything a printed fee receipt needs for one payment: student and guardian, the installment it was paid
   * against (with what was paid before it and the balance left after it), and the academic year.
   * Parents and students can only open receipts of their own children / themselves.
   */
  @RequirePermission("fees:read")
  @Get("payments/:id/receipt")
  async receipt(@Ctx() ctx: RequestCtx, @Param("id") id: string) {
    const [p] = await this.db.select().from(payments).where(and(eq(payments.id, id), eq(payments.schoolId, ctx.schoolId)));
    if (!p) throw notFound("Receipt");
    const only = this.scope.studentIds(ctx);
    if (only && !only.includes(p.studentId)) throw forbidden("You can only view your own receipts");
    const [[inv], [st], ens, gs, onInv, info] = await Promise.all([
      this.db.select().from(feeInvoices).where(and(eq(feeInvoices.id, p.invoiceId), eq(feeInvoices.schoolId, ctx.schoolId))),
      this.db.select({ fullName: students.fullName, admissionNumber: students.admissionNumber }).from(students).where(and(eq(students.id, p.studentId), eq(students.schoolId, ctx.schoolId))),
      this.db.select({ academicYearId: enrollments.academicYearId, rollNumber: enrollments.rollNumber, status: enrollments.status, label: academicYears.label })
        .from(enrollments).innerJoin(academicYears, eq(academicYears.id, enrollments.academicYearId))
        .where(and(eq(enrollments.schoolId, ctx.schoolId), eq(enrollments.studentId, p.studentId))).orderBy(asc(enrollments.startDate)),
      this.db.select({ fullName: guardians.fullName, phone: guardians.phone, relationship: studentGuardians.relationship, isPrimary: studentGuardians.isPrimary })
        .from(studentGuardians).innerJoin(guardians, eq(guardians.id, studentGuardians.guardianId))
        .where(and(eq(studentGuardians.schoolId, ctx.schoolId), eq(studentGuardians.studentId, p.studentId), eq(studentGuardians.status, "ACTIVE"))),
      this.db.select().from(payments).where(and(eq(payments.schoolId, ctx.schoolId), eq(payments.invoiceId, p.invoiceId))).orderBy(asc(payments.date), asc(payments.createdAt)),
      this.studentInfo(ctx.schoolId, [p.studentId]),
    ]);
    if (!inv || !st) throw notFound("Invoice");
    const years = await this.db.select({ id: academicYears.id, label: academicYears.label }).from(academicYears).where(eq(academicYears.schoolId, ctx.schoolId));
    // Enrollment at the time of payment: the one whose year was current then is not stored, so use the active one, else the latest.
    const en = ens.find((e) => e.status === "ACTIVE") ?? ens.at(-1);
    const g = gs.find((x) => x.isPrimary) ?? gs.find((x) => x.relationship === "FATHER") ?? gs.find((x) => x.relationship === "MOTHER") ?? gs[0];
    const idx = onInv.findIndex((x) => x.id === p.id);
    // invoice.paid also holds amounts received before the school used this system (imported), which have no
    // receipt here; so work back from the invoice total instead of adding up receipts.
    const paidAfter = inv.paid - sum(onInv.slice(idx + 1).map((x) => x.amount));
    const paidBefore = Math.max(0, paidAfter - p.amount);
    const net = inv.amount - inv.concession;
    return {
      ...paymentOut(p),
      time: p.createdAt.toISOString(),
      studentName: st.fullName,
      admissionNumber: st.admissionNumber,
      className: info.get(p.studentId)?.className ?? "—",
      rollNumber: en?.rollNumber ?? null,
      academicYear: (inv.academicYearId && years.find((y) => y.id === inv.academicYearId)?.label) || en?.label || "",
      guardian: g ? { name: g.fullName, relationship: g.relationship, phone: g.phone ?? "" } : null,
      invoice: { installment: inv.installment, dueDate: inv.dueDate, amount: inv.amount, concession: inv.concession, net, note: inv.note ?? "" },
      paidBefore,
      balanceAfter: Math.max(0, net - paidAfter),
      /** Received before this system was used (imported from the fee register); part of paidBefore. */
      paidOutside: Math.max(0, inv.paid - sum(onInv.map((x) => x.amount))),
      earlier: onInv.slice(0, Math.max(0, idx)).map((x) => ({ receiptNo: x.receiptNo, date: x.date, amount: x.amount })),
    };
  }

  @RequirePermission("fees:read")
  @Get("components")
  async components(@Ctx() ctx: RequestCtx) {
    const rows = await this.db.select().from(feeComponents).where(eq(feeComponents.schoolId, ctx.schoolId)).orderBy(asc(feeComponents.id));
    return rows.map(({ schoolId: _s, ...c }) => c);
  }

  @RequirePermission("fees:bill")
  @Post("components")
  async addComponent(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(ComponentCreate)) b: z.infer<typeof ComponentCreate>) {
    return this.db.transaction(async (tx) => {
      const [c] = await tx.insert(feeComponents).values({ id: newId("fc"), schoolId: ctx.schoolId, name: b.name, amount: b.amount, frequency: b.frequency, optional: !!b.optional }).returning();
      await this.audit.record(tx, ctx, "CREATE", "fee_component", c.id, `Added fee component ${c.name} (₹${c.amount.toLocaleString("en-IN")})`);
      const { schoolId: _s, ...out } = c;
      return out;
    });
  }

  @RequirePermission("fees:bill")
  @Patch("components/:id")
  async editComponent(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(ComponentPatch)) b: z.infer<typeof ComponentPatch>) {
    return this.db.transaction(async (tx) => {
      const [c] = await tx.update(feeComponents).set(b).where(and(eq(feeComponents.id, id), eq(feeComponents.schoolId, ctx.schoolId))).returning();
      if (!c) throw notFound("Fee component");
      await this.audit.record(tx, ctx, "UPDATE", "fee_component", id, `Updated fee component ${c.name} (₹${c.amount.toLocaleString("en-IN")})`);
      const { schoolId: _s, ...out } = c;
      return out;
    });
  }

  /**
   * Bills the students of the current academic year (one class, or all): one invoice per installment.
   * A student who already has an invoice with the same installment name is skipped for that installment,
   * so running it again never bills anyone twice. dryRun returns the counts without creating anything.
   */
  @RequirePermission("fees:bill")
  @Post("invoices/generate")
  async generate(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(Generate)) b: z.infer<typeof Generate>) {
    const [year] = await this.db.select().from(academicYears).where(and(eq(academicYears.schoolId, ctx.schoolId), eq(academicYears.isCurrent, true)));
    if (!year) throw badRequest("Set a current academic year first");
    const today = todayIn();
    const n = b.installments.length;
    const base = Math.floor(b.annualAmount / n);
    const amounts = b.installments.map((x, i) => x.amount ?? base + (i === 0 ? b.annualAmount - base * n : 0));
    const { wardPercent } = await this.profile(ctx.schoolId);
    return this.db.transaction(async (tx) => {
      const ens = await tx.select({ studentId: enrollments.studentId, ward: students.isStaffWard }).from(enrollments).innerJoin(students, eq(students.id, enrollments.studentId))
        .where(and(eq(enrollments.schoolId, ctx.schoolId), eq(enrollments.academicYearId, year.id), eq(enrollments.status, "ACTIVE"), b.gradeId ? eq(enrollments.gradeId, b.gradeId) : undefined));
      const ids = [...new Set(ens.map((e) => e.studentId))];
      const wards = new Set(ens.filter((e) => e.ward).map((e) => e.studentId));
      // Only this year's installments count as "already billed" (next year's "Installment 1" is a new bill).
      const have = ids.length ? await tx.select({ studentId: feeInvoices.studentId, installment: feeInvoices.installment }).from(feeInvoices)
        .where(and(eq(feeInvoices.schoolId, ctx.schoolId), inArray(feeInvoices.studentId, ids), or(eq(feeInvoices.academicYearId, year.id), isNull(feeInvoices.academicYearId)))) : [];
      const billed = new Set(have.map((h) => `${h.studentId}|${h.installment.toLowerCase()}`));
      const rows: (typeof feeInvoices.$inferInsert)[] = [];
      let skipped = 0;
      for (const sid of ids) b.installments.forEach((ins, i) => {
        if (billed.has(`${sid}|${ins.name.toLowerCase()}`)) { skipped++; return; }
        rows.push({ id: newId("inv"), schoolId: ctx.schoolId, studentId: sid, academicYearId: year.id, installment: ins.name, dueDate: ins.dueDate, amount: amounts[i],
          concession: wards.has(sid) ? wardConcession(amounts[i], wardPercent) : 0, note: wards.has(sid) ? `Staff ward concession ${wardPercent}%` : null,
          paid: 0, status: ins.dueDate < today ? "OVERDUE" : "PENDING" });
      });
      const out = { students: ids.length, invoices: rows.length, skipped, perStudent: b.annualAmount, perInstallment: amounts, staffWards: wards.size, staffWardPercent: wardPercent };
      if (b.dryRun || !rows.length) return out;
      for (let i = 0; i < rows.length; i += 500) await tx.insert(feeInvoices).values(rows.slice(i, i + 500));
      const [g] = b.gradeId ? await tx.select({ name: grades.name }).from(grades).where(and(eq(grades.id, b.gradeId), eq(grades.schoolId, ctx.schoolId))) : [];
      const scope = b.gradeId ? g?.name ?? b.gradeId : "all classes";
      await this.audit.record(tx, ctx, "CREATE", "fee_invoice", year.id,
        `Billed ${scope}: ${rows.length} invoices for ${ids.length} students (₹${b.annualAmount.toLocaleString("en-IN")} per student in ${n} installment${n > 1 ? "s" : ""})`);
      return out;
    });
  }

  /** Removes a fee head that the school does not charge (bills already made are not affected). */
  @RequirePermission("fees:bill")
  @Delete("components/:id")
  async removeComponent(@Ctx() ctx: RequestCtx, @Param("id") id: string) {
    return this.db.transaction(async (tx) => {
      const [c] = await tx.delete(feeComponents).where(and(eq(feeComponents.id, id), eq(feeComponents.schoolId, ctx.schoolId))).returning();
      if (!c) throw notFound("Fee component");
      await this.audit.record(tx, ctx, "ARCHIVE", "fee_component", id, `Removed fee component ${c.name}`);
      return { ok: true };
    });
  }

  /** Custom fee for one student, in any number of installments (late admission, special arrangement). */
  @RequirePermission("fees:bill")
  @Post("invoices")
  async custom(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(Custom)) b: z.infer<typeof Custom>) {
    const year = await this.currentYear(ctx.schoolId), { wardPercent } = await this.profile(ctx.schoolId), today = todayIn();
    return this.db.transaction(async (tx) => {
      const [st] = await tx.select().from(students).where(and(eq(students.id, b.studentId), eq(students.schoolId, ctx.schoolId))).for("update");
      if (!st) throw notFound("Student");
      const have = new Set((await tx.select({ n: feeInvoices.installment }).from(feeInvoices)
        .where(and(eq(feeInvoices.studentId, st.id), or(eq(feeInvoices.academicYearId, year.id), isNull(feeInvoices.academicYearId))))).map((x) => x.n.toLowerCase()));
      const dup = b.items.find((i) => have.has(i.installment.toLowerCase()));
      if (dup) throw conflict(`${st.fullName} already has a fee called "${dup.installment}" this year. Use another name or edit that fee.`);
      const ward = b.staffConcession ?? st.isStaffWard;
      const rows = await tx.insert(feeInvoices).values(b.items.map((i) => {
        const x = { amount: i.amount, concession: ward ? wardConcession(i.amount, wardPercent) : 0, paid: 0, dueDate: i.dueDate };
        return { id: newId("inv"), schoolId: ctx.schoolId, studentId: st.id, academicYearId: year.id, installment: i.installment, ...x, status: invoiceStatus(x, today),
          note: [b.note, ward && `Staff ward concession ${wardPercent}%`].filter(Boolean).join("; ") || null };
      })).returning();
      await this.audit.record(tx, ctx, "CREATE", "fee_invoice", st.id, `Custom fee for student ${st.id}: ${rows.map((r) => `${r.installment} ₹${r.amount - r.concession}`).join(", ")}`);
      return rows.map((r) => invoiceOut(r, today));
    });
  }

  /** Changes one student's fee: name, date, amount or concession. It can never go below what is already paid. */
  @RequirePermission("fees:bill")
  @Patch("invoices/:id")
  async editInvoice(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(InvoicePatch)) b: z.infer<typeof InvoicePatch>) {
    return this.db.transaction(async (tx) => {
      const [i] = await tx.select().from(feeInvoices).where(and(eq(feeInvoices.id, id), eq(feeInvoices.schoolId, ctx.schoolId))).for("update");
      if (!i) throw notFound("Fee");
      const n = { ...i, ...b };
      if (n.concession > n.amount) throw badRequest("The concession cannot be more than the fee");
      if (n.amount - n.concession < i.paid) throw badRequest(`₹${i.paid.toLocaleString("en-IN")} is already paid, so the fee cannot be lower than that`);
      if (b.installment && b.installment.toLowerCase() !== i.installment.toLowerCase()) {
        const same = await tx.select({ n: feeInvoices.installment, y: feeInvoices.academicYearId }).from(feeInvoices).where(eq(feeInvoices.studentId, i.studentId));
        if (same.some((x) => x.y === i.academicYearId && x.n.toLowerCase() === b.installment!.toLowerCase())) throw conflict("This student already has a fee with that name");
      }
      const [u] = await tx.update(feeInvoices).set({ ...b, status: invoiceStatus(n) }).where(eq(feeInvoices.id, id)).returning();
      await this.audit.record(tx, ctx, "UPDATE", "fee_invoice", id, `Changed fee ${id}: ₹${i.amount} less ₹${i.concession}, due ${i.dueDate} → ₹${u.amount} less ₹${u.concession}, due ${u.dueDate}`);
      return invoiceOut(u);
    });
  }

  @RequirePermission("fees:bill")
  @Delete("invoices/:id")
  async removeInvoice(@Ctx() ctx: RequestCtx, @Param("id") id: string) {
    return this.db.transaction(async (tx) => {
      const [i] = await tx.select().from(feeInvoices).where(and(eq(feeInvoices.id, id), eq(feeInvoices.schoolId, ctx.schoolId))).for("update");
      if (!i) throw notFound("Fee");
      if (i.paid > 0) throw conflict("Money is already received against this fee, so it cannot be removed");
      await tx.delete(feeInvoices).where(eq(feeInvoices.id, id));
      await this.audit.record(tx, ctx, "ARCHIVE", "fee_invoice", id, `Removed unpaid fee "${i.installment}" (₹${i.amount - i.concession}) of student ${i.studentId}`);
      return { ok: true };
    });
  }

  /** Marks a child of staff. This year's fees that have no concession yet get the staff concession, where the amount paid allows it. */
  @RequirePermission("fees:bill")
  @Post("students/:id/staff-ward")
  async staffWard(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(Ward)) b: z.infer<typeof Ward>) {
    const year = await this.currentYear(ctx.schoolId), { wardPercent } = await this.profile(ctx.schoolId);
    return this.db.transaction(async (tx) => {
      const [st] = await tx.update(students).set({ isStaffWard: b.isStaffWard }).where(and(eq(students.id, id), eq(students.schoolId, ctx.schoolId))).returning({ id: students.id });
      if (!st) throw notFound("Student");
      let updated = 0, skipped = 0;
      if (b.isStaffWard && b.updateBills) {
        const inv = await tx.select().from(feeInvoices).where(and(eq(feeInvoices.studentId, id), or(eq(feeInvoices.academicYearId, year.id), isNull(feeInvoices.academicYearId)))).for("update");
        for (const i of inv) {
          const concession = wardConcession(i.amount, wardPercent);
          if (i.concession || i.amount - concession < i.paid) { skipped++; continue; }
          await tx.update(feeInvoices).set({ concession, note: [i.note, `Staff ward concession ${wardPercent}%`].filter(Boolean).join("; ").slice(0, 300), status: invoiceStatus({ ...i, concession }) }).where(eq(feeInvoices.id, i.id));
          updated++;
        }
      }
      await this.audit.record(tx, ctx, "UPDATE", "student", id, b.isStaffWard ? `Marked student ${id} as staff ward (${wardPercent}% on ${updated} fees)` : `Removed staff ward mark of student ${id}`);
      return { updated, skipped, percent: wardPercent };
    });
  }

  /** Sends the overdue message now (dryRun: only counts). The automatic daily run uses the same code. */
  @RequirePermission("fees:collect")
  @Post("overdue-messages")
  async remind(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(Remind)) b: z.infer<typeof Remind>) {
    const { everyDays } = await this.profile(ctx.schoolId);
    return { ...(await this.reminders.run(ctx.schoolId, ctx.userId, ctx.name, everyDays, { dryRun: b.dryRun })), everyDays };
  }

  /**
   * Records a payment against an invoice. Office roles collect any mode;
   * parents pay their own children's invoices with an online mode.
   * Payment gateway integration is pending (SD-033) — the payment is recorded as reported.
   */
  @RequirePermission("fees:read")
  @Post("payments")
  async collect(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(Collect)) b: z.infer<typeof Collect>) {
    const office = can(ctx.role, "fees:collect");
    // No payment gateway is connected yet (SD-033): a parent "paying" here would only mark the fee as paid
    // without any money moving, so only the school office records payments.
    if (!office) throw forbidden("Online payment is not available yet. Please pay at the school office.");
    const today = todayIn();

    return this.db.transaction(async (tx) => {
      const [inv] = await tx.select().from(feeInvoices).where(and(eq(feeInvoices.id, b.invoiceId), eq(feeInvoices.schoolId, ctx.schoolId))).for("update");
      if (!inv) throw notFound("Invoice");
      if (!office && !ctx.studentIds.includes(inv.studentId)) throw forbidden("You can only pay your own children's fees");
      const balance = inv.amount - inv.concession - inv.paid;
      if (balance <= 0) throw conflict("This invoice is already paid");
      if (b.amount > balance) throw badRequest(`Amount is more than the balance of ₹${balance.toLocaleString("en-IN")}`);

      const paid = inv.paid + b.amount;
      await tx.update(feeInvoices).set({ paid, status: invoiceStatus({ ...inv, paid }, today) }).where(eq(feeInvoices.id, inv.id));
      const n = await this.counters.next(tx, ctx.schoolId, "receipt");
      const [p] = await tx.insert(payments).values({
        id: newId("pay"), schoolId: ctx.schoolId, receiptNo: `RCPT/${today.slice(2, 4)}/${String(n).padStart(5, "0")}`,
        studentId: inv.studentId, invoiceId: inv.id, amount: b.amount, mode: b.mode, date: today,
        collectedBy: ctx.name, collectedByUserId: ctx.userId, reference: b.mode === "CASH" ? null : b.reference!,
      }).returning();
      await this.audit.record(tx, ctx, "PAYMENT", "fee_payment", p.id, `Recorded ₹${b.amount.toLocaleString("en-IN")} via ${b.mode} on invoice ${inv.id} (receipt ${p.receiptNo})`);
      return paymentOut(p);
    });
  }
}
