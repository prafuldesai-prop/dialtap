import { useEffect, useState } from "react";
import { ArrowClockwise, CheckCircle, Flag, Sparkle, WarningCircle } from "@phosphor-icons/react";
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
  /** The recorded call: transcript, Vani reads, recording. Null while the call is still closing. */
  record: CallRecord | null;
  lead: Lead | null;
  suggestions?: Lead[];
  onSaved: (r: SavedCall) => void;
  onCancel: () => void;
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

/** Short wrap-up after a recorded call: Vani drafts it, the rep checks it and saves to the portal. */
export function WrapUp({ meta, record, lead: initialLead, suggestions, onSaved, onCancel }: Props) {
  const [lead, setLead] = useState<Lead | null>(initialLead);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [interest, setInterest] = useState<Interest | null>(null);
  const [summary, setSummary] = useState("");
  const [nextStep, setNextStep] = useState("");
  const [followup, setFollowup] = useState<number | null>(null);
  const [followupFromAi, setFollowupFromAi] = useState(false);
  const [flagged, setFlagged] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savingStep, setSavingStep] = useState<string | null>(null);

  useEffect(() => setLead(initialLead), [initialLead]);

  // Ask Vani to pre-fill the form as soon as the recording is closed.
  const fetchDraft = () => {
    if (!record) return;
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
        setDraft(d);
        if (d.outcome) setOutcome((o) => o ?? d.outcome);
        if (d.interest) setInterest((i) => i ?? d.interest);
        if (d.summary) setSummary(d.summary);
        if (d.next_step) setNextStep((n) => n || d.next_step);
        if (d.followup_ts) { setFollowup((f) => f ?? d.followup_ts); setFollowupFromAi(true); }
        if (d.lead) setLead((l) => l ?? { ...d.lead!, extra: {} });
      })
      .catch((e) => setError(`Vani could not draft the call: ${e.message}. Fill it in yourself.`))
      .finally(() => setDrafting(false));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(fetchDraft, [record]);

  const connected = outcome != null && !NOT_CONNECTED.includes(outcome);
  const closes = outcome != null && CLOSES.has(outcome);
  const autoFollowup = !followup && !closes && connected &&
    (flagged || interest === "hot" || interest === "warm" || POSITIVE.has(outcome!));
  const ready = lead != null && outcome != null && !saving && record != null;

  const save = async () => {
    if (!lead || !outcome || !record) return;
    setSaving(true);
    setError(null);
    try {
      let rec: { path: string; bytes: number } | null = null;
      if (record.recording) {
        setSavingStep("Uploading the recording");
        rec = await uploadRecording(record.recording).catch(() => null);
        if (!rec) setError("The recording could not be uploaded; it stays on this laptop. Saving the call without it.");
      }
      setSavingStep("Saving");
      const r = await api<SavedCall>("/calls", {
        body: {
          lead_id: lead.id, outcome, interest: connected ? interest : null, summary, next_step: nextStep,
          followup_at: closes ? null : followup, followup_source: followupFromAi ? "ai" : "rep",
          followup_note: nextStep || null, flagged,
          recorded: {
            recording_path: rec?.path ?? null, recording_bytes: rec?.bytes ?? null,
            insights: record.insights,
            lines: record.lines.map((l) => ({ speaker: speaker(l.stream), text: l.text, t_start_ms: l.t_start_ms, t_end_ms: l.t_end_ms, read: l.read ?? null })),
          },
          call_at: Math.round(record.startedAt / 1000),
          no_dialtip_reason: null, direction: "outgoing",
          duration_s: record.durationS,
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

  return (
    <aside className="wrap" aria-label="Wrap up">
      <div className="wrap-head">
        <h2>Wrap up the call</h2>
        <span className={`ai-chip ${drafting || !record ? "busy" : ""}`}>
          <Sparkle size={14} weight="fill" />
          {!record ? "Closing the recording" : drafting ? "Vani is reading the call" : draft?.source === "claude" ? "Drafted by Vani. Check it, then save." : "Fill in what happened"}
          {!drafting && record && <button className="icon-btn" style={{ width: 24, height: 24 }} aria-label="Ask Vani again" title="Ask Vani again" onClick={fetchDraft}><ArrowClockwise size={13} /></button>}
        </span>
      </div>

      <div className="wrap-body">
        <section className="wrap-sec">
          <h3>Who was it</h3>
          <LeadPicker value={lead} onChange={setLead} suggestions={suggestions} />
        </section>

        <section className="wrap-sec">
          <h3>What happened</h3>
          <div className="opts" role="radiogroup" aria-label="Outcome, connected">
            {CONNECTED.map((k) => (
              <button key={k} role="radio" aria-checked={outcome === k} className={`opt ${k === "not_interested" || k === "do_not_call" ? "neg" : ""}`}
                onClick={() => setOutcome(k)}>{meta.outcomes[k]?.label ?? k}</button>
            ))}
          </div>
          <div className="opts quiet" role="radiogroup" aria-label="Outcome, not connected">
            {NOT_CONNECTED.map((k) => (
              <button key={k} role="radio" aria-checked={outcome === k} className="opt" onClick={() => setOutcome(k)}>{meta.outcomes[k]?.label ?? k}</button>
            ))}
          </div>
        </section>

        {connected && (
          <section className="wrap-sec">
            <h3>How interested</h3>
            <div className="seg" role="radiogroup" aria-label="Interest" style={{ justifySelf: "start" }}>
              {(["hot", "warm", "cold"] as Interest[]).map((t) => (
                <button key={t} role="radio" aria-checked={interest === t} onClick={() => setInterest(t)}>{t}</button>
              ))}
            </div>
          </section>
        )}

        <section className="wrap-sec">
          <label className="field">
            <span>Summary</span>
            <textarea rows={4} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Vani's summary appears here" />
          </label>
          {draft && (draft.buying_signals.length > 0 || draft.objections.length > 0) && (
            <div className="draft-notes">
              {draft.buying_signals.length > 0 && <p><span className="pos-text">Signals:</span> {draft.buying_signals.join("; ")}</p>}
              {draft.objections.length > 0 && <p><span className="neg-text">Objections:</span> {draft.objections.join("; ")}</p>}
            </div>
          )}
          <label className="field">
            <span>Next step</span>
            <input value={nextStep} onChange={(e) => setNextStep(e.target.value)} placeholder="For example: send pricing on WhatsApp, call Thursday" />
          </label>
        </section>

        {!closes && outcome != null && (
          <section className="wrap-sec">
            <h3>Follow-up</h3>
            {connected ? (
              <>
                <div className="opts">
                  <button role="radio" aria-checked={followup == null} className="opt" onClick={() => { setFollowup(null); setFollowupFromAi(false); }}>None</button>
                  {QUICK.map((qk) => (
                    <button key={qk.label} className="opt" onClick={() => { setFollowup(qk.ts()); setFollowupFromAi(false); }}>{qk.label}</button>
                  ))}
                  <input type="datetime-local" className="dt" aria-label="Follow-up date and time" value={toInput(followup)}
                    onChange={(e) => { setFollowup(fromInput(e.target.value)); setFollowupFromAi(false); }} />
                </div>
                {followup && (
                  <p className="hint"><CheckCircle size={15} weight="fill" /> Reminder {fmtWhen(followup)}
                    {followupFromAi && draft?.followup_reason && <span>. Vani: {draft.followup_reason}</span>}
                  </p>
                )}
                {autoFollowup && <p className="hint">No date picked. The portal will remind you next working day at 11:00, because this looks like a chance.</p>}
              </>
            ) : (
              <p className="hint">The portal will set a retry in about 3 hours (up to 3 tries).</p>
            )}
            <button className="flag" onClick={() => setFlagged((f) => !f)} aria-pressed={flagged}>
              <Flag size={15} weight={flagged ? "fill" : "regular"} /> {flagged ? "Flagged as a chance" : "Flag as a chance"}
            </button>
          </section>
        )}

        {error && <p className="error" role="alert"><WarningCircle size={16} /> {error}</p>}
      </div>

      <div className="wrap-foot">
        <button className="btn primary" disabled={!ready} onClick={save}>{saving ? savingStep ?? "Saving" : "Save to portal"}</button>
        <button className="btn ghost" onClick={onCancel} disabled={saving} title="Not a sales call: nothing is sent to the portal">Don't save</button>
        {!lead && <span className="small muted">Pick who the call was with first.</span>}
        {lead && !outcome && <span className="small muted">Pick what happened.</span>}
      </div>
    </aside>
  );
}
