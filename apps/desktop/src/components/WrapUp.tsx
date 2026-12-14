import { useEffect, useMemo, useState } from "react";
import { Flag, Sparkle, WarningCircle, CheckCircle, ArrowClockwise } from "@phosphor-icons/react";
import {
  api, fmtWhen, fromInput, slot, toInput,
  type Call, type Draft, type Followup, type Interest, type Lead, type Meta,
} from "../lib/api";
import { LeadPicker } from "./LeadPicker";
import { speaker, type CallRecord } from "../lib/useLiveCall";
import { uploadRecording } from "../lib/upload";

export interface SavedCall { call: Call; followup: Followup | null }

interface Props {
  meta: Meta;
  /** dialtip = recorded in DialTap (Vani fills the form); manual = taken without DialTap */
  mode: "dialtip" | "manual";
  /** The recorded call: transcript, Vani reads, recording. Null while the call is still closing. */
  record?: CallRecord | null;
  lead: Lead | null;
  suggestions?: Lead[];
  onSaved: (r: SavedCall) => void;
  onCancel?: () => void;
  cancelLabel?: string;
}

const CONNECTED = ["interested", "callback", "meeting_booked", "won", "not_interested", "do_not_call"];
const NOT_CONNECTED = ["no_answer", "busy", "switched_off", "wrong_number"];
const POSITIVE = new Set(["interested", "callback", "meeting_booked"]);
const CLOSES = new Set(["won", "not_interested", "do_not_call", "wrong_number"]);

const QUICK: { label: string; ts: () => number }[] = [
  { label: "In 3 hours", ts: () => Math.round(Date.now() / 1000 + 3 * 3600) },
  { label: "Tomorrow 11:00", ts: () => slot(1) },
  { label: "In 2 days", ts: () => slot(2) },
  { label: "Next week", ts: () => slot(7) },
];

