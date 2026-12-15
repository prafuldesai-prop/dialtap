import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowClockwise, ArrowUpRight, CalendarCheck, CaretDown, CaretUp, ChartLineUp, CheckCircle, Clock, ClockCounterClockwise,
  Info, PhoneIncoming, Play, SlidersHorizontal, UsersThree, Waveform, WarningCircle, XCircle,
} from "@phosphor-icons/react";
import type { Lead, RepStats } from "../lib/api";
import type { CallSignal } from "../lib/types";
import type { Readiness } from "../lib/useReadiness";
import { openPortal } from "../lib/portal";
import { LeadPicker } from "./LeadPicker";
import { leadHours, useHours, useNow } from "../lib/useHours";

const ACTION_LABEL: Record<string, string> = { open_phone_link: "Open Phone Link", bluetooth_settings: "Bluetooth settings" };

interface Props {
  readiness: Readiness | null;
  onFix: (action: string) => void;
  onRefreshReady: () => void;
  /** The call detector sees a call and the rep hasn't started or dismissed it. */
  detected: CallSignal | null;
  likely: Lead | null;
  suggestions: Lead[];
  starting: boolean;
  error: string | null;
  onStart: (lead: Lead | null) => void;
  onDismiss: () => void;
  onManualStart: () => void;
  onOpenSettings: () => void;
  /** e.g. "SIM call on phone, Galaxy S23" */
  captureSummary: string;
  stats: RepStats | null;
}

export function Waiting(p: Props) {
  return (
    <div className="waiting">
      <section className="wait-main">
        <AnimatePresence mode="wait" initial={false}>
          {p.detected ? (
            <motion.div key="detected" className="detected" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.22 }}>
              <Detected {...p} signal={p.detected} />
            </motion.div>
          ) : (
            <motion.div key="idle" style={{ display: "grid", gap: 28 }} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.22 }}>
              <Idle {...p} />
            </motion.div>
          )}
        </AnimatePresence>
      </section>
      <PortalSide stats={p.stats} />
    </div>
  );
}

function Idle(p: Props) {
  const r = p.readiness;
  const notReady = r && !r.ready;
  const problems = r ? r.checks.filter((c) => !c.ok).length : 0;
  return (
    <>
      <div className="listen">
        <Pulse tone={notReady ? "warn" : "idle"} icon={notReady ? <WarningCircle size={22} weight="fill" /> : <Waveform size={22} weight="bold" />} />
        <div>
          <h1>{notReady ? `Fix ${problems === 1 ? "one thing" : `${problems} things`} before your next call` : "Waiting for a call"}</h1>
          <p>{notReady
            ? "Vani can't hear the customer until then. Calls taken now won't be recorded."
            : "Take the call on your phone or in WhatsApp Desktop. Vani opens here as soon as it hears one."}</p>
        </div>
      </div>

      <ReadyPanel readiness={r} onFix={p.onFix} onRefresh={p.onRefreshReady} />

      <div style={{ display: "grid", gap: 12 }}>
        <div className="wait-actions">
          <button className="btn secondary" onClick={p.onManualStart} disabled={p.starting}>
            <Play size={15} weight="fill" /> {p.starting ? "Starting" : "Start listening now"}
          </button>
          <button className="btn ghost" onClick={p.onOpenSettings}><SlidersHorizontal size={16} /> Capture settings</button>
        </div>
        <p className="consent-line"><Info size={15} /> Started by hand, Vani listens to: {p.captureSummary}.</p>
        {p.error && <p className="error" role="alert"><WarningCircle size={16} /> {p.error}</p>}
      </div>
    </>
  );
}

function Detected(p: Props & { signal: CallSignal }) {
  const [lead, setLead] = useState<Lead | null>(p.likely);
  useEffect(() => setLead((l) => l ?? p.likely), [p.likely]);
  // Outside the lead's calling hours: a warning to confirm, never a block.
  const [confirming, setConfirming] = useState(false);
  useEffect(() => setConfirming(false), [lead]);
  const hours = useHours();
  const now = useNow();
  const h = lead ? leadHours(lead, hours, now) : null;
  const start = () => {
    if (h && !h.open && !confirming) { setConfirming(true); return; }
    p.onStart(lead);
  };
  const { onDismiss } = p;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (confirming) setConfirming(false); else onDismiss();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onDismiss, confirming]);

  return (
    <>
      <div className="listen">
        <Pulse tone="ringing" icon={<PhoneIncoming size={22} weight="fill" />} />
        <div>
          <h1>{p.signal.label ? `${p.signal.label} call detected` : "Call detected"}</h1>
          <p>Start Vani to record this call, write down both sides and read the customer live.</p>
        </div>
      </div>
      <div className="panel panel-body">
        <div className="who-label">Who is this call with?</div>
        <LeadPicker value={lead} onChange={setLead} suggestions={p.suggestions} />
        {!lead && <p className="small muted" style={{ marginTop: 8 }}>Not sure yet? Start anyway and pick the lead when you wrap up.</p>}
      </div>
      {p.error && <p className="error" role="alert"><WarningCircle size={16} /> {p.error}</p>}
      {confirming && h ? (
        <div className="hours-confirm" role="alertdialog" aria-labelledby="hc-text">
          <div className="hc-head">
            <Clock size={18} weight="bold" />
            <p id="hc-text">It is <strong>{h.localTime} {h.zone}</strong> for this lead. Calling hours open {h.opensAt}. Call anyway?</p>
          </div>
          <div className="row">
            <button className="btn primary" autoFocus disabled={p.starting} onClick={start}>
              <Waveform size={16} weight="bold" /> {p.starting ? "Starting" : "Call anyway"}
            </button>
            <button className="btn ghost" onClick={() => setConfirming(false)}>Back</button>
          </div>
        </div>
      ) : (
        <div className="detected-actions">
          <button className="btn primary lg" autoFocus disabled={p.starting} onClick={start}>
            <Waveform size={18} weight="bold" /> {p.starting ? "Starting" : "Start Vani"}
          </button>
          <button className="btn ghost lg" onClick={p.onDismiss}>Not a sales call</button>
        </div>
      )}
      <p className="consent-line"><Info size={15} /> Tell the customer the call is recorded.</p>
    </>
  );
}

