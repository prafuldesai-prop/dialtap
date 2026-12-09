import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { PhoneIncoming, Waveform, X } from "@phosphor-icons/react";
import type { Lead } from "../lib/api";
import type { CallSignal } from "../lib/types";
import { LeadPicker } from "./LeadPicker";

interface Props {
  signal: CallSignal;
  /** Lead the rep just dialled or has open, if any. */
  likely: Lead | null;
  suggestions: Lead[];
  starting: boolean;
  error: string | null;
  onStart: (lead: Lead | null) => void;
  onDismiss: () => void;
}

/** Shown when DialTip detects a call on this laptop: start Jarvis for it? */
export function CallPrompt({ signal, likely, suggestions, starting, error, onStart, onDismiss }: Props) {
  const [lead, setLead] = useState<Lead | null>(likely);
  useEffect(() => setLead((l) => l ?? likely), [likely]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onDismiss();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onDismiss]);

  return (
    <div className="modal-scrim" role="presentation">
      <motion.div className="modal call-prompt" role="dialog" aria-modal="true" aria-labelledby="cp-title"
        initial={{ opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: "spring", stiffness: 320, damping: 28 }}>
        <button className="icon-btn modal-x" aria-label="Not a sales call" onClick={onDismiss}><X size={16} /></button>
        <div className="cp-head">
          <span className="cp-ring"><PhoneIncoming size={22} weight="fill" /></span>
          <div>
            <h2 id="cp-title">Call detected</h2>
            <p className="muted">{signal.label ?? "A call"} is on. Start Jarvis to record, transcribe and read the customer live.</p>
          </div>
        </div>
        <div className="cp-lead">
          <span className="small muted">Who is this call with?</span>
          <LeadPicker value={lead} onChange={setLead} suggestions={suggestions} />
          {!lead && <p className="muted small">Not sure yet? Start anyway and pick the lead in the wrap-up.</p>}
        </div>
        {error && <p className="error small">{error}</p>}
        <div className="cp-actions">
          <button className="primary big" autoFocus disabled={starting} onClick={() => onStart(lead)}>
            <Waveform size={18} weight="bold" /> {starting ? "Starting" : "Start Jarvis"}
          </button>
          <button className="ghost" onClick={onDismiss}>Not a sales call</button>
        </div>
        <p className="consent-note small">Tell the customer the call is recorded.</p>
      </motion.div>
    </div>
  );
}
