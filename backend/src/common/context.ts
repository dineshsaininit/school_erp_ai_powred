import { createParamDecorator, type ExecutionContext, SetMetadata } from "@nestjs/common";
import type { Request } from "express";
import type { Permission } from "./permissions";

export type Role = "SCHOOL_ADMIN" | "PRINCIPAL" | "TEACHER" | "ACCOUNTANT" | "STAFF" | "PARENT" | "STUDENT";

/** The authenticated caller, attached to the request by AuthGuard. */
export interface RequestCtx {
  sessionId: string;
  schoolId: string;
  userId: string;
  name: string;
  email: string;
  phone?: string;
  /** Temporary password set by the office: only the change-password and sign-out routes are allowed. */
  mustChangePassword?: boolean;
  twoStep?: boolean;
  role: Role;
  title: string;
  /** TEACHER/STAFF/PRINCIPAL/ACCOUNTANT: own staff record */
  staffId?: string;
  /** PARENT: linked children; STUDENT: own id */
  studentIds: string[];
  ip?: string;
  /** true when authenticated by cookie (Origin check applies to writes) */
  viaCookie: boolean;
}

export type AuthedRequest = Request & { ctx?: RequestCtx };

export const PUBLIC_KEY = "sos:public";
export const PERMISSION_KEY = "sos:permission";

/** Route needs no session. */
export const Public = () => SetMetadata(PUBLIC_KEY, true);
/** Route needs a session whose role holds this permission. Routes with neither decorator are denied. */
export const RequirePermission = (p: Permission) => SetMetadata(PERMISSION_KEY, p);
/** Route needs any live session, whatever the role (sign-out, "who am I"). */
export const RequireSession = () => SetMetadata(PERMISSION_KEY, "session");

export const Ctx = createParamDecorator((_: unknown, ec: ExecutionContext): RequestCtx => {
  const req = ec.switchToHttp().getRequest<AuthedRequest>();
  if (!req.ctx) throw new Error("Ctx used on a route without a session");
  return req.ctx;
});
