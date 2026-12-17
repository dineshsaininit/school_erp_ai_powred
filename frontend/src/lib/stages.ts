/**
 * NEP 2020 / NCF-SE 5+3+3+4 academic stages — client mirror of backend/src/common/stages.ts.
 *
 * Keep the two in step. The backend is the authority: it refuses marks-based assessment for a
 * barred stage. This copy exists so the UI can explain why, rather than showing a form that
 * will fail on save.
 */
export const STAGES = ["FOUNDATIONAL", "PREPARATORY", "MIDDLE", "SECONDARY"] as const;
export type Stage = (typeof STAGES)[number];

export const MARKS_BARRED_STAGES: readonly Stage[] = ["FOUNDATIONAL"];
export const marksBarred = (stage: Stage): boolean => MARKS_BARRED_STAGES.includes(stage);

/**
 * Screening at admission is prohibited by RTE Act 2009 s.13. Opt-in per stage, empty by default.
 * Mirror of SCREENING_ALLOWED_STAGES in backend/src/common/stages.ts — change both together.
 */
export const SCREENING_ALLOWED_STAGES: readonly Stage[] = [];
export const screeningAllowed = (stage: Stage): boolean => SCREENING_ALLOWED_STAGES.includes(stage);

const PRE_PRIMARY = /^(nursery|jr\.?\s*kg|sr\.?\s*kg|lkg|ukg|pre-?k|pre-?primary|balvatika|playgroup|kindergarten)/;

/** Accepts a grade name ("Nursery") or a class label ("Class 1 - A"). */
export function stageForClassName(name: string | null | undefined): Stage {
  const n = (name ?? "").split("-")[0].trim().toLowerCase();
  if (!n) return "SECONDARY";
  if (PRE_PRIMARY.test(n)) return "FOUNDATIONAL";
  const roman: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10, xi: 11, xii: 12 };
  const word = n.replace(/^(class|grade|std\.?|standard)\s*/, "").trim();
  const num = /^\d+$/.test(word) ? Number(word) : roman[word] ?? Number((n.match(/\d+/) ?? [])[0]);
  if (!Number.isFinite(num)) return "SECONDARY";
  if (num <= 2) return "FOUNDATIONAL";
  if (num <= 5) return "PREPARATORY";
  if (num <= 8) return "MIDDLE";
  return "SECONDARY";
}

export const stageLabel = (s: Stage): string =>
  ({ FOUNDATIONAL: "Foundational", PREPARATORY: "Preparatory", MIDDLE: "Middle", SECONDARY: "Secondary" })[s];
