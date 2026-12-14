/**
 * One live call, run on this laptop: Deepgram results from the desktop core become lines
 * (Rep / Customer), each line gets voice measurements and a Vani read, and every few lines Vani
 * reads the whole call (with the lead's project documents). The audio also goes to the recorder.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { onCapture } from "./bridge";
import { api, ApiError } from "./api";
import { CallRecorder } from "./recorder";
import type { Insight, Line, LiveStats, Read, Stream, SttPiece, Voice } from "./types";

const ACTIVE_DB = -45;
const MAX_LINE_MS = 20_000;
const MAX_LINES = 2000;

interface Piece { text: string; t0: number | null; t1: number | null; w0: number | null; w1: number | null }

interface StreamState {
  pending: Piece[];
  frames: { ts: number; db: number }[];
  activeFrames: number;
  connected: boolean | null;
  reconnects: number;
  error: string | null;
}

const newStream = (): StreamState => ({ pending: [], frames: [], activeFrames: 0, connected: null, reconnects: 0, error: null });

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

export interface CallRecord {
  startedAt: number;
  durationS: number;
  lines: Line[];
  insights: Insight[];
  recording: Blob | null;
  recordingError: string | null;
}

const EMPTY: CallFeed = {
  connected: false, lines: [], interim: {}, insight: null, insightAt: null,
  mood: [], stats: null, jarvisError: null, sttError: null,
};

function frameDb(pcm: Int16Array, from: number, n: number) {
  let acc = 0;
  for (let i = from; i < from + n; i++) acc += pcm[i] * pcm[i];
  const rms = Math.sqrt(acc / n);
  return rms > 0 ? 20 * Math.log10(rms / 32768) : -120;
}

function decode(b64: string) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Int16Array(bytes.buffer, 0, bytes.length >> 1);
}

const median = (v: number[]) => {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

export const speaker = (s: Stream) => (s === "A" ? "rep" : "customer");

export function useLiveCall(active: boolean, leadId: number | null) {
  const [feed, setFeed] = useState<CallFeed>(EMPTY);
  const st = useRef<Record<Stream, StreamState>>({ A: newStream(), B: newStream() });
  const lines = useRef<Line[]>([]);
  const insights = useRef<Insight[]>([]);
  const nextId = useRef(1);
  const started = useRef(0);
  const latencies = useRef<number[]>([]);
  const recorder = useRef<CallRecorder | null>(null);
  const vani = useRef({ off: false, running: false, sinceInsight: 0, lastInsight: 0, inflight: 0 });
  const leadRef = useRef(leadId);
  leadRef.current = leadId;

  const talk = () => {
    const a = (st.current.A.activeFrames * 20) / 1000;
    const b = (st.current.B.activeFrames * 20) / 1000;
    return { rep_s: Math.round(a * 10) / 10, customer_s: Math.round(b * 10) / 10, rep_ratio: a + b ? Math.round((a / (a + b)) * 100) / 100 : null };
  };

  const publishStats = useCallback(() => {
    const s = st.current;
    setFeed((f) => ({
      ...f,
      connected: s.A.connected !== false && s.B.connected !== false,
      stats: {
        latency_median_ms: median(latencies.current),
        latency_worst_ms: latencies.current.length ? Math.max(...latencies.current) : null,
        talk: talk(),
        jarvis: vani.current.off ? "off" : "claude",
        streams: { A: { stt_error: s.A.error, gaps: s.A.reconnects }, B: { stt_error: s.B.error, gaps: s.B.reconnects } },
      },
    }));
  }, []);

  // ---- reset per call ---------------------------------------------------------------------
  useEffect(() => {
    if (!active) return;
    st.current = { A: newStream(), B: newStream() };
    lines.current = [];
    insights.current = [];
    latencies.current = [];
    nextId.current = 1;
    started.current = Date.now();
    vani.current = { off: false, running: false, sinceInsight: 0, lastInsight: Date.now(), inflight: 0 };
    recorder.current = new CallRecorder();
    recorder.current.start();
    setFeed({ ...EMPTY, connected: true });
    const t = setInterval(publishStats, 1000);
    return () => clearInterval(t);
  }, [active, publishStats]);

  const lineForVani = (l: Line) => ({
    speaker: speaker(l.stream), text: l.text,
    level_dbfs: l.voice?.level_dbfs ?? null, wpm: l.voice?.wpm ?? null, overlap: l.voice?.overlap ?? false,
    read: l.read ? { emotion: l.read.emotion, intent: l.read.intent, sentiment: l.read.sentiment } : null,
  });

  const vaniFailed = (e: unknown) => {
    const msg = e instanceof Error ? e.message : String(e);
    if (e instanceof ApiError && e.status === 503) vani.current.off = true;
    setFeed((f) => ({ ...f, jarvisError: msg }));
  };

  const readLine = useCallback(async (line: Line) => {
    const v = vani.current;
    if (v.off || v.inflight >= 4) return;
    v.inflight++;
    try {
      const context = lines.current.filter((l) => l.id !== line.id).slice(-12).map(lineForVani);
      const r = await api<{ read: Read | null }>("/vani/read", { body: { line: lineForVani(line), context } });
      if (!r.read) return;
      line.read = r.read;
      setFeed((f) => {
        const idx = f.lines.findIndex((l) => l.id === line.id);
        const next = idx < 0 ? f.lines : f.lines.map((l, i) => (i === idx ? { ...l, read: r.read! } : l));
        const mood = line.stream === "B" ? [...f.mood, { t: Date.now(), sentiment: r.read!.sentiment }].slice(-60) : f.mood;
        return { ...f, lines: next, mood };
      });
    } catch (e) {
      vaniFailed(e);
    } finally {
      v.inflight--;
    }
  }, []);

  const readCall = useCallback(async () => {
    const v = vani.current;
    v.running = true;
    v.sinceInsight = 0;
    try {
      const r = await api<{ insight: Insight | null }>("/vani/insight", {
        body: { lead_id: leadRef.current, lines: lines.current.slice(-60).map(lineForVani), talk: talk() },
      });
      if (r.insight) {
        insights.current.push(r.insight);
        setFeed((f) => ({ ...f, insight: r.insight, insightAt: Date.now(), jarvisError: null }));
      }
    } catch (e) {
      vaniFailed(e);
    } finally {
      v.running = false;
      v.lastInsight = Date.now();
    }
  }, []);

  // ---- a finished line ----------------------------------------------------------------------
  const finalLine = useCallback((stream: Stream, p: Piece) => {
    const s = st.current;
    const t0 = p.w0 ?? p.t0;
    const t1 = p.w1 ?? p.t1;
    let voice: Voice = { level_dbfs: null, wpm: null, overlap: false };
    if (t0 != null && t1 != null && t1 > t0) {
      const mine = s[stream].frames.filter((f) => f.ts >= t0 && f.ts <= t1 && f.db > ACTIVE_DB);
      const other = s[stream === "A" ? "B" : "A"].frames.filter((f) => f.ts >= t0 && f.ts <= t1);
      const dur = (t1 - t0) / 1000;
      voice = {
        level_dbfs: mine.length ? Math.round((mine.reduce((a, f) => a + f.db, 0) / mine.length) * 10) / 10 : null,
        wpm: dur >= 0.6 ? Math.round((p.text.split(/\s+/).length / dur) * 60) : null,
        overlap: other.length ? other.filter((f) => f.db > ACTIVE_DB).length / other.length > 0.3 : false,
      };
    }
    const latency = t1 != null ? Date.now() - t1 : null;
    if (latency != null && latency >= 0 && latency < 60_000) latencies.current.push(latency);
    const line: Line = {
      id: nextId.current++, stream, text: p.text,
      t_start_ms: t0 != null ? t0 - started.current : null,
      t_end_ms: t1 != null ? t1 - started.current : null,
      latency_ms: latency, voice,
    };
    lines.current = [...lines.current, line].sort((a, b) => (a.t_start_ms ?? 0) - (b.t_start_ms ?? 0)).slice(-MAX_LINES);
    setFeed((f) => ({
      ...f,
      lines: [...f.lines, line].sort((a, b) => (a.t_start_ms ?? 0) - (b.t_start_ms ?? 0)).slice(-400),
      interim: { ...f.interim, [stream]: undefined },
    }));
    void readLine(line);
    const v = vani.current;
    v.sinceInsight++;
    const quiet = Date.now() - v.lastInsight;
    const due = quiet > 8000 && (v.sinceInsight >= 3 || (quiet > 15_000 && v.sinceInsight > 0));
    if (due && !v.running && !v.off && lines.current.some((l) => l.stream === "B")) void readCall();
  }, [readLine, readCall]);

  const joined = (parts: Piece[]): Piece => ({
    text: parts.map((p) => p.text).filter(Boolean).join(" "),
    t0: parts[0].t0, t1: parts[parts.length - 1].t1,
    w0: parts.find((p) => p.w0 != null)?.w0 ?? null,
    w1: [...parts].reverse().find((p) => p.w1 != null)?.w1 ?? null,
  });

  const flush = useCallback((stream: Stream) => {
    const s = st.current[stream];
    if (!s.pending.length) return;
    const line = joined(s.pending);
    s.pending = [];
    if (line.text.trim()) finalLine(stream, line);
  }, [finalLine]);

  const onStt = useCallback((stream: Stream, piece: SttPiece) => {
    const s = st.current[stream];
    switch (piece.kind) {
      case "result": {
        const p: Piece = { text: piece.text, t0: piece.t0_ms, t1: piece.t1_ms, w0: piece.w0_ms, w1: piece.w1_ms };
        if (piece.is_final) {
          if (p.text) s.pending.push(p);
          const first = s.pending[0];
          const last = s.pending[s.pending.length - 1];
          const tooLong = !!first && first.t0 != null && last.t1 != null && last.t1 - first.t0 >= MAX_LINE_MS && /[.?!]$/.test(last.text.trim());
          if (piece.speech_final || tooLong) flush(stream);
          else if (p.text) {
            const text = joined(s.pending).text; // read now: the updater runs later, after pending may be cleared
            setFeed((f) => ({ ...f, interim: { ...f.interim, [stream]: text } }));
          }
        } else if (p.text) {
          const text = joined([...s.pending, p]).text;
          setFeed((f) => ({ ...f, interim: { ...f.interim, [stream]: text } }));
        }
        return;
      }
      case "utterance_end": flush(stream); return;
      case "status":
        if (piece.message === "transcription is off") {
          setFeed((f) => ({ ...f, sttError: "Transcription is off for this call. The call is still being recorded." }));
          return;
        }
        s.connected = piece.connected;
        s.reconnects = piece.reconnects;
        s.error = piece.connected ? null : piece.message;
        if (!piece.connected && piece.message) setFeed((f) => ({ ...f, sttError: `${stream === "A" ? "Rep" : "Customer"} transcription: ${piece.message}` }));
        if (piece.connected) setFeed((f) => ({ ...f, sttError: null }));
        return;
      case "error":
        s.error = piece.message;
        setFeed((f) => ({ ...f, sttError: piece.message }));
        return;
    }
  }, [flush]);

  const onAudio = useCallback((stream: Stream, tsMs: number, b64: string) => {
    const pcm = decode(b64);
    const s = st.current[stream];
    for (let i = 0, k = 0; i + 320 <= pcm.length; i += 320, k++) {
      const db = frameDb(pcm, i, 320);
      s.frames.push({ ts: tsMs + k * 20, db });
      if (db > ACTIVE_DB) s.activeFrames++;
    }
    if (s.frames.length > 50 * 120) s.frames.splice(0, s.frames.length - 50 * 90);
    recorder.current?.push(stream === "A" ? 0 : 1, tsMs, pcm);
  }, []);

  useEffect(() => onCapture((ev) => {
    if (ev.kind === "stt") onStt(ev.stream, ev.piece);
    else if (ev.kind === "audio") onAudio(ev.stream, ev.ts_ms, ev.pcm);
  }), [onStt, onAudio]);

  /** After the core stopped: close open lines, finish the recording, hand over everything. */
  const finish = useCallback(async (): Promise<CallRecord> => {
    flush("A");
    flush("B");
    const rec = recorder.current;
    recorder.current = null;
    const blob = rec ? await rec.finish() : null;
    publishStats();
    return {
      startedAt: started.current,
      durationS: Math.round((Date.now() - started.current) / 1000),
      lines: lines.current,
      insights: insights.current,
      recording: blob,
      recordingError: rec?.error ?? null,
    };
  }, [flush, publishStats]);

  return { feed, finish };
}
