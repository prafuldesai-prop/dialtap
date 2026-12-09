"use client";

import Link from "next/link";
import { InsightView, ReadChips } from "@/components/jarvis";
import { useEffect, useMemo, useRef, useState } from "react";
import { signOutToLogin } from "@/lib/session";
import {
  CALL_TYPES, SPEAKER, dashboardWsUrl, fmtMs, fmtTime,
  type Insight, type Read, type Run, type StreamTag, type TranscriptRow,
} from "@/lib/api";

interface StreamStats {
  frames: number;
  gaps: number;
  active_s: number;
  latency_final_median_ms: number | null;
  latency_final_worst_ms: number | null;
  latency_interim_median_ms: number | null;
  finals: number;
  stt: string | null;
  stt_error: string | null;
}
interface Stats {
  streams: Record<StreamTag, StreamStats>;
  latency_median_ms: number | null;
  latency_worst_ms: number | null;
  telemetry: Record<string, unknown>;
  jarvis?: "claude" | "mock" | "off";
}
interface Interim { text: string; t_start_ms: number | null; latency_ms: number | null }

type Event =
  | { type: "auth_required" }
  | { type: "hello"; live_runs: Run[]; transcripts: Record<string, TranscriptRow[]>; insights?: Record<string, Insight[]> }
  | { type: "emotion"; run_id: string; transcript_id: number; read: Read }
  | { type: "insight"; run_id: string; insight: Insight }
  | { type: "jarvis_error"; run_id: string; message: string }
  | { type: "run_started"; run: Run; resumed: boolean }
  | { type: "run_ended"; run: Run }
  | ({ type: "transcript"; run_id: string; is_final: boolean } & TranscriptRow)
  | { type: "levels"; run_id: string; levels: Record<StreamTag, number> }
  | ({ type: "stats"; run_id: string } & Stats)
  | { type: "stt_error"; run_id: string; stream: StreamTag; message: string };

