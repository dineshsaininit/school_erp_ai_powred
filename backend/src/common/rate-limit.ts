import type { Request } from "express";
import { tooMany } from "./errors";

/**
 * Small in-memory sliding-window limiter for public (signed-out) endpoints.
 *
 * Behind Render's proxy the client address is not fully trustworthy (a visitor can add their own
 * X-Forwarded-For entries), so every public limit pairs a per-visitor limit with an overall cap that a
 * single visitor cannot dodge by changing addresses. Counts reset when the server restarts.
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();

  /** Records one hit for `key`; returns false (and records nothing) when `max` hits already fall inside the window. */
  take(key: string, max: number, windowMs: number, now = Date.now()): boolean {
    const xs = (this.hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (xs.length >= max) { this.hits.set(key, xs); return false; }
    xs.push(now);
    this.hits.set(key, xs);
    if (this.hits.size > 20_000) this.prune(windowMs, now);
    return true;
  }

  private prune(windowMs: number, now: number) {
    for (const [k, xs] of this.hits) if (!xs.some((t) => now - t < windowMs)) this.hits.delete(k);
    if (this.hits.size > 20_000) this.hits.clear();
  }
}

/** Best-effort visitor key: the address Express derived (trust proxy), not raw headers. */
export const visitorKey = (req: Request) => req.ip ?? req.socket.remoteAddress ?? "unknown";

/** Applies a per-visitor and an overall limit, throwing 429 with `message` when either is used up. */
export function limitPublic(limiter: RateLimiter, req: Request, name: string, perVisitor: [number, number], overall: [number, number], message: string) {
  const v = visitorKey(req);
  if (!limiter.take(`${name}:all`, overall[0], overall[1])) throw tooMany(message);
  if (!limiter.take(`${name}:ip:${v}`, perVisitor[0], perVisitor[1])) throw tooMany(message);
}
