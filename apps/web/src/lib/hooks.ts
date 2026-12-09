"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getJSON, type Meta, type User } from "./api";

/** GET `path` (null = skip); optional auto-refresh. Keeps the last good data while reloading. */
export function useData<T>(path: string | null, refreshMs?: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (!path) return;
    const n = ++seq.current;
    setLoading(true);
    try {
      const d = await getJSON<T>(path);
      if (n === seq.current) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (n === seq.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    load();
    if (!refreshMs) return;
    const t = setInterval(load, refreshMs);
    return () => clearInterval(t);
  }, [load, refreshMs]);

  return { data, error, loading, reload: load, setData };
}

// /meta is shared by most screens: fetch once, reuse, refresh after user changes.
let metaCache: Meta | null = null;
let metaPromise: Promise<Meta> | null = null;
const listeners = new Set<(m: Meta) => void>();

export function refreshMeta(): Promise<Meta> {
  metaPromise = getJSON<Meta>("/meta").then((m) => {
    metaCache = m;
    listeners.forEach((fn) => fn(m));
    return m;
  });
  metaPromise.catch(() => {
    metaPromise = null;
  });
  return metaPromise;
}

export function useMeta(): Meta | null {
  const [meta, setMeta] = useState<Meta | null>(metaCache);
  useEffect(() => {
    listeners.add(setMeta);
    if (!metaCache && !metaPromise) refreshMeta().catch(() => {});
    else if (metaCache) setMeta(metaCache);
    return () => {
      listeners.delete(setMeta);
    };
  }, []);
  return meta;
}

export const repsOf = (meta: Meta | null): User[] => (meta?.users ?? []).filter((u) => u.role === "rep");

export const statusLabel = (meta: Meta | null, s: string | null | undefined) =>
  s ? meta?.lead_statuses[s] ?? s : "—";

export const outcomeLabel = (meta: Meta | null, o: string | null | undefined) =>
  o ? meta?.outcomes[o]?.label ?? o.replace(/_/g, " ") : "—";
