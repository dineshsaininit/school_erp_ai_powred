/**
 * Role → permission matrix.
 *
 * SCHOOL_ADMIN holds every permission (verified behaviour in the SRS). The
 * other rows implement the PROPOSED matrix from SRS Ch. 4.2 and the screens
 * the frontend shows each role (frontend/src/lib/nav.ts). They are NOT school
 * approved (decisions G08, G09/Q4, Q5, SD-033) — change them here only.
 *
 * Permissions say *what* a role may do. *Which records* it may see (own
 * children, own sections…) is enforced by ScopeService.
 */
import type { Role } from "./context";

export const PERMISSIONS = [
  "academics:read", "academics:write",
  "students:read", "students:write",
  "guardians:read", "guardians:write",
  "enrollments:write",
  "staff:read", "staff:write", "staff:salary", "salary:pay",
  "expenses:read", "expenses:write", "aadhaar:read",
  "organization:read", "organization:write",
  "subjects:read", "subjects:write",
  "teaching:read", "teaching:write",
  "leaves:read", "leaves:request",
  "attendance:read", "attendance:write", "attendance:overview",
  "fees:read", "fees:collect", "fees:pay", "fees:summary", "fees:bill",
  "exams:read", "exams:manage", "marks:write", "results:publish",
  "hpc:observe", "hpc:moderate", "hpc:publish", "hpc:read", "hpc:feedback",
  "documents:request", "documents:verify", "documents:issue", "documents:read",
  "library:write", "library:circulate", "settings:read", "settings:write", "masters:read", "masters:write",
  "timetable:read", "timetable:write",
  "homework:read", "homework:write", "homework:submit",
  "notices:read", "notices:write",
  "approvals:read", "approvals:decide",
  "admissions:read", "admissions:write",
  "calendar:read", "calendar:write",
  "library:read", "transport:read",
  "dashboard:read",
  "audit:read",
  "users:read", "users:write",
  "ai:read", "ai:draft", "ai:teach", "ai:office", "ai:fees", "ai:reports", "ai:approve", "ai:library", "ai:family",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const COMMON: Permission[] = ["academics:read", "subjects:read", "notices:read", "calendar:read"];

export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  SCHOOL_ADMIN: new Set(PERMISSIONS),
  PRINCIPAL: new Set<Permission>([
    ...COMMON, "students:read", "guardians:read", "staff:read", "staff:salary", "expenses:read", "masters:read", "organization:read", "teaching:read",
    "leaves:read", "attendance:read", "attendance:write", "attendance:overview", "fees:read", "fees:summary",
    "exams:read", "exams:manage", "marks:write", "results:publish", "hpc:read", "hpc:moderate", "hpc:publish", "documents:read", "documents:verify", "documents:issue", "settings:read", "timetable:read", "timetable:write", "homework:read", "homework:write",
    "notices:write", "approvals:read", "approvals:decide", "admissions:read", "admissions:write", "calendar:write",
    "library:read", "transport:read", "dashboard:read", "audit:read", "users:read",
    "ai:read", "ai:draft", "ai:teach", "ai:office", "ai:fees", "ai:reports", "ai:approve", "ai:library",
  ]),
  TEACHER: new Set<Permission>([
    ...COMMON, "students:read", "staff:read", "teaching:read", "leaves:request", "attendance:read", "attendance:write",
    "exams:read", "marks:write", "hpc:read", "hpc:observe", "timetable:read", "homework:read", "homework:write",
    "documents:verify", "ai:read", "ai:draft", "ai:teach",
  ]),
  ACCOUNTANT: new Set<Permission>([
    ...COMMON, "students:read", "staff:read", "staff:salary", "salary:pay", "expenses:read", "expenses:write", "masters:read", "masters:write", "leaves:request", "attendance:overview", "fees:read",
    "fees:collect", "fees:summary", "fees:bill", "exams:read", "dashboard:read", "ai:read", "ai:fees", "ai:reports",
  ]),
  STAFF: new Set<Permission>([
    ...COMMON, "students:read", "students:write", "guardians:read", "guardians:write", "enrollments:write",
    "leaves:request", "timetable:read", "admissions:read", "admissions:write", "library:read", "library:write", "library:circulate", "transport:read",
    "masters:read", "masters:write", "aadhaar:read",
    "documents:read", "documents:verify", "documents:request", "ai:read", "ai:draft", "ai:office", "ai:library",
  ]),
  PARENT: new Set<Permission>([
    ...COMMON, "students:read", "attendance:read", "fees:read", "fees:pay", "exams:read", "timetable:read",
    "homework:read", "homework:submit", "transport:read", "hpc:read", "hpc:feedback", "documents:request", "documents:read", "ai:family",
  ]),
  STUDENT: new Set<Permission>([
    ...COMMON, "students:read", "attendance:read", "exams:read", "timetable:read", "homework:read", "homework:submit",
    "library:read", "hpc:read", "documents:request", "documents:read", "ai:family", "ai:library",
  ]),
};

export const can = (role: Role, p: Permission) => ROLE_PERMISSIONS[role]?.has(p) ?? false;