export default function LivePage() {
  const [connected, setConnected] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const [lines, setLines] = useState<TranscriptRow[]>([]);
  const [interim, setInterim] = useState<Partial<Record<StreamTag, Interim>>>({});
  const [levels, setLevels] = useState<Record<StreamTag, number>>({ A: -120, B: -120 });
  const [stats, setStats] = useState<Stats | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [insight, setInsight] = useState<Insight | null>(null);
  const runIdRef = useRef<string | null>(null);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const follow = (r: Run, rows: TranscriptRow[] = []) => {
      runIdRef.current = r.id;
      setRun(r);
      setLines(rows);
      setInterim({});
      setStats(null);
      setErrors([]);
      setInsight(null);
    };

    const onEvent = (ev: Event) => {
      const current = runIdRef.current;
      switch (ev.type) {
        case "auth_required":
          stopped = true;
          signOutToLogin();
          break;
        case "hello": {
          const latest = [...ev.live_runs].sort((a, b) => b.created_at - a.created_at)[0];
          if (latest) {
            follow(latest, ev.transcripts[latest.id] ?? []);
            const last = ev.insights?.[latest.id]?.at(-1);
            if (last) setInsight(last);
          }
          break;
        }
        case "run_started":
          if (ev.resumed && ev.run.id === current) setRun(ev.run);
          else follow(ev.run);
          break;
        case "run_ended":
          if (ev.run.id === current) {
            setRun(ev.run);
            setInterim({});
            setLevels({ A: -120, B: -120 });
          }
          break;
        case "transcript": {
          if (ev.run_id !== current) break;
          const stream = ev.stream;
          if (ev.is_final) {
            const row: TranscriptRow = {
              id: ev.id, stream, text: ev.text, t_start_ms: ev.t_start_ms, t_end_ms: ev.t_end_ms,
              received_ms: ev.received_ms, latency_ms: ev.latency_ms,
            };
            setLines((prev) => {
              const next = [...prev, row];
              next.sort((a, b) => (a.t_start_ms ?? a.received_ms) - (b.t_start_ms ?? b.received_ms));
              return next.slice(-1000);
            });
            setInterim((p) => ({ ...p, [stream]: undefined }));
          } else {
            setInterim((p) => ({ ...p, [stream]: { text: ev.text, t_start_ms: ev.t_start_ms, latency_ms: ev.latency_ms } }));
          }
          break;
        }
        case "emotion":
          if (ev.run_id !== current) break;
          setLines((prev) => prev.map((l) => (l.id === ev.transcript_id ? { ...l, read: ev.read } : l)));
          break;
        case "insight":
          if (ev.run_id === current) setInsight(ev.insight);
          break;
        case "jarvis_error":
          if (ev.run_id === current) setErrors((p) => [...p.slice(-4), `Jarvis: ${ev.message}`]);
          break;
        case "levels":
          if (ev.run_id === current) setLevels(ev.levels);
          break;
        case "stats":
          if (ev.run_id === current) setStats(ev);
          break;
        case "stt_error":
          if (ev.run_id === current)
            setErrors((p) => [...p.slice(-4), `${SPEAKER[ev.stream]}: ${ev.message}`]);
          break;
      }
    };

    const connect = () => {
      ws = new WebSocket(dashboardWsUrl());
      ws.onopen = () => setConnected(true);
      ws.onmessage = (m) => onEvent(JSON.parse(m.data));
      ws.onclose = (e) => {
        setConnected(false);
        if (e.code === 4401) {
          stopped = true;
          signOutToLogin();
        }
        if (!stopped) retry = setTimeout(connect, 2000);
      };
      ws.onerror = () => ws?.close();
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      ws?.close();
    };
  }, []);

  // auto-scroll unless the user has scrolled up
  const boxRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    const el = boxRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lines, interim]);

  const isLive = run?.status === "live";
  const tele = (stats?.telemetry ?? {}) as Record<string, number | string | boolean | undefined>;
  const interimRows = useMemo(
    () => (Object.entries(interim) as [StreamTag, Interim | undefined][]).filter(([, v]) => v),
    [interim],
  );

  return (
    <>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
        <div>
          <h1>
            Live transcript{" "}
            {run && <span className={`pill ${run.status}`}>{isLive ? "● live" : run.status}</span>}
          </h1>
          <p className="sub">
            {run ? (
              <>
                {run.call_type ? `#${run.call_type} ${CALL_TYPES[run.call_type] ?? ""}` : "call type not set"}
                {" · "}{run.target_app ?? "?"} ({run.capture_mode ?? "?"}) · STT {run.stt_provider}/{run.language}
                {" · "}<Link href={`/runs/${run.id}`}>run {run.id.slice(0, 8)}</Link>
                {" · "}<Link href="/runs">all test runs</Link>
              </>
            ) : "Waiting for the desktop app to start a capture…"}
          </p>
        </div>
        <span className="muted">
          <span className={`dot ${connected ? "on" : "off"}`} />
          {connected ? "API connected" : "API offline — retrying"}
        </span>
      </div>

      <div className="grid live-grid">
        <section className="panel">
          <div
            className="transcript"
            ref={boxRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
            }}
          >
            {lines.length === 0 && interimRows.length === 0 && (
              <p className="empty">No speech yet.</p>
            )}
            {lines.map((l, i) => (
              <div key={i} className={`line ${l.stream}`}>
                <span className="who">{SPEAKER[l.stream]}</span>
                <span>{l.text}</span>
                <span className="meta">{fmtTime(l.t_start_ms)} · {fmtMs(l.latency_ms)}</span>
                {l.read && <ReadChips read={l.read} />}
              </div>
            ))}
            {interimRows.map(([tag, v]) => (
              <div key={`i-${tag}`} className={`line ${tag} interim`}>
                <span className="who">{SPEAKER[tag]}</span>
                <span>{v!.text}</span>
                <span className="meta">{fmtMs(v!.latency_ms)}</span>
              </div>
            ))}
          </div>
        </section>

        <aside className="grid" style={{ alignContent: "start" }}>
          <section className="panel">
            <h2>Jarvis</h2>
            {insight ? <InsightView insight={insight} /> : (
              <p className="muted">{stats?.jarvis === "off"
                ? "Off. Add ANTHROPIC_API_KEY to .env and restart the API."
                : "Waiting for a few customer lines."}</p>
            )}
          </section>
          <section className="panel">
            <h2>Levels</h2>
            {(["A", "B"] as StreamTag[]).map((tag) => (
              <Meter key={tag} tag={tag} db={levels[tag]} />
            ))}
          </section>

          <section className="panel">
            <h2>Latency (speech → final transcript)</h2>
            <dl className="kv">
              <dt>Median, both</dt><dd>{fmtMs(stats?.latency_median_ms)}</dd>
              <dt>Worst, both</dt><dd>{fmtMs(stats?.latency_worst_ms)}</dd>
              {(["A", "B"] as StreamTag[]).map((tag) => {
                const s = stats?.streams[tag];
                return [
                  <dt key={`${tag}m`}>{SPEAKER[tag]} median / worst</dt>,
                  <dd key={`${tag}v`}>
                    {fmtMs(s?.latency_final_median_ms)} / {fmtMs(s?.latency_final_worst_ms)}
                  </dd>,
                  <dt key={`${tag}i`}>{SPEAKER[tag]} interim median</dt>,
                  <dd key={`${tag}iv`}>{fmtMs(s?.latency_interim_median_ms)}</dd>,
                ];
              })}
            </dl>
          </section>

          <section className="panel">
            <h2>Capture health</h2>
            <dl className="kv">
              {(["A", "B"] as StreamTag[]).map((tag) => {
                const s = stats?.streams[tag];
                return [
                  <dt key={`${tag}f`}>{SPEAKER[tag]} frames / gaps</dt>,
                  <dd key={`${tag}fv`}>{s ? `${s.frames} / ${s.gaps}` : "—"}</dd>,
                  <dt key={`${tag}a`}>{SPEAKER[tag]} speech seconds</dt>,
                  <dd key={`${tag}av`}>{s ? s.active_s : "—"}</dd>,
                ];
              })}
              <dt>Desktop CPU</dt><dd>{tele.cpu_pct != null ? `${Number(tele.cpu_pct).toFixed(1)} %` : "—"}</dd>
              <dt>Battery</dt>
              <dd>
                {tele.battery_pct != null ? `${tele.battery_pct} %${tele.on_ac ? " (AC)" : ""}` : "—"}
              </dd>
              <dt>WS reconnects</dt><dd>{run?.reconnects ?? 0}</dd>
            </dl>
            {errors.map((e, i) => <p key={i} className="err">{e}</p>)}
          </section>
        </aside>
      </div>
    </>
  );
}

function Meter({ tag, db }: { tag: StreamTag; db: number }) {
  const pct = Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
  return (
    <div className={`meter ${tag}`}>
      <div className="meter-head">
        <span>{SPEAKER[tag]} {tag === "A" ? "(mic)" : "(app audio)"}</span>
        <span className="mono">{db <= -119 ? "silent" : `${db.toFixed(0)} dBFS`}</span>
      </div>
      <div className="meter-bar"><div className="meter-fill" style={{ width: `${pct}%` }} /></div>
    </div>
  );
}
