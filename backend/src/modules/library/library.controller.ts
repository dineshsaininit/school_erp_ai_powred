/**
 * Library copies and QR circulation (SRS v2.1 §12). Title is separate from physical copy;
 * availability is derived from copies and open loans, never stored. A partial unique index on
 * loans(copy_id) where returned_on is null guarantees concurrent checkouts yield exactly one loan.
 */
import { Body, Controller, Get, Inject, Post, Query } from "@nestjs/common";
import { and, asc, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { AuditService } from "../../common/audit.service";
import { Ctx, type RequestCtx, RequirePermission } from "../../common/context";
import { badRequest, conflict, notFound, ZodPipe } from "../../common/errors";
import { CountersService } from "../../common/counters.service";
import { ScopeService } from "../../common/scope.service";
import { addDays, newId, todayIn } from "../../common/util";
import { zId } from "../../common/validation";
import { DB, type Db } from "../../database/db";
import { bookCopies, books, calendarEvents, loans, students } from "../../database/schema";

export const LOAN_DAYS = 14, MEMBER_LIMIT = 3, FINE_PER_DAY = 2;
const Code = z.string().trim().min(1).max(80);
const NewCopy = z.object({ bookId: zId, shelf: z.string().trim().max(40).optional() }).strict();
const Issue = z.object({ code: Code.optional(), bookId: zId.optional(), studentId: zId }).strict().refine((i) => i.code || i.bookId, "Give the copy code or the book");
const Return = z.object({ code: Code, condition: z.enum(["GOOD", "DAMAGED", "LOST"]).default("GOOD") }).strict();
const Q = z.object({ bookId: zId.optional() });

@Controller("library")
export class LibraryController {
  constructor(@Inject(DB) private readonly db: Db, private readonly audit: AuditService, private readonly scope: ScopeService, private readonly counters: CountersService) {}

  private async copyByCode(schoolId: string, code: string) {
    const [c] = await this.db.select().from(bookCopies).where(and(eq(bookCopies.schoolId, schoolId), sql`(${bookCopies.qrCode} = ${code} or ${bookCopies.accessionNo} = ${code})`));
    if (!c) throw notFound("Copy");
    return c;
  }

  /** First copy of a book that is in good condition and not on loan. */
  private async freeCopy(schoolId: string, bookId: string) {
    const rows = await this.db.select({ c: bookCopies, open: loans.id }).from(bookCopies)
      .leftJoin(loans, and(eq(loans.copyId, bookCopies.id), isNull(loans.returnedOn)))
      .where(and(eq(bookCopies.schoolId, schoolId), eq(bookCopies.bookId, bookId))).orderBy(asc(bookCopies.accessionNo));
    if (!rows.length) throw notFound("Book");
    const free = rows.find((r) => r.c.condition === "GOOD" && !r.open);
    if (!free) throw conflict("No copy of this book is available right now");
    return free.c;
  }

  /** Due date that skips Sundays and calendar holidays. */
  private async dueDate(schoolId: string, from: string) {
    const hol = new Set((await this.db.select({ d: calendarEvents.date }).from(calendarEvents).where(and(eq(calendarEvents.schoolId, schoolId), eq(calendarEvents.kind, "HOLIDAY")))).map((h) => h.d));
    let d = addDays(from, LOAN_DAYS);
    while (new Date(d + "T00:00:00Z").getUTCDay() === 0 || hol.has(d)) d = addDays(d, 1);
    return d;
  }

  @RequirePermission("library:read")
  @Get("copies")
  async copies(@Ctx() ctx: RequestCtx, @Query(new ZodPipe(Q)) q: z.infer<typeof Q>) {
    const rows = await this.db.select({ c: bookCopies, title: books.title, open: loans.id }).from(bookCopies)
      .innerJoin(books, eq(books.id, bookCopies.bookId))
      .leftJoin(loans, and(eq(loans.copyId, bookCopies.id), isNull(loans.returnedOn)))
      .where(and(eq(bookCopies.schoolId, ctx.schoolId), q.bookId ? eq(bookCopies.bookId, q.bookId) : undefined)).orderBy(asc(bookCopies.accessionNo));
    return rows.map(({ c, title, open }) => ({ id: c.id, bookId: c.bookId, title, accessionNo: c.accessionNo, qrCode: c.qrCode, condition: c.condition, shelf: c.shelf, status: c.condition !== "GOOD" ? c.condition : open ? "ON_LOAN" : "AVAILABLE" }));
  }

  @RequirePermission("library:write")
  @Post("copies")
  async addCopy(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(NewCopy)) b: z.infer<typeof NewCopy>) {
    const [bk] = await this.db.select({ id: books.id }).from(books).where(and(eq(books.id, b.bookId), eq(books.schoolId, ctx.schoolId)));
    if (!bk) throw notFound("Book");
    return this.db.transaction(async (tx) => {
      const n = await this.counters.next(tx, ctx.schoolId, `acc:${b.bookId}`);
      const k = String(1000 + n);
      const [c] = await tx.insert(bookCopies).values({ id: newId("cp"), schoolId: ctx.schoolId, bookId: b.bookId, accessionNo: `ACC-${b.bookId}-N${k}`, qrCode: `QR-${b.bookId}-N${k}`, shelf: b.shelf ?? null }).returning();
      await this.audit.record(tx, ctx, "CREATE", "book_copy", c.id, `Added copy ${c.accessionNo}`);
      const { schoolId: _s, ...out } = c;
      return out;
    });
  }

  /** Scan the copy, name the member: one loan. Limits, copy condition and concurrency are enforced here and by the unique index. */
  @RequirePermission("library:circulate")
  @Post("loans")
  async issue(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(Issue)) b: z.infer<typeof Issue>) {
    const copy = b.code ? await this.copyByCode(ctx.schoolId, b.code) : await this.freeCopy(ctx.schoolId, b.bookId!);
    if (copy.condition !== "GOOD") throw conflict(`This copy is ${copy.condition.toLowerCase()} and cannot be lent`);
    const [busy] = await this.db.select({ id: loans.id }).from(loans).where(and(eq(loans.copyId, copy.id), isNull(loans.returnedOn)));
    if (busy) throw conflict(`Copy ${copy.accessionNo} is already on loan`);
    const [st] = await this.db.select({ id: students.id }).from(students).where(and(eq(students.id, b.studentId), eq(students.schoolId, ctx.schoolId), eq(students.status, "ACTIVE")));
    if (!st) throw badRequest("Unknown or inactive member");
    const [{ n }] = await this.db.select({ n: count() }).from(loans).where(and(eq(loans.studentId, b.studentId), isNull(loans.returnedOn)));
    if (Number(n) >= MEMBER_LIMIT) throw conflict(`Borrowing limit of ${MEMBER_LIMIT} books reached`);
    const today = todayIn(), due = await this.dueDate(ctx.schoolId, today);
    return this.db.transaction(async (tx) => {
      const [l] = await tx.insert(loans).values({ id: newId("ln"), schoolId: ctx.schoolId, copyId: copy.id, studentId: b.studentId, issuedOn: today, dueOn: due, issuedBy: ctx.userId }).returning();
      await this.audit.record(tx, ctx, "CREATE", "loan", l.id, `Issued ${copy.accessionNo}`);
      return { id: l.id, accessionNo: copy.accessionNo, issuedOn: l.issuedOn, dueOn: l.dueOn };
    });
  }

  @RequirePermission("library:circulate")
  @Post("loans/return")
  async giveBack(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(Return)) b: z.infer<typeof Return>) {
    const copy = await this.copyByCode(ctx.schoolId, b.code);
    const today = todayIn();
    return this.db.transaction(async (tx) => {
      const [l] = await tx.update(loans).set({ returnedOn: today }).where(and(eq(loans.copyId, copy.id), isNull(loans.returnedOn))).returning();
      if (!l) throw conflict("This copy is not on loan");
      if (b.condition !== "GOOD") await tx.update(bookCopies).set({ condition: b.condition }).where(eq(bookCopies.id, copy.id));
      const late = Math.max(0, Math.round((Date.parse(today) - Date.parse(l.dueOn)) / 86_400_000));
      await this.audit.record(tx, ctx, "UPDATE", "loan", l.id, `Returned ${copy.accessionNo}${late ? ` (${late} days late)` : ""}`);
      return { id: l.id, returnedOn: today, daysLate: late, fine: late * FINE_PER_DAY, copyCondition: b.condition };
    });
  }

  /** Loan history is private to the member and library staff. */
  @RequirePermission("library:read")
  @Get("loans")
  async myLoans(@Ctx() ctx: RequestCtx) {
    const only = this.scope.studentIds(ctx);
    const rows = await this.db.select({ l: loans, title: books.title, acc: bookCopies.accessionNo, student: students.fullName }).from(loans)
      .innerJoin(bookCopies, eq(bookCopies.id, loans.copyId)).innerJoin(books, eq(books.id, bookCopies.bookId)).innerJoin(students, eq(students.id, loans.studentId))
      .where(and(eq(loans.schoolId, ctx.schoolId), only ? inArray(loans.studentId, only.length ? only : ["-"]) : undefined)).orderBy(desc(loans.issuedOn));
    return rows.map((r) => ({ id: r.l.id, title: r.title, accessionNo: r.acc, student: r.student, issuedOn: r.l.issuedOn, dueOn: r.l.dueOn, returnedOn: r.l.returnedOn }));
  }
}