function Pulse({ tone, icon }: { tone: "idle" | "ringing" | "warn"; icon: React.ReactNode }) {
  return (
    <div className={`pulse ${tone}`} aria-hidden>
      {tone !== "warn" && <><span className="pulse-ring" /><span className="pulse-ring r2" /></>}
      <span className="pulse-core">{icon}</span>
    </div>
  );
}

function ReadyPanel({ readiness, onFix, onRefresh }: { readiness: Readiness | null; onFix: (a: string) => void; onRefresh: () => void }) {
  const [open, setOpen] = useState(false);
  if (!readiness) {
    return (
      <div className="panel" aria-busy="true">
        <div className="ready-sum"><span className="muted">Checking your phone link</span></div>
        <div style={{ padding: "0 16px 16px", display: "grid", gap: 8 }}><div className="skeleton w75" /><div className="skeleton w60" /></div>
      </div>
    );
  }
  const problems = readiness.checks.filter((c) => !c.ok);

  if (readiness.ready) {
    return (
      <div className="panel">
        <div className="ready-sum" role="status">
          <CheckCircle size={18} weight="fill" />
          <span>Ready for calls{readiness.phone ? <> with <strong>{readiness.phone}</strong> through Phone Link</> : ""}</span>
          <button className="btn ghost sm" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Hide checks" : "Show checks"} {open ? <CaretUp size={13} /> : <CaretDown size={13} />}
          </button>
        </div>
        {open && <CheckList readiness={readiness} onFix={onFix} />}
      </div>
    );
  }

  return (
    <div className="panel" role="alert">
      <div className="panel-head">
        <span className="panel-title"><WarningCircle size={17} weight="fill" className="warn-text" /> Not ready for calls</span>
        <span className="small muted">{problems.length} to fix</span>
        <button className="icon-btn" aria-label="Check again" title="Check again" onClick={onRefresh}><ArrowClockwise size={16} /></button>
      </div>
      <CheckList readiness={readiness} onFix={onFix} onlyProblems />
    </div>
  );
}

function CheckList({ readiness, onFix, onlyProblems }: { readiness: Readiness; onFix: (a: string) => void; onlyProblems?: boolean }) {
  return (
    <ul className="checks">
      {readiness.checks.filter((c) => !onlyProblems || !c.ok).map((c) => (
        <li key={c.id} className={c.ok ? "ok" : "bad"}>
          {c.ok ? <CheckCircle size={16} weight="fill" /> : <XCircle size={16} weight="fill" />}
          <div>
            <div>{c.label}</div>
            {!c.ok && c.fix && <div className="fix">{c.fix}</div>}
          </div>
          {!c.ok && c.action ? <button className="btn secondary sm" onClick={() => onFix(c.action!)}>{ACTION_LABEL[c.action]}</button> : <span />}
        </li>
      ))}
    </ul>
  );
}

const LINKS = [
  { path: "/leads", title: "Leads", sub: "Your list and lead details", Icon: UsersThree },
  { path: "/followups", title: "Follow-ups", sub: "What's due today", Icon: CalendarCheck },
  { path: "/calls", title: "Call history", sub: "Recordings, transcripts, notes", Icon: ClockCounterClockwise },
  { path: "/dashboard", title: "Dashboard", sub: "Your numbers this week", Icon: ChartLineUp },
];

function PortalSide({ stats }: { stats: RepStats | null }) {
  return (
    <aside className="wait-side" aria-label="DialTap portal">
      {stats && (
        <div style={{ display: "grid", gap: 10 }}>
          <div className="side-title">Today</div>
          <div className="today">
            <div><div className="today-n">{stats.calls}</div><div className="today-l">calls</div></div>
            <div><div className="today-n">{stats.connected}</div><div className="today-l">connected</div></div>
          </div>
        </div>
      )}
      <div style={{ display: "grid", gap: 8 }}>
        <div className="side-title">In the portal</div>
        <nav className="nav-list">
          {LINKS.map(({ path, title, sub, Icon }) => (
            <button key={path} className="nav-row" onClick={() => openPortal(path)}>
              <span className="ni"><Icon size={16} /></span>
              <span className="truncate"><strong>{title}</strong><small className="truncate">{sub}</small></span>
              <ArrowUpRight size={15} />
            </button>
          ))}
        </nav>
      </div>
      <p className="side-foot">Opens in your browser. Calls you save here show up there straight away.</p>
    </aside>
  );
}
