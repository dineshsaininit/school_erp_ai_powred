/** School expense register and monthly salaries. Both only record payments the school has made; no money moves here. */
import { Body, Controller, Get, Inject, Param, Patch, Post, Query } from "@nestjs/common";
import { and, asc, between, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { AuditService } from "../../common/audit.service";
import { Ctx, type RequestCtx, RequirePermission } from "../../common/context";
import { badRequest, conflict, notFound, ZodPipe } from "../../common/errors";
import { newId, sum, todayIn } from "../../common/util";
import { zDate, zId, zOpt } from "../../common/validation";
import { DB, type Db } from "../../database/db";
import { designations, expenses, salaryPayments, staff, students } from "../../database/schema";

const zMode = z.enum(["CASH", "UPI", "CARD", "CHEQUE", "NET_BANKING"]);
const zMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "must be a month (YYYY-MM)");
const zRupees = z.number().int().min(0).max(100_000_000);
const ExpenseQuery = z.object({ from: zDate, to: zDate });
const Expense = z.object({
  date: zDate, category: z.string().trim().min(1).max(80), description: z.string().trim().max(300).default(""), quantity: z.number().int().positive().max(1_000_000).optional(),
  amount: zRupees.positive(), mode: zMode, reference: z.string().trim().max(60).optional(), paidTo: z.string().trim().max(120).optional(), studentId: zId.optional(),
}).strict();
const Void = z.object({ reason: z.string().trim().min(3).max(300) }).strict();
const SalaryQuery = z.object({ month: zOpt(zMonth), staffId: zOpt(zId) }).refine((q) => q.month || q.staffId, "Choose a month or a staff member");
const Prepare = z.object({ month: zMonth }).strict();
const SalaryPatch = z.object({ gross: zRupees.optional(), allowances: zRupees.optional(), deductions: zRupees.optional(), note: z.string().trim().max(300).nullable().optional() }).strict();
const Pay = z.object({ paidOn: zDate, mode: zMode, reference: z.string().trim().max(60).optional() }).strict()
  .refine((b) => b.mode === "CASH" || (b.reference ?? "").length >= 4, { message: "Enter the bank / UPI transaction number or cheque number", path: ["reference"] });
const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

@Controller()
export class FinanceController {
  constructor(@Inject(DB) private readonly db: Db, private readonly audit: AuditService) {}

