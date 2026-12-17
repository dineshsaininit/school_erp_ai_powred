import { Body, Controller, Get, Inject, Param, Patch, Post, Query } from "@nestjs/common";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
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
import { academicYears, enrollments, feeComponents, feeInvoices, grades, payments, students } from "../../database/schema";
import { invoiceOut, invoiceStatus, paymentOut } from "../students/students.service";

const zMode = z.enum(["CASH", "UPI", "CARD", "CHEQUE", "NET_BANKING"]);
const InvoiceQuery = z.object({ status: zOpt(z.enum(["PAID", "PARTIAL", "PENDING", "OVERDUE"])), q: zOpt(z.string().max(100)), studentId: zOpt(zId), ...zPage });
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
  installments: z.array(z.object({ name: z.string().trim().min(1).max(40), dueDate: zDate })).min(1).max(12),
  dryRun: z.boolean().optional(),
}).strict().refine((g) => new Set(g.installments.map((i) => i.name.toLowerCase())).size === g.installments.length, "Installment names must be different");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

@Controller("fees")
export class FeesController {
  constructor(
    @Inject(DB) private readonly db: Db, private readonly audit: AuditService, private readonly scope: ScopeService,
    private readonly lookups: LookupsService, private readonly counters: CountersService,
  ) {}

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
    const [inv, pays, info, lk, [year]] = await Promise.all([
      this.db.select().from(feeInvoices).where(eq(feeInvoices.schoolId, sid)),
      this.db.select().from(payments).where(eq(payments.schoolId, sid)),
      this.studentInfo(sid),
      this.lookups.load(sid),
      this.db.select().from(academicYears).where(and(eq(academicYears.schoolId, sid), eq(academicYears.isCurrent, true))),
    ]);
    const net = (i: (typeof inv)[number]) => i.amount - i.concession;
    const overdue = sum(inv.filter((i) => i.dueDate < today).map((i) => Math.max(0, net(i) - i.paid)));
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
        return { grade: g.name.replace("Class ", ""), billed: sum(gi.map(net)), collected: sum(gi.map((i) => i.paid)) };
      }),
      defaulters: new Set(inv.filter((i) => invoiceStatus(i, today) === "OVERDUE").map((i) => i.studentId)).size,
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
    let rows = inv.map((i) => {
      const s = info.get(i.studentId);
      return { ...invoiceOut(i, today), studentName: s?.studentName ?? "", admissionNumber: s?.admissionNumber ?? "", className: s?.className ?? "—", balance: i.amount - i.concession - i.paid };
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
    const amounts = b.installments.map((_, i) => base + (i === 0 ? b.annualAmount - base * n : 0));
    return this.db.transaction(async (tx) => {
      const ens = await tx.select({ studentId: enrollments.studentId }).from(enrollments)
        .where(and(eq(enrollments.schoolId, ctx.schoolId), eq(enrollments.academicYearId, year.id), eq(enrollments.status, "ACTIVE"), b.gradeId ? eq(enrollments.gradeId, b.gradeId) : undefined));
      const ids = [...new Set(ens.map((e) => e.studentId))];
      const have = ids.length ? await tx.select({ studentId: feeInvoices.studentId, installment: feeInvoices.installment }).from(feeInvoices)
        .where(and(eq(feeInvoices.schoolId, ctx.schoolId), inArray(feeInvoices.studentId, ids))) : [];
      const billed = new Set(have.map((h) => `${h.studentId}|${h.installment.toLowerCase()}`));
      const rows: (typeof feeInvoices.$inferInsert)[] = [];
      let skipped = 0;
      for (const sid of ids) b.installments.forEach((ins, i) => {
        if (billed.has(`${sid}|${ins.name.toLowerCase()}`)) { skipped++; return; }
        rows.push({ id: newId("inv"), schoolId: ctx.schoolId, studentId: sid, installment: ins.name, dueDate: ins.dueDate, amount: amounts[i],
          concession: 0, paid: 0, status: ins.dueDate < today ? "OVERDUE" : "PENDING" });
      });
      const out = { students: ids.length, invoices: rows.length, skipped, perStudent: b.annualAmount, perInstallment: amounts };
      if (b.dryRun || !rows.length) return out;
      for (let i = 0; i < rows.length; i += 500) await tx.insert(feeInvoices).values(rows.slice(i, i + 500));
      const [g] = b.gradeId ? await tx.select({ name: grades.name }).from(grades).where(and(eq(grades.id, b.gradeId), eq(grades.schoolId, ctx.schoolId))) : [];
      const scope = b.gradeId ? g?.name ?? b.gradeId : "all classes";
      await this.audit.record(tx, ctx, "CREATE", "fee_invoice", year.id,
        `Billed ${scope}: ${rows.length} invoices for ${ids.length} students (₹${b.annualAmount.toLocaleString("en-IN")} per student in ${n} installment${n > 1 ? "s" : ""})`);
      return out;
    });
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
