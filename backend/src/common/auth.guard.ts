import { type CanActivate, type ExecutionContext, Inject, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { SESSION_COOKIE, type AppConfig } from "../config";
import { APP_CONFIG, AuthService } from "../modules/auth/auth.service";
import { type AuthedRequest, PERMISSION_KEY, PUBLIC_KEY } from "./context";
import { forbidden, unauthorized } from "./errors";
import { can, type Permission } from "./permissions";

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Global, fail-closed guard:
 *  1. @Public() routes pass.
 *  2. Otherwise a live session is required (cookie or Bearer token).
 *  3. Cookie-authenticated writes must come from an allowed Origin (CSRF).
 *  4. The route must declare @RequirePermission and the role must hold it;
 *     a route that declares nothing is denied.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly auth: AuthService, @Inject(APP_CONFIG) private readonly cfg: AppConfig) {}

  async canActivate(ec: ExecutionContext): Promise<boolean> {
    const targets = [ec.getHandler(), ec.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;

    const req = ec.switchToHttp().getRequest<AuthedRequest>();
    const bearer = req.headers.authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
    const cookie = (req.cookies as Record<string, string> | undefined)?.[SESSION_COOKIE];
    const token = bearer ?? cookie;
    if (!token) throw unauthorized();
    const ctx = await this.auth.resolve(token, !bearer, req.ip);
    if (!ctx) throw unauthorized("Your session has ended. Please sign in again.");

    if (ctx.viaCookie && !SAFE.has(req.method) && !this.originAllowed(req)) throw forbidden("Request origin is not allowed");

    req.ctx = ctx;
    const perm = this.reflector.getAllAndOverride<Permission | "session">(PERMISSION_KEY, targets);
    if (perm === "session") return true;
    // An office-set temporary password must be replaced before anything else (session-only routes still work).
    if (ctx.mustChangePassword) throw forbidden("Please set your own password first.");
    if (!perm || !can(ctx.role, perm)) throw forbidden();
    return true;
  }

  private originAllowed(req: AuthedRequest) {
    const origin = req.headers.origin ?? (req.headers.referer ? safeOrigin(req.headers.referer) : undefined);
    return !!origin && this.cfg.corsOrigins.includes(origin);
  }
}

function safeOrigin(url: string) {
  try { return new URL(url).origin; } catch { return undefined; }
}