  @RequirePermission("expenses:read")
  @Get("expenses")
  async list(@Ctx() ctx: RequestCtx, @Query(new ZodPipe(ExpenseQuery)) q: z.infer<typeof ExpenseQuery>) {
    const rows = await this.db.select({ e: expenses, student: students.fullName }).from(expenses).leftJoin(students, eq(students.id, expenses.studentId))
      .where(and(eq(expenses.schoolId, ctx.schoolId), between(expenses.date, q.from, q.to))).orderBy(desc(expenses.date), desc(expenses.createdAt));
    const live = rows.filter((r) => !r.e.voidReason), by = new Map<string, number>();
    for (const r of live) by.set(r.e.category, (by.get(r.e.category) ?? 0) + r.e.amount);
    return {
      items: rows.map(({ e: { schoolId: _s, createdAt: _c, ...e }, student }) => ({ ...e, student })),
      total: sum(live.map((r) => r.e.amount)),
      byCategory: [...by].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount),
    };
  }

  @RequirePermission("expenses:write")
  @Post("expenses")
  async add(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(Expense)) b: z.infer<typeof Expense>) {
    if (b.date > todayIn()) throw badRequest("An expense cannot be dated in the future");
    return this.db.transaction(async (tx) => {
      if (b.studentId) {
        const [s] = await tx.select({ id: students.id }).from(students).where(and(eq(students.id, b.studentId), eq(students.schoolId, ctx.schoolId)));
        if (!s) throw notFound("Student");
      }
      const [e] = await tx.insert(expenses).values({ id: newId("exp"), schoolId: ctx.schoolId, ...b, addedBy: ctx.name }).returning();
      await this.audit.record(tx, ctx, "CREATE", "expense", e.id, `Expense ${inr(e.amount)} for ${e.category}`);
      return { id: e.id };
    });
  }

  /** A wrong entry stays visible but stops counting. */
  @RequirePermission("expenses:write")
  @Post("expenses/:id/cancel")
  async cancel(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(Void)) b: z.infer<typeof Void>) {
    return this.db.transaction(async (tx) => {
      const [e] = await tx.update(expenses).set({ voidReason: b.reason }).where(and(eq(expenses.id, id), eq(expenses.schoolId, ctx.schoolId), isNull(expenses.voidReason))).returning();
      if (!e) throw notFound("Expense");
      await this.audit.record(tx, ctx, "ARCHIVE", "expense", id, `Cancelled expense ${inr(e.amount)}: ${b.reason}`);
      return { ok: true };
    });
  }

  @RequirePermission("staff:salary")
  @Get("salaries")
  async salaries(@Ctx() ctx: RequestCtx, @Query(new ZodPipe(SalaryQuery)) q: z.infer<typeof SalaryQuery>) {
    const rows = await this.db.select({ p: salaryPayments, name: staff.fullName, code: staff.staffCode, designation: designations.name }).from(salaryPayments)
      .innerJoin(staff, eq(staff.id, salaryPayments.staffId)).leftJoin(designations, eq(designations.id, staff.designationId))
      .where(and(eq(salaryPayments.schoolId, ctx.schoolId), q.month ? eq(salaryPayments.month, q.month) : undefined, q.staffId ? eq(salaryPayments.staffId, q.staffId) : undefined))
      .orderBy(desc(salaryPayments.month), asc(staff.staffCode));
    return rows.map(({ p: { schoolId: _s, createdAt: _c, ...p }, ...s }) => ({ ...p, ...s, net: p.gross + p.allowances - p.deductions }));
  }

  /** Makes the month's salary list from each active staff member's monthly salary. Running it again only adds people who are missing. */
  @RequirePermission("salary:pay")
  @Post("salaries/prepare")
  async prepare(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(Prepare)) b: z.infer<typeof Prepare>) {
    if (b.month > todayIn().slice(0, 7)) throw badRequest("Salaries cannot be prepared for a future month");
    return this.db.transaction(async (tx) => {
      const all = await tx.select().from(staff).where(and(eq(staff.schoolId, ctx.schoolId), eq(staff.status, "ACTIVE")));
      const due = all.filter((s) => s.monthlySalary > 0 && s.joiningDate.slice(0, 7) <= b.month);
      const made = due.length
        ? await tx.insert(salaryPayments).values(due.map((s) => ({ id: newId("sal"), schoolId: ctx.schoolId, staffId: s.id, month: b.month, gross: s.monthlySalary }))).onConflictDoNothing().returning({ id: salaryPayments.id })
        : [];
      if (made.length) await this.audit.record(tx, ctx, "CREATE", "salary", null, `Prepared ${made.length} salaries for ${b.month}`);
      return { added: made.length, withoutSalary: all.filter((s) => !s.monthlySalary).length };
    });
  }

  @RequirePermission("salary:pay")
  @Patch("salaries/:id")
  async edit(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(SalaryPatch)) b: z.infer<typeof SalaryPatch>) {
    return this.change(ctx, id, (p) => {
      const n = { ...p, ...b };
      if (n.deductions > n.gross + n.allowances) throw badRequest("Deductions cannot be more than the salary");
      return { set: b, summary: `Changed salary ${id} for ${p.month}` };
    });
  }

  @RequirePermission("salary:pay")
  @Post("salaries/:id/pay")
  async pay(@Ctx() ctx: RequestCtx, @Param("id") id: string, @Body(new ZodPipe(Pay)) b: z.infer<typeof Pay>) {
    if (b.paidOn > todayIn()) throw badRequest("The payment date cannot be in the future");
    return this.change(ctx, id, (p) => ({ set: { ...b, paidBy: ctx.name }, summary: `Recorded salary payment ${id} for ${p.month} via ${b.mode}` }), "PAYMENT");
  }

  /** A paid salary is closed; only unpaid ones can change. */
  private change(ctx: RequestCtx, id: string, f: (p: typeof salaryPayments.$inferSelect) => { set: Partial<typeof salaryPayments.$inferInsert>; summary: string }, action: "UPDATE" | "PAYMENT" = "UPDATE") {
    return this.db.transaction(async (tx) => {
      const [p] = await tx.select().from(salaryPayments).where(and(eq(salaryPayments.id, id), eq(salaryPayments.schoolId, ctx.schoolId))).for("update");
      if (!p) throw notFound("Salary");
      if (p.paidOn) throw conflict("This salary is already paid");
      const c = f(p);
      if (Object.keys(c.set).length) await tx.update(salaryPayments).set(c.set).where(eq(salaryPayments.id, id));
      await this.audit.record(tx, ctx, action, "salary", id, c.summary);
      return { ok: true };
    });
  }
}
