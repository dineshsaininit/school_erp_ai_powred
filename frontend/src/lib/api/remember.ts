/**
 * Memory for what the pages have already loaded, so going back to a page shows it at once instead of waiting for the
 * server again. Only useApi() reads through it:
 *   - the same question asked by several parts of a page is sent once;
 *   - a page seen in the last few minutes is shown immediately and checked again in the background; if something
 *     changed, the parts of the page that use it are refreshed;
 *   - every save empties it, so after a change the page always asks the server.
 * It lives in this tab's memory only: nothing is written to disk, and it ends with the page or at sign-out.
 */
interface Entry { text: string; at: number }
const KEEP = 5 * 60_000, FRESH = 5_000;
/** Sheets people type into: never shown from memory and never refreshed under their hands. */
const ALWAYS_ASK = /\/attendance\/sections\/|\/exams\/[^/]+\/marks|\/settings\/school|\/aadhaar/;

const kept = new Map<string, Entry>();
const running = new Map<string, Promise<unknown>>();
const listeners = new Set<(url: string) => void>();
let epoch = 0;
let reader: { urls: Set<string>; force: boolean } | null = null;

/** Runs `fn` and notes which addresses it asks for. `force` skips the remembered answers. */
export function reading<T>(fn: () => Promise<T>, force = false): { result: Promise<T>; urls: Set<string> } {
  const mine = { urls: new Set<string>(), force }, before = reader;
  reader = mine;
  try { return { result: fn(), urls: mine.urls }; } finally { reader = before; }
}
/** Called with the address whose answer turned out to have changed. */
export function onChanged(f: (url: string) => void) { listeners.add(f); return () => { listeners.delete(f); }; }
export function forgetAll() { epoch++; kept.clear(); running.clear(); }

/** A write: whatever was remembered before or during it is dropped. */
export async function writing<T>(send: () => Promise<T>): Promise<T> {
  forgetAll();
  try { return await send(); } finally { forgetAll(); }
}

/** The server says nobody is signed in: go to the sign-in page, and come back here afterwards. */
export function sessionEnded() {
  if (typeof window !== "undefined") window.location.href = `/login?expired=1&next=${encodeURIComponent(window.location.pathname)}`;
}

function ask<T>(url: string, send: () => Promise<T>): Promise<T> {
  const same = running.get(url);
  if (same) return same as Promise<T>;
  const started = epoch;
  const p = send().then((data) => {
    if (started === epoch) { if (kept.size > 200) kept.clear(); kept.set(url, { text: JSON.stringify(data) ?? "null", at: Date.now() }); }
    return data;
  }).finally(() => { if (running.get(url) === p) running.delete(url); });
  running.set(url, p);
  return p;
}

/** Every GET of the API clients goes through here. */
export function remembered<T>(url: string, send: () => Promise<T>): Promise<T> {
  if (!reader || ALWAYS_ASK.test(url)) return send();
  reader.urls.add(url);
  const old = kept.get(url);
  if (reader.force || !old || Date.now() - old.at > KEEP) return ask(url, send);
  if (Date.now() - old.at > FRESH) {
    const started = epoch;
    ask(url, send).then(
      (now) => { if (started === epoch && (JSON.stringify(now) ?? "null") !== old.text) listeners.forEach((f) => f(url)); },
      // The server refused (no longer allowed, deleted): show that. A lost connection keeps what is on screen.
      (e: { status?: number }) => { if (started === epoch && e?.status) { kept.delete(url); listeners.forEach((f) => f(url)); } },
    );
  }
  // A separate copy each time: one page changing its list must not change another's.
  return Promise.resolve(JSON.parse(old.text) as T);
}
