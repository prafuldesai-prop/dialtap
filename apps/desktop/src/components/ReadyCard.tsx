import { useState } from "react";
import { ArrowsClockwise, CaretDown, CaretUp, CheckCircle, WarningCircle, XCircle } from "@phosphor-icons/react";
import type { Readiness } from "../lib/useReadiness";

const ACTION_LABEL: Record<string, string> = {
  open_phone_link: "Open Phone Link",
  bluetooth_settings: "Bluetooth settings",
};

/** "Ready for calls" strip on My day: green when everything is set, otherwise what to fix and how. */
export function ReadyCard({ readiness, onFix, onRefresh }: { readiness: Readiness | null; onFix: (a: string) => void; onRefresh: () => void }) {
  const [open, setOpen] = useState(false);
  if (!readiness) return null;
  const problems = readiness.checks.filter((c) => !c.ok);

  if (readiness.ready) {
    return (
      <div className="ready-card ok" role="status">
        <CheckCircle size={18} weight="fill" />
        <span>Ready for calls{readiness.phone ? `: ${readiness.phone} through Phone Link` : ""}</span>
        <button className="icon-btn" aria-label={open ? "Hide checks" : "Show checks"} onClick={() => setOpen(!open)}>
          {open ? <CaretUp size={14} /> : <CaretDown size={14} />}
        </button>
        {open && <CheckList readiness={readiness} onFix={onFix} />}
      </div>
    );
  }

  return (
    <div className="ready-card bad" role="alert">
      <div className="ready-head">
        <WarningCircle size={18} weight="fill" />
        <strong>Not ready for calls</strong>
        <span className="muted small">{problems.length} to fix</span>
        <button className="icon-btn" aria-label="Check again" title="Check again" onClick={onRefresh}><ArrowsClockwise size={15} /></button>
      </div>
      <CheckList readiness={readiness} onFix={onFix} onlyProblems />
      <p className="muted small">Calls taken now are not recorded; the customer's voice won't reach DialTap.</p>
    </div>
  );
}

function CheckList({ readiness, onFix, onlyProblems }: { readiness: Readiness; onFix: (a: string) => void; onlyProblems?: boolean }) {
  return (
    <ul className="ready-list">
      {readiness.checks.filter((c) => !onlyProblems || !c.ok).map((c) => (
        <li key={c.id} className={c.ok ? "ok" : "bad"}>
          {c.ok ? <CheckCircle size={15} weight="fill" /> : <XCircle size={15} weight="fill" />}
          <div>
            <div>{c.label}</div>
            {!c.ok && c.fix && <div className="muted small">{c.fix}</div>}
          </div>
          {!c.ok && c.action && <button className="ghost small-btn" onClick={() => onFix(c.action!)}>{ACTION_LABEL[c.action]}</button>}
        </li>
      ))}
    </ul>
  );
}