export function WrapUp({ meta, mode, record, lead: initialLead, suggestions, onSaved, onCancel, cancelLabel }: Props) {
  const [lead, setLead] = useState<Lead | null>(initialLead);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [interest, setInterest] = useState<Interest | null>(null);
  const [summary, setSummary] = useState("");
  const [nextStep, setNextStep] = useState("");
  const [followup, setFollowup] = useState<number | null>(null);
  const [followupFromAi, setFollowupFromAi] = useState(false);
  const [flagged, setFlagged] = useState(false);
  const [reason, setReason] = useState("");
  const [minutes, setMinutes] = useState("");
  const [direction, setDirection] = useState<"outgoing" | "incoming">("outgoing");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savingStep, setSavingStep] = useState<string | null>(null);

  useEffect(() => setLead(initialLead), [initialLead]);

  const applyDraft = (d: Draft) => {
    setDraft(d);
    if (d.outcome) setOutcome((o) => o ?? d.outcome);
    if (d.interest) setInterest((i) => i ?? d.interest);
    if (d.summary) setSummary((s) => (s.trim() && mode === "manual" ? s : d.summary));
    if (d.next_step) setNextStep((n) => n || d.next_step);
    if (d.followup_ts) {
      setFollowup((f) => f ?? d.followup_ts);
      setFollowupFromAi(true);
    }
  };

  // Recorded call: ask the AI to pre-fill the form as soon as the recording is closed.
  const fetchDraft = () => {
    if (mode !== "dialtip" || !record) return;
    setDrafting(true);
    setError(null);
    const insight = record.insights[record.insights.length - 1] ?? null;
    api<Draft>("/calls/draft", {
      body: {
        lead_id: lead?.id ?? null, duration_s: record.durationS, last_insight: insight,
        lines: record.lines.map((l) => ({ speaker: speaker(l.stream), text: l.text, read: l.read ? { emotion: l.read.emotion, sentiment: l.read.sentiment } : null })),
      },
    })
      .then((d) => {
        applyDraft(d);
        if (d.lead) setLead((l) => l ?? { ...d.lead!, extra: {} });
        if (d.duration_s) setMinutes(String(Math.max(1, Math.round(d.duration_s / 60))));
      })
      .catch((e) => setError(`Vani could not draft the call: ${e.message}. Fill the form yourself.`))
      .finally(() => setDrafting(false));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(fetchDraft, [record]);

  const readNote = async () => {
    setDrafting(true);
    setError(null);
    try {
      applyDraft(await api<Draft>("/calls/read-note", { body: { note: summary, outcome, lead_id: lead?.id } }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDrafting(false);
    }
  };

  const connected = outcome != null && !NOT_CONNECTED.includes(outcome);
  const closes = outcome != null && CLOSES.has(outcome);
  const autoFollowup = !followup && !closes && outcome != null && connected &&
    (flagged || interest === "hot" || interest === "warm" || POSITIVE.has(outcome) || draft?.interest === "hot" || draft?.interest === "warm");
  const needsReason = mode === "manual" && connected && !reason;
  const ready = lead != null && outcome != null && !needsReason && !saving && (mode === "manual" || record != null);

  const save = async () => {
    if (!lead || !outcome) return;
    setSaving(true);
    setError(null);
    try {
      let recorded: Record<string, unknown> | undefined;
      if (mode === "dialtip" && record) {
        let rec: { path: string; bytes: number } | null = null;
        if (record.recording) {
          setSavingStep("Uploading the recording");
          rec = await uploadRecording(record.recording).catch(() => null);
          if (!rec) setError("The recording could not be uploaded; it is kept on this laptop. Saving the call without it.");
        }
        recorded = {
          recording_path: rec?.path ?? null, recording_bytes: rec?.bytes ?? null,
          insights: record.insights,
          lines: record.lines.map((l) => ({ speaker: speaker(l.stream), text: l.text, t_start_ms: l.t_start_ms, t_end_ms: l.t_end_ms, read: l.read ?? null })),
        };
      }
      setSavingStep("Saving");
      const r = await api<SavedCall>("/calls", {
        body: {
          lead_id: lead.id, outcome, interest: connected ? interest : null, summary, next_step: nextStep,
          followup_at: closes ? null : followup, followup_source: followupFromAi ? "ai" : "rep",
          followup_note: nextStep || null, flagged, recorded,
          call_at: record ? Math.round(record.startedAt / 1000) : undefined,
          no_dialtip_reason: mode === "manual" ? reason || null : null, direction,
          duration_s: mode === "manual" ? (minutes ? Number(minutes) * 60 : undefined) : record?.durationS,
          ai: draft && draft.source !== "none" ? draft : undefined,
        },
      });
      onSaved(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
      setSavingStep(null);
    }
  };

  const outcomeButtons = useMemo(() => ({ CONNECTED, NOT_CONNECTED }), []);

  return (
    <div className="wrap">
      <div className="wrap-head">
        <h2>{mode === "dialtip" ? "Wrap up the call" : "Log a call taken without DialTap"}</h2>
        {mode === "dialtip" && (
          <span className={`ai-chip ${drafting ? "busy" : ""}`}>
            <Sparkle size={14} weight="fill" />
            {!record ? "Closing the call" : drafting ? "Vani is reading the call" : draft?.source === "claude" ? "Filled in by Vani, check it" : "Vani draft"}
            {!drafting && record && <button className="icon-btn" aria-label="Ask Vani again" onClick={fetchDraft}><ArrowClockwise size={14} /></button>}
          </span>
        )}
      </div>

      <section className="wrap-sec">
        <h3>Who was it</h3>
        <LeadPicker value={lead} onChange={setLead} suggestions={suggestions} />
      </section>

      <section className="wrap-sec">
        <h3>What happened</h3>
        <div className="chips-row" role="radiogroup" aria-label="Outcome, connected">
          {outcomeButtons.CONNECTED.map((k) => (
            <button key={k} role="radio" aria-checked={outcome === k}
              className={`opt ${outcome === k ? "on" : ""} ${k === "not_interested" || k === "do_not_call" ? "neg" : ""}`}
              onClick={() => setOutcome(k)}>{meta.outcomes[k]?.label ?? k}</button>
          ))}
        </div>
        <div className="chips-row quiet" role="radiogroup" aria-label="Outcome, not connected">
          {outcomeButtons.NOT_CONNECTED.map((k) => (
            <button key={k} role="radio" aria-checked={outcome === k} className={`opt small ${outcome === k ? "on" : ""}`}
              onClick={() => setOutcome(k)}>{meta.outcomes[k]?.label ?? k}</button>
          ))}
        </div>
      </section>

      {connected && (
        <section className="wrap-sec">
          <h3>How interested</h3>
          <div className="seg temp-seg" role="radiogroup" aria-label="Interest">
            {(["hot", "warm", "cold"] as Interest[]).map((t) => (
              <button key={t} role="radio" aria-checked={interest === t} className={`${interest === t ? "on" : ""} t-${t}`}
                onClick={() => setInterest(t)}>{t}</button>
            ))}
          </div>
        </section>
      )}

      {mode === "manual" && (
        <section className="wrap-sec two">
          <label className="field">
            <span>Why not DialTap?{connected && <em className="req"> required</em>}</span>
            <select value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">Choose</option>
              {Object.entries(meta.no_dialtip_reasons).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <div className="row gap">
            <label className="field"><span>Minutes</span>
              <input inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/\D/g, ""))} />
            </label>
            <label className="field"><span>Who called</span>
              <select value={direction} onChange={(e) => setDirection(e.target.value as "outgoing" | "incoming")}>
                <option value="outgoing">I called</option>
                <option value="incoming">They called</option>
              </select>
            </label>
          </div>
        </section>
      )}

      {(connected || mode === "dialtip") && (
        <section className="wrap-sec">
          <h3>Summary</h3>
          <textarea rows={mode === "dialtip" ? 4 : 5} value={summary} onChange={(e) => setSummary(e.target.value)}
            placeholder={mode === "manual" ? "What did the customer say? What do they need? What did you agree?" : "Vani's summary appears here"} />
          {mode === "manual" && (
            <button className="ghost small-btn" disabled={!summary.trim() || drafting} onClick={readNote}>
              <Sparkle size={14} /> {drafting ? "Reading" : "Tidy my note and suggest a follow-up"}
            </button>
          )}
          {draft && (draft.buying_signals.length > 0 || draft.objections.length > 0) && (
            <div className="draft-notes small">
              {draft.buying_signals.length > 0 && <p><span className="pos-text">Signals:</span> {draft.buying_signals.join(" · ")}</p>}
              {draft.objections.length > 0 && <p><span className="neg-text">Objections:</span> {draft.objections.join(" · ")}</p>}
            </div>
          )}
          <label className="field">
            <span>Next step</span>
            <input value={nextStep} onChange={(e) => setNextStep(e.target.value)} placeholder="e.g. Send pricing on WhatsApp, call Thursday" />
          </label>
        </section>
      )}

      {!closes && outcome != null && (
        <section className="wrap-sec">
          <h3>Follow-up</h3>
          {connected ? (
            <>
              <div className="chips-row">
                <button className={`opt small ${followup == null ? "on" : ""}`} onClick={() => { setFollowup(null); setFollowupFromAi(false); }}>None</button>
                {QUICK.map((qk) => (
                  <button key={qk.label} className="opt small" onClick={() => { setFollowup(qk.ts()); setFollowupFromAi(false); }}>{qk.label}</button>
                ))}
                <input type="datetime-local" className="dt" value={toInput(followup)}
                  onChange={(e) => { setFollowup(fromInput(e.target.value)); setFollowupFromAi(false); }} />
              </div>
              {followup && (
                <p className="hint">
                  <CheckCircle size={15} weight="fill" className="pos-text" /> Reminder {fmtWhen(followup)}
                  {followupFromAi && draft?.followup_reason && <span className="muted"> · Vani: {draft.followup_reason}</span>}
                </p>
              )}
              {autoFollowup && <p className="hint muted">No date picked: DialTap will remind you next working day at 11:00, because this looks like a chance.</p>}
            </>
          ) : (
            <p className="hint muted">DialTap will try again in about 3 hours (up to 3 tries).</p>
          )}
          <button className={`flag ${flagged ? "on" : ""}`} onClick={() => setFlagged((f) => !f)} aria-pressed={flagged}>
            <Flag size={16} weight={flagged ? "fill" : "regular"} /> {flagged ? "Flagged as a chance" : "Flag as a chance"}
          </button>
        </section>
      )}

      {error && <p className="error" role="alert"><WarningCircle size={16} /> {error}</p>}

      <div className="wrap-actions">
        <button className="primary" disabled={!ready} onClick={save}>{saving ? savingStep ?? "Saving" : "Save call"}</button>
        {onCancel && <button className="ghost" onClick={onCancel}>{cancelLabel ?? "Cancel"}</button>}
        {needsReason && <span className="muted small">Pick why DialTap was not used.</span>}
        {!lead && <span className="muted small">Pick the lead first.</span>}
      </div>
    </div>
  );
}
