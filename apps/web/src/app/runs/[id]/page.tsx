"use client";

import Link from "next/link";
import { use, useEffect, useState } from "react";
import { InsightView, ReadChips } from "@/components/jarvis";
import {
  CALL_TYPES, SPEAKER, fmtDate, fmtMs, fmtTime, getJSON, patchRun,
  type Insight, type Run, type TranscriptRow,
} from "@/lib/api";

type Form = Partial<Record<keyof Run, string>>;

const TEXT_FIELDS: [keyof Run, string, string?][] = [
  ["phone_model", "Phone model", "e.g. Samsung S23"],
  ["phone_os", "Phone OS", "e.g. Android 15 / iOS 18"],
  ["laptop", "Laptop", "e.g. ThinkPad X1 G11"],
  ["bt_chip", "Bluetooth chip + driver", "e.g. Intel AX211 23.60"],
  ["target_app", "Target app"],
  ["route", "Route", "per_app / system_loopback / route1_bt / browser"],
  ["wav_rep", "Rep WAV path"],
  ["wav_customer", "Customer WAV path"],
];
const BOOL_FIELDS: [keyof Run, string][] = [
  ["rep_captured", "Rep stream captured?"],
  ["customer_captured", "Customer stream captured?"],
  ["clean_separation", "Clean separation (no echo/bleed)?"],
  ["phone_link_on", "Phone Link on?"],
];
const INT_FIELDS: [keyof Run, string][] = [
  ["transcript_errors", "Wrong/missed words (scripted call)"],
  ["crashes", "Crashes"],
];

