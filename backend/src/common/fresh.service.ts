import { type CallHandler, type ExecutionContext, Injectable, type NestInterceptor } from "@nestjs/common";
import { finalize, type Observable } from "rxjs";

/**
 * Short memory for the few things nearly every request asks the database for: who is signed in, which sections they
 * may see, and the class / subject / staff names. Each question to a hosted database costs a full round trip, so asking
 * them once instead of on every call is a large part of a page's loading time.
 *
 * It never holds on to outdated answers for long: every write through the API empties it (ForgetOnWrite), and entries
 * expire after a few seconds in case the database was changed from outside (an import, another server).
 */
@Injectable()
export class FreshService {
  private readonly kept = new Map<string, { until: number; value: Promise<unknown> }>();

  /** The remembered answer, or the result of `load`. Failures and empty answers are not kept. */
  get<T>(key: string, ms: number, load: () => Promise<T>): Promise<T> {
    const hit = this.kept.get(key);
    if (hit && hit.until > Date.now()) return hit.value as Promise<T>;
    if (this.kept.size > 500) this.kept.clear();
    const entry = { until: Date.now() + ms, value: load() };
    this.kept.set(key, entry);
    const drop = () => { if (this.kept.get(key) === entry) this.kept.delete(key); };
    entry.value.then((v) => { if (v === null || v === undefined) drop(); }, drop);
    return entry.value;
  }

  forget() { this.kept.clear(); }
}

/** Empties the short memory around every write, so the next read always sees the change (also after a sign-out or a blocked account). */
@Injectable()
export class ForgetOnWrite implements NestInterceptor {
  constructor(private readonly fresh: FreshService) {}
  intercept(ec: ExecutionContext, next: CallHandler): Observable<unknown> {
    const method = ec.switchToHttp().getRequest<{ method: string }>().method;
    return method === "GET" || method === "HEAD" ? next.handle() : next.handle().pipe(finalize(() => this.fresh.forget()));
  }
}
