import { Inject, Injectable } from "@nestjs/common";
import { and, eq } from "drizzle-orm";
import { DB, type Db } from "../database/db";
import { academicYears, grades, sections, staff, subjects } from "../database/schema";
import { FreshService } from "./fresh.service";
import { sectionLabel } from "./util";

export interface Lookups {
  currentYearId: string | undefined;
  grade: Map<string, typeof grades.$inferSelect>;
  section: Map<string, typeof sections.$inferSelect>;
  subject: Map<string, typeof subjects.$inferSelect>;
  staffName: Map<string, string>;
  label(sectionId: string | null | undefined): string;
}

/** Small reference tables (grades, sections, subjects, staff names) used to build view models. */
@Injectable()
export class LookupsService {
  constructor(@Inject(DB) private readonly db: Db, private readonly fresh: FreshService) {}

  /** Shared between requests: treat the result as read-only. */
  load(schoolId: string): Promise<Lookups> {
    return this.fresh.get(`lookups:${schoolId}`, 60_000, () => this.read(schoolId));
  }

  private async read(schoolId: string): Promise<Lookups> {
    const [g, s, sub, st, years] = await Promise.all([
      this.db.select().from(grades).where(eq(grades.schoolId, schoolId)),
      this.db.select().from(sections).where(eq(sections.schoolId, schoolId)),
      this.db.select().from(subjects).where(eq(subjects.schoolId, schoolId)),
      this.db.select({ id: staff.id, fullName: staff.fullName }).from(staff).where(eq(staff.schoolId, schoolId)),
      this.db.select({ id: academicYears.id }).from(academicYears).where(and(eq(academicYears.schoolId, schoolId), eq(academicYears.isCurrent, true))),
    ]);
    const grade = new Map(g.map((x) => [x.id, x]));
    const section = new Map(s.map((x) => [x.id, x]));
    return {
      currentYearId: years[0]?.id,
      grade, section,
      subject: new Map(sub.map((x) => [x.id, x])),
      staffName: new Map(st.map((x) => [x.id, x.fullName])),
      label: (id) => {
        const sec = id ? section.get(id) : undefined;
        return sec ? sectionLabel(grade.get(sec.gradeId)?.name, sec.name) : "—";
      },
    };
  }
}
