import { mockApi } from "./mock";
import { httpApi, mediaUrl } from "./http";

/** true when running on the built-in demo dataset.
 *  NEXT_PUBLIC_USE_MOCK=false with no base URL means "same origin" (API proxied via next.config rewrites). */
export const USE_MOCK =
  process.env.NEXT_PUBLIC_USE_MOCK === "true" ||
  // A production build never falls back to demo data by accident; it must be asked for explicitly.
  (process.env.NODE_ENV !== "production" && !process.env.NEXT_PUBLIC_API_BASE_URL && process.env.NEXT_PUBLIC_USE_MOCK !== "false");

export const api = USE_MOCK ? mockApi : httpApi;

/** Photo URLs (backend only; the demo dataset has no photos). */
export const photoUrl = {
  student: (id: string, has?: boolean) => (!USE_MOCK && has ? mediaUrl(`/students/${encodeURIComponent(id)}/photo`) : undefined),
  guardian: (studentId: string, guardianId: string, has?: boolean) =>
    (!USE_MOCK && has ? mediaUrl(`/students/${encodeURIComponent(studentId)}/guardians/${encodeURIComponent(guardianId)}/photo`) : undefined),
};
export type { Api, StudentRow, StaffRow } from "./mock";
export { ApiError } from "./http";
