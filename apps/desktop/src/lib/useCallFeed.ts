import { useEffect, useRef, useState } from "react";
import type { Insight, Line, LiveStats, Read, Stream, Voice } from "./types";

/** ws://host:8000/ws/ingest → ws://host:8000/ws/dashboard */
export const dashboardUrl = (ingestUrl: string, token?: string | null) =>
  ingestUrl.replace(/\/ws\/ingest\/?$/, "/ws/dashboard") + (token ? `?token=${encodeURIComponent(token)}` : "");

export interface CallFeed {
  connected: boolean;
  lines: Line[];
  interim: Partial<Record<Stream, string>>;
  insight: Insight | null;
  insightAt: number | null;
  mood: { t: number; sentiment: number }[];
  stats: LiveStats | null;
  jarvisError: string | null;
  sttError: string | null;
}

const EMPTY: CallFeed = {
  connected: false, lines: [], interim: {}, insight: null, insightAt: null,
  mood: [], stats: null, jarvisError: null, sttError: null,
};

/** Subscribes to the API's dashboard feed and keeps the state of one run. */
export function useCallFeed(
  ingestUrl: string,
  runId: string | null,
  /** Called for every run the API starts (used by the browser preview to follow runs). */
  onRunStarted?: (runId: string, ended: boolean) => void,
  token?: string | null,
): CallFeed {
  const [feed, setFeed] = useState<CallFeed>(EMPTY);
  const runRef = useRef(runId);
  const startedCb = useRef(onRunStarted);
  startedCb.current = onRunStarted;
  const pendingReads = useRef(new Map<number, { read: Read; voice: Voice }>());

  useEffect(() => {
    runRef.current = runId;
    pendingReads.current.clear();
    setFeed((f) => ({ ...EMPTY, connected: f.connected }));
  }, [runId]);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let closed = false;

    const onMessage = (ev: any) => {
      if (ev.type === "run_started") startedCb.current?.(ev.run.id, false);
      if (ev.type === "run_ended") startedCb.current?.(ev.run.id, true);
      if (ev.type === "hello" && ev.live_runs?.length) startedCb.current?.(ev.live_runs[0].id, false);
      const run = runRef.current;
      if (!run || (ev.run_id && ev.run_id !== run)) return;
      switch (ev.type) {
        case "transcript":
          if (!ev.is_final) {
            setFeed((f) => ({ ...f, interim: { ...f.interim, [ev.stream]: ev.text } }));
            return;
          }
          setFeed((f) => {
            const pending = pendingReads.current.get(ev.id);
            pendingReads.current.delete(ev.id);
            const line: Line = {
              id: ev.id, stream: ev.stream, text: ev.text, t_start_ms: ev.t_start_ms,
              latency_ms: ev.latency_ms, read: pending?.read, voice: pending?.voice,
            };
            const lines = [...f.lines, line].sort(
              (a, b) => (a.t_start_ms ?? 0) - (b.t_start_ms ?? 0),
            );
            return { ...f, lines: lines.slice(-400), interim: { ...f.interim, [ev.stream]: undefined } };
          });
          return;
        case "emotion":
          setFeed((f) => {
            const idx = f.lines.findIndex((l) => l.id === ev.transcript_id);
            const mood = ev.stream === "B" ? [...f.mood, { t: Date.now(), sentiment: ev.read.sentiment }].slice(-60) : f.mood;
            if (idx < 0) {
              pendingReads.current.set(ev.transcript_id, { read: ev.read, voice: ev.voice });
              return { ...f, mood };
            }
            const lines = f.lines.slice();
            lines[idx] = { ...lines[idx], read: ev.read, voice: ev.voice };
            return { ...f, lines, mood };
          });
          return;
        case "insight":
          setFeed((f) => ({ ...f, insight: ev.insight, insightAt: Date.now(), jarvisError: null }));
          return;
        case "stats":
          setFeed((f) => ({ ...f, stats: ev }));
          return;
        case "jarvis_error":
          setFeed((f) => ({ ...f, jarvisError: ev.message }));
          return;
        case "stt_error":
          setFeed((f) => ({ ...f, sttError: ev.message }));
          return;
      }
    };

    const connect = () => {
      if (!token) return;
      ws = new WebSocket(dashboardUrl(ingestUrl, token));
      ws.onopen = () => setFeed((f) => ({ ...f, connected: true }));
      ws.onmessage = (m) => {
        try { onMessage(JSON.parse(m.data)); } catch { /* ignore malformed */ }
      };
      ws.onclose = () => {
        setFeed((f) => ({ ...f, connected: false }));
        if (!closed) retry = setTimeout(connect, 2000);
      };
      ws.onerror = () => ws?.close();
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      ws?.close();
    };
  }, [ingestUrl, token]);

  return feed;
}
