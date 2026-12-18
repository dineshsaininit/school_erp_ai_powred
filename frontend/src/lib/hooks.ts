"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { onChanged, reading } from "./api/remember";

/**
 * Data-fetching hook: loading / error / data / reload. Pages seen recently appear at once and are checked again in the
 * background (see api/remember.ts); reload() always asks the server.
 */
export function useApi<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<Error>();
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const reqId = useRef(0);

  const urls = useRef<Set<string>>(new Set());

  const run = useCallback(async (how: "open" | "reload" | "quiet") => {
    const id = ++reqId.current;
    if (how !== "quiet") setLoading(true);
    setError(undefined);
    try {
      const r = reading(() => fnRef.current(), how === "reload");
      urls.current = r.urls;
      const v = await r.result;
      if (id === reqId.current) setData(v);
    } catch (e) {
      if (id === reqId.current) setError(e as Error);
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, []);

  const reload = useCallback(() => run("reload"), [run]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { run("open"); return () => { reqId.current++; }; }, deps);
  useEffect(() => onChanged((url) => { if (urls.current.has(url)) run("quiet"); }), [run]);
  return { data, error, loading, reload, setData };
}

export function useDebounced<T>(value: T, ms = 250) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

let yearCache: Promise<string> | null = null;
/** Label of the current academic year (e.g. "2026-27"), fetched once per page load. */
export function useAcademicYear() {
  const [label, setLabel] = useState("");
  useEffect(() => {
    let alive = true;
    if (!yearCache) {
      yearCache = import("./api").then(({ api }) => reading(() => api.academics.structure()).result)
        .then((s) => (s.years.find((y) => y.isCurrent) ?? s.years.find((y) => y.status === "ACTIVE"))?.label ?? "")
        .catch(() => { yearCache = null; return ""; });
    }
    yearCache.then((l) => alive && setLabel(l));
    return () => { alive = false; };
  }, []);
  return label;
}
