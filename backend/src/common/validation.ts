import { z } from "zod";

export const zId = z.string().trim().min(1).max(80);
export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be a date (YYYY-MM-DD)");
export const zName = z.string().trim().min(1).max(150);
export const zLifecycle = z.enum(["ACTIVE", "INACTIVE"]);
export const zPage = {
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(10000).optional(),
};
/** Optional query-string filter: empty string means "not set". */
export const zOpt = <T extends z.ZodTypeAny>(t: T) => z.preprocess((v) => (v === "" ? undefined : v), t.optional());

/** Removes bookkeeping columns (and the encrypted Aadhaar) before a row goes out over the API. */
export function clean<T extends Record<string, unknown>>(row: T): Omit<T, "schoolId" | "createdAt" | "updatedAt" | "aadhaarEnc"> {
  const { schoolId: _s, createdAt: _c, updatedAt: _u, aadhaarEnc: _a, ...rest } = row as T & { aadhaarEnc?: unknown; schoolId?: unknown; createdAt?: unknown; updatedAt?: unknown };
  return rest;
}
/** Drops null values so optional fields are absent, as in the frontend types. */
export function compact<T extends Record<string, unknown>>(row: T): T {
  return Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null)) as T;
}