export default function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [run, setRun] = useState<Run | null>(null);
  const [lines, setLines] = useState<TranscriptRow[]>([]);
  const [insights, setInsights] = useState<Insight[]>([]);
  const [form, setForm] = useState<Form>({});
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    getJSON<Run>(`/runs/${id}`).then((r) => {
      setRun(r);
      setForm(toForm(r));
    }).catch((e) => setMsg(String(e)));
    getJSON<TranscriptRow[]>(`/runs/${id}/transcripts`).then(setLines).catch(() => {});
    getJSON<Insight[]>(`/runs/${id}/insights`).then(setInsights).catch(() => {});
  }, [id]);

  if (!run) return <p className="muted">{msg ?? "Loading…"}</p>;

  const set = (k: keyof Run) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = async () => {
    setSaving(true);
    setMsg(null);
    try {
      const r = await patchRun(id, fromForm(form));
      setRun(r);
      setForm(toForm(r));
      setMsg("Saved.");
    } catch (e) {
      setMsg(`Save failed: ${e}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <p className="muted"><Link href="/runs">← all runs</Link></p>
      <h1>
        Run {run.id.slice(0, 8)}{" "}
        <span className={`pill ${run.verdict.result}`}>{run.verdict.result}</span>{" "}
        <span className={`pill ${run.status}`}>{run.status}</span>
      </h1>
      <p className="sub">
        {fmtDate(run.created_at)} · {run.duration_s != null ? `${Math.round(run.duration_s)} s` : "in progress"} ·
        {" "}{run.capture_mode ?? "?"} · mic: {run.mic_device ?? "?"} · STT {run.stt_provider}/{run.language}
        {run.verdict.reasons.length > 0 && <> · <span className="err">{run.verdict.reasons.join("; ")}</span></>}
      </p>

      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", marginBottom: 16 }}>
        <Stat label="Median latency" value={fmtMs(run.latency_median_ms)} />
        <Stat label="p95 latency" value={fmtMs(run.latency_p95_ms)} />
        <Stat label="Worst latency" value={fmtMs(run.latency_worst_ms)} />
        <Stat label="Dropped frames" value={String(run.drops ?? 0)} />
        <Stat label="Reconnects" value={String(run.reconnects ?? 0)} />
        <Stat label="CPU avg / max" value={run.cpu_avg != null ? `${run.cpu_avg}% / ${run.cpu_max}%` : "—"} />
        <Stat label="Battery" value={run.battery_start != null ? `${run.battery_start}% → ${run.battery_end}%` : "—"} />
        <Stat label="Speech s (rep / cust)" value={`${run.rep_active_s ?? "—"} / ${run.customer_active_s ?? "—"}`} />
      </div>

      <section className="panel" style={{ marginBottom: 16 }}>
        <h2>Test-run form</h2>
        <div className="form">
          <label>
            Call type
            <select value={form.call_type ?? ""} onChange={set("call_type")}>
              <option value="">—</option>
              {Object.entries(CALL_TYPES).map(([n, name]) => <option key={n} value={n}>#{n} {name}</option>)}
            </select>
          </label>
          <label>
            Rep listened on
            <select value={form.audio_output ?? ""} onChange={set("audio_output")}>
              <option value="">—</option>
              <option value="headset">headset</option>
              <option value="speakers">laptop speakers</option>
            </select>
          </label>
          <label>
            Script
            <select value={form.script ?? ""} onChange={set("script")}>
              <option value="">—</option>
              <option value="english">English 2-min</option>
              <option value="hinglish">Hinglish 2-min</option>
              <option value="free">Free conversation</option>
              <option value="stability30">30-min stability</option>
            </select>
          </label>
          {BOOL_FIELDS.map(([k, label]) => (
            <label key={k}>
              {label}
              <select value={form[k] ?? ""} onChange={set(k)}>
                <option value="">—</option>
                <option value="1">yes</option>
                <option value="0">no</option>
              </select>
            </label>
          ))}
          {INT_FIELDS.map(([k, label]) => (
            <label key={k}>
              {label}
              <input type="number" min={0} value={form[k] ?? ""} onChange={set(k)} />
            </label>
          ))}
          {TEXT_FIELDS.map(([k, label, ph]) => (
            <label key={k}>
              {label}
              <input value={form[k] ?? ""} placeholder={ph} onChange={set(k)} />
            </label>
          ))}
          <label className="wide">
            Notes
            <textarea rows={3} value={form.notes ?? ""} onChange={set("notes")} />
          </label>
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          <button onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</button>
          {msg && <span className="muted">{msg}</span>}
        </div>
      </section>

      {insights.length > 0 && (
        <section className="panel" style={{ marginBottom: 16 }}>
          <h2>Jarvis: last read of the call ({insights.length} reads)</h2>
          <InsightView insight={insights[insights.length - 1]} />
        </section>
      )}

      <section className="panel">
        <h2>Transcript ({lines.length} segments)</h2>
        <div className="transcript" style={{ height: "auto", maxHeight: "70vh" }}>
          {lines.length === 0 && <p className="empty">No transcript stored.</p>}
          {lines.map((l, i) => (
            <div key={i} className={`line ${l.stream}`}>
              <span className="who">{SPEAKER[l.stream]}</span>
              <span>{l.text}</span>
              <span className="meta">{fmtTime(l.t_start_ms)} · {fmtMs(l.latency_ms)}</span>
              {l.read && <ReadChips read={l.read} />}
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="panel">
      <div className="muted" style={{ fontSize: 12 }}>{label}</div>
      <div className="mono" style={{ fontSize: 16 }}>{value}</div>
    </div>
  );
}

const EDIT_KEYS: (keyof Run)[] = [
  "call_type", "audio_output", "script", "notes",
  ...BOOL_FIELDS.map(([k]) => k), ...INT_FIELDS.map(([k]) => k), ...TEXT_FIELDS.map(([k]) => k),
];
const NUMERIC = new Set<keyof Run>(["call_type", ...BOOL_FIELDS.map(([k]) => k), ...INT_FIELDS.map(([k]) => k)]);

function toForm(r: Run): Form {
  const f: Form = {};
  for (const k of EDIT_KEYS) f[k] = r[k] == null ? "" : String(r[k]);
  return f;
}

function fromForm(f: Form): Partial<Run> {
  const out: Record<string, string | number | null> = {};
  for (const k of EDIT_KEYS) {
    const v = f[k];
    if (v === undefined) continue;
    out[k] = v === "" ? null : NUMERIC.has(k) ? Number(v) : v;
  }
  return out as Partial<Run>;
}
