/**
 * NEP 2020 / NCF-SE 5+3+3+4 academic stages.
 *
 * The stage decides how a learner may be assessed. Foundational Stage assessment is
 * observational and play-based: no numerical tests, no marks, no grades, no ranks
 * (CBSE HPC Teacher Guide; NCF-FS 2022, adopted for CBSE schools by Circular Aff.08/2023).
 *
 * Phase 0 derives the stage from the grade's name so that no migration is needed.
 * Phase A replaces this with a real `stages` table and a per-school policy register,
 * at which point `stageForGradeName` becomes the seed default rather than the source of truth.
 */
export const STAGES = ["FOUNDATIONAL", "PREPARATORY", "MIDDLE", "SECONDARY"] as const;
export type Stage = (typeof STAGES)[number];

/**
 * Stages where a marks-based assessment may not be attached to a learner.
 *
 * Preparatory is HPC-reported too, but whether the school has retired marks there is a
 * policy decision its compliance owner must sign off, so it is deliberately NOT listed
 * yet. Add "PREPARATORY" here once that sign-off exists.
 */
export const MARKS_BARRED_STAGES: readonly Stage[] = ["FOUNDATIONAL"];

export const marksBarred = (stage: Stage): boolean => MARKS_BARRED_STAGES.includes(stage);

/**
 * Screening at admission is prohibited by RTE Act 2009 s.13. It is opt-in per stage and
 * empty by default: a school that has a lawful, approved interaction stage for a given
 * class adds it here together with the recorded basis.
 */
export const SCREENING_ALLOWED_STAGES: readonly Stage[] = [];

export const screeningAllowed = (stage: Stage): boolean => SCREENING_ALLOWED_STAGES.includes(stage);

const PRE_PRIMARY = /^(nursery|jr\.?\s*kg|sr\.?\s*kg|lkg|ukg|pre-?k|pre-?primary|balvatika|playgroup|kindergarten)/;

/** Maps a grade's display name ("Nursery", "Class 3", "X") to its NEP stage. */
export function stageForGradeName(name: string | null | undefined): Stage {
  const n = (name ?? "").trim().toLowerCase();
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

/** Human label used in error messages shown to staff. */
export const stageLabel = (s: Stage): string =>
  ({ FOUNDATIONAL: "Foundational", PREPARATORY: "Preparatory", MIDDLE: "Middle", SECONDARY: "Secondary" })[s];
