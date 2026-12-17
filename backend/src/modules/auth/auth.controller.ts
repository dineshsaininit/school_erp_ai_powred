import { Body, Controller, Delete, Get, HttpCode, Inject, Post, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";
import { DEVICE_COOKIE, SESSION_COOKIE, type AppConfig } from "../../config";
import { Ctx, Public, type RequestCtx, RequireSession } from "../../common/context";
import { ZodPipe } from "../../common/errors";
import { APP_CONFIG, AuthService } from "./auth.service";

const SignIn = z.object({
  email: z.string().trim().email().max(200),
  password: z.string().min(1).max(200),
  role: z.enum(["SCHOOL_ADMIN", "PRINCIPAL", "TEACHER", "ACCOUNTANT", "STAFF", "PARENT", "STUDENT"]).optional(),
}).strict();
const ChangePassword = z.object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().min(1).max(200) }).strict();

@Controller("auth")
export class AuthController {
  constructor(private readonly auth: AuthService, @Inject(APP_CONFIG) private readonly cfg: AppConfig) {}

  /** Credential sign-in. Sets the httpOnly session cookie and returns the session user. */
  @Public()
  @Post("session")
  @HttpCode(200)
  async signIn(@Body(new ZodPipe(SignIn)) body: z.infer<typeof SignIn>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const known = (req.cookies as Record<string, string> | undefined)?.[DEVICE_COOKIE];
    const { token, user, device } = await this.auth.signIn(body.email, body.password, body.role, req.ip, req.headers["user-agent"], known);
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true, sameSite: "strict", secure: this.cfg.cookieSecure, path: "/",
      maxAge: this.cfg.sessionAbsoluteHours * 3_600_000,
    });
    // Kept after sign-out on purpose: it only marks this browser as one the owner has used.
    res.cookie(DEVICE_COOKIE, device, { httpOnly: true, sameSite: "strict", secure: this.cfg.cookieSecure, path: "/", maxAge: 180 * 86_400_000 });
    return user;
  }

  @RequireSession()
  @Get("me")
  me(@Ctx() ctx: RequestCtx) {
    return this.auth.toSessionUser(ctx);
  }

  /** Change your own password (any role). */
  @RequireSession()
  @Post("password")
  @HttpCode(204)
  async changePassword(@Ctx() ctx: RequestCtx, @Body(new ZodPipe(ChangePassword)) b: z.infer<typeof ChangePassword>) {
    await this.auth.changePassword(ctx, b.currentPassword, b.newPassword);
  }

  @RequireSession()
  @Delete("session")
  @HttpCode(204)
  async signOut(@Ctx() ctx: RequestCtx, @Res({ passthrough: true }) res: Response) {
    await this.auth.signOut(ctx);
    res.clearCookie(SESSION_COOKIE, { path: "/", httpOnly: true, sameSite: "strict", secure: this.cfg.cookieSecure });
  }
}
