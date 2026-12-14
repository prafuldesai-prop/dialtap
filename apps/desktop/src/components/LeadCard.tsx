import { Fragment, useCallback, useEffect, useState } from "react";
import {
  Phone, Copy, Check, Flag, Sparkle, NotePencil, Buildings, MapPin, Clock, Waveform, ArrowsClockwise,
} from "@phosphor-icons/react";
import { invoke, inTauri } from "../lib/bridge";
import {
  api, fmtDur, fmtLate, fmtWhen, fromInput, toInput,
  type Followup, type LeadDetail, type Meta,
} from "../lib/api";

interface Props {
  leadId: number;
  meta: Meta;
  refreshKey: number;
  capturing: boolean;
  /** first readiness problem, if the laptop is not ready for calls */
  notReady?: string | null;
  onDialled: (lead: LeadDetail) => void;
  onStartJarvis: (lead: LeadDetail) => void;
  onLogManual: (lead: LeadDetail) => void;
  onChanged: () => void;
}

const QUICK = ["no_answer", "busy", "switched_off"];

export function LeadCard({ leadId, meta, refreshKey, capturing, notReady, onDialled, onStartJarvis, onLogManual, onChanged }: Props) {
  const [lead, setLead] = useState<LeadDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(() => {
    api<LeadDetail>(`/leads/${leadId}`).then((l) => { setLead(l); setError(null); })
      .catch((e) => setError(e.message));
  }, [leadId]);
  useEffect(load, [load, refreshKey]);

  if (error) return <div className="lead-card empty-card"><p className="error">{error}</p></div>;
  if (!lead) return <div className="lead-card empty-card"><div className="skeleton w60" /><div className="skeleton w90" /></div>;

  const dial = async () => {
    if (!lead.phone) return;
    setError(null);
    try {
      if (inTauri) await invoke("open_tel", { number: lead.phone });
      onDialled(lead);
    } catch (e) {
      setError(String(e));
    }
  };

  const quick = async (outcome: string) => {
    setBusy(outcome);
    try {
      const r = await api<{ followup: Followup | null }>("/calls", { body: { lead_id: lead.id, outcome } });
      setToast(`${meta.outcomes[outcome].label} logged.${r.followup ? ` Retry ${fmtWhen(r.followup.due_at)}.` : " No more retries."}`);
      setTimeout(() => setToast(null), 4000);
      load();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const toggleFlag = async () => {
    await api(`/leads/${lead.id}`, { method: "PATCH", body: { flagged: lead.flagged ? 0 : 1 } }).catch(() => {});
    load();
    onChanged();
  };

  const open = lead.followups.filter((f) => f.status === "open");
  const status = meta.lead_statuses[lead.status] ?? lead.status;

  return (
    <article className="lead-card">
      <header className="lead-head">
        <div className="lead-title">
          <h1>{lead.name}</h1>
          <div className="lead-sub muted">
            {lead.company && <span><Buildings size={14} /> {lead.company}</span>}
            {lead.city && <span><MapPin size={14} /> {lead.city}</span>}
            {lead.source && <span>from {lead.source}</span>}
          </div>
        </div>
        <div className="lead-badges">
          <span className={`badge st-${lead.status}`}>{status}</span>
          {lead.temperature && <span className={`badge t-${lead.temperature}`}>{lead.temperature}</span>}
          <button className={`flag ${lead.flagged ? "on" : ""}`} onClick={toggleFlag} aria-pressed={!!lead.flagged}
            title="A flagged lead always gets a follow-up">
            <Flag size={15} weight={lead.flagged ? "fill" : "regular"} /> {lead.flagged ? "Chance" : "Flag"}
          </button>
        </div>
      </header>

      <section className="dial">
        <div className="dial-number">
          <span className="mono">{lead.phone ?? "No phone number"}</span>
          {lead.phone && (
            <button className="icon-btn" aria-label="Copy number" onClick={() => {
              navigator.clipboard?.writeText(lead.phone!).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); });
            }}>{copied ? <Check size={15} /> : <Copy size={15} />}</button>
          )}
        </div>
        <div className="dial-actions">
          {notReady && !capturing && (
            <p className="dial-warn" role="alert">Not ready for calls: {notReady}. See the top of My day.</p>
          )}
          <button className={notReady ? "ghost" : "primary"} disabled={!lead.phone || capturing} onClick={dial}>
            <Phone size={17} weight="fill" /> {notReady ? "Call anyway" : "Call with Phone Link"}
          </button>
          <button className="ghost" disabled={capturing} onClick={() => onStartJarvis(lead)} title="Already on a call with this lead? Start listening now.">
            <Waveform size={16} /> Start Jarvis now
          </button>
          <button className="ghost" onClick={() => onLogManual(lead)}>
            <NotePencil size={16} /> Log call without DialTip
          </button>
        </div>
        <div className="quick-row">
          <span className="muted small">Didn't connect:</span>
          {QUICK.map((k) => (
            <button key={k} className="opt small" disabled={!!busy} onClick={() => quick(k)}>
              {busy === k ? "Saving" : meta.outcomes[k].label}
            </button>
          ))}
          {lead.attempts > 0 && <span className="muted small">{lead.attempts} unanswered in a row</span>}
        </div>
        {toast && <p className="hint pos-text">{toast}</p>}
        {error && <p className="error small">{error}</p>}
      </section>

      {open.length > 0 && (
        <section className="card-sec">
          <h3>Follow-up</h3>
          {open.map((f) => <FollowupRow key={f.id} f={f} onChanged={() => { load(); onChanged(); }} />)}
        </section>
      )}

      {lead.last_summary && (
        <section className="card-sec">
          <h3><Sparkle size={14} /> Last time</h3>
          <p className="last-summary">{lead.last_summary}</p>
        </section>
      )}

      {(lead.notes || Object.keys(lead.extra).length > 0 || lead.email) && (
        <section className="card-sec">
          <h3>Details</h3>
          <dl className="kv">
            {lead.email && <><dt>Email</dt><dd>{lead.email}</dd></>}
            {lead.notes && <><dt>Notes</dt><dd>{lead.notes}</dd></>}
            {Object.entries(lead.extra).map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}
          </dl>
        </section>
      )}

      <section className="card-sec">
        <h3>History</h3>
        {lead.calls.length === 0 ? (
          <p className="muted small">No calls yet. This is a fresh lead.</p>
        ) : (
          <ol className="timeline">
            {lead.calls.map((c) => (
              <li key={c.id} className={c.connected ? "conn" : ""}>
                <div className="tl-head">
                  <strong>{meta.outcomes[c.outcome]?.label ?? c.outcome}</strong>
                  {c.interest && <span className={`badge t-${c.interest}`}>{c.interest}</span>}
                  <span className={`badge ${c.mode === "dialtip" ? "rec" : ""}`}>{c.mode === "dialtip" ? "Recorded" : "Manual"}</span>
                  {c.flagged ? <Flag size={13} weight="fill" className="warn-text" /> : null}
                  <span className="muted small tl-when">{fmtWhen(c.call_at)}{c.duration_s ? ` · ${fmtDur(c.duration_s)}` : ""}{c.rep_name ? ` · ${c.rep_name}` : ""}</span>
                </div>
                {c.summary && <p>{c.summary}</p>}
                {c.next_step && <p className="muted small">Next: {c.next_step}</p>}
                {c.coach_note && <p className="coach-note small">Coach: {c.coach_note}</p>}
              </li>
            ))}
          </ol>
        )}
      </section>
    </article>
  );
}

