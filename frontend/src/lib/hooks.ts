"use client";
import { useCallback, useEffect, useRef, useState } from "react";

/** Minimal data-fetching hook: loading / error / data / reload. */
export function useApi<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<Error>();
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const reqId = useRef(0);

  const load = useCallback(async () => {
    const id = ++reqId.current;
    setLoading(true);
    setError(undefined);
    try {
      const v = await fnRef.current();
      if (id === reqId.current) setData(v);
    } catch (e) {
      if (id === reqId.current) setError(e as Error);
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, deps);
  return { data, error, loading, reload: load, setData };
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
      yearCache = import("./api").then(({ api }) => api.academics.structure())
        .then((s) => (s.years.find((y) => y.isCurrent) ?? s.years.find((y) => y.status === "ACTIVE"))?.label ?? "")
        .catch(() => { yearCache = null; return ""; });
    }
    yearCache.then((l) => alive && setLabel(l));
    return () => { alive = false; };
  }, []);
  return label;
}