function FollowupRow({ f, onChanged }: { f: Followup; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [when, setWhen] = useState(toInput(f.due_at));
  const [reason, setReason] = useState("");
  const late = f.due_at < Date.now() / 1000;
  const save = async () => {
    await api(`/followups/${f.id}`, { method: "PATCH", body: { due_at: fromInput(when), reason } }).catch(() => {});
    setEditing(false);
    onChanged();
  };
  return (
    <div className={`fu-row ${late ? "late" : ""}`}>
      <Clock size={16} />
      <div className="fu-main">
        <strong>{fmtWhen(f.due_at)}</strong>{late && <span className="neg-text small"> · {fmtLate(f.due_at)}</span>}
        <span className="muted small"> · {sourceLabel(f.source)}</span>
        {f.note && <div className="small">{f.note}</div>}
      </div>
      {!editing ? (
        <button className="ghost small-btn" onClick={() => setEditing(true)}><ArrowsClockwise size={14} /> Move</button>
      ) : (
        <div className="fu-edit">
          <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
          <input placeholder="Why? (e.g. customer asked)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <button className="primary small-btn" disabled={!reason.trim() || !when} onClick={save}>Save</button>
          <button className="ghost small-btn" onClick={() => setEditing(false)}>Cancel</button>
        </div>
      )}
    </div>
  );
}

export const sourceLabel = (s: Followup["source"]) =>
  ({ rep: "set by you", flag: "flagged chance", ai: "AI spotted a chance", retry: "retry", admin: "set by admin" })[s] ?? s;
