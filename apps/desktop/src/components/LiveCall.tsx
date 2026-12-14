import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowSquareOut, Info, Stop, WarningCircle } from "@phosphor-icons/react";
import type { CallFeed } from "../lib/useLiveCall";
import type { CaptureInfo } from "../lib/types";
import type { Lead } from "../lib/api";
import { openPortal } from "../lib/portal";
import { Transcript } from "./Transcript";
import { VaniPanel } from "./VaniPanel";
import { clock, initials } from "./Header";

interface Props {
  feed: CallFeed;
  levels: { rep: number; cust: number };
  info: CaptureInfo | null;
  lead: Lead | null;
  /** What the detector called the call (e.g. "WhatsApp"), if any. */
  source: string | null;
  startedAt: number | null;
  ended: boolean;
  endReason: string | null;
  /** Live transcription could not start (no Deepgram key): record only. */
  sttOff: { reason: string } | null;
  /** Another problem worth showing during the call. */
  notice: string | null;
  onStop: () => void;
  /** Replaces the Vani panel once the call has ended (the wrap-up form). */
  wrapUp?: ReactNode;
  /** Call-ended countdown from the detector (seconds left), with a way to keep listening. */
  autoStop?: { left: number; onCancel: () => void } | null;
}

export function LiveCall(p: Props) {
  const { feed, info, lead, ended } = p;
  const reconnects = (feed.stats?.streams.A.gaps ?? 0) + (feed.stats?.streams.B.gaps ?? 0);
  const elapsed = useElapsed(p.startedAt, !ended);
  const sttOff = p.sttOff != null || feed.sttError?.startsWith("Transcription is off") === true;

  return (
    <main className="live">
      <div className="call-bar">
        <div className="call-who">
          <span className="avatar lg" aria-hidden>{lead ? initials(lead.name) : "?"}</span>
          <div className="truncate">
            <h1 className="truncate">{lead ? lead.name : "Unknown caller"}</h1>
            <p className="truncate">
              {lead ? [lead.company, lead.phone].filter(Boolean).join(", ") || "Lead" : "Pick the lead when you wrap up"}
              {p.source && <span className="src-chip">{p.source} call</span>}
            </p>
          </div>
          {lead && (
            <button className="link small" onClick={() => openPortal(`/leads/${lead.id}`)} title="Open the lead in the portal">
              Lead in portal <ArrowSquareOut size={13} />
            </button>
          )}
        </div>
        {!ended && (
          <div className="meters" aria-hidden>
            <Meter label="You" db={p.levels.rep} />
            <Meter label="Customer" db={p.levels.cust} cust />
          </div>
        )}
        <span className={`rec ${ended ? "ended" : ""}`} role="status">
          {!ended && <span className="dot" aria-hidden />}
          {ended ? "Ended" : "Recording"} <span className="mono">{clock(elapsed)}</span>
        </span>
        {!ended && <button className="btn danger" onClick={p.onStop}><Stop size={15} weight="fill" /> End and save</button>}
      </div>

      <div>
        {p.autoStop && !ended && (
          <div className="banner info" role="status">
            <Info size={16} />
            <span className="grow">The call seems to have ended. Saving in {p.autoStop.left} s.</span>
            <button className="btn secondary sm" onClick={p.autoStop.onCancel}>Keep listening</button>
          </div>
        )}
        {sttOff && !ended && (
          <div className="banner warn" role="status">
            <WarningCircle size={16} weight="fill" />
            <span className="grow" title={p.sttOff?.reason}>
              <strong>Live transcription is off.</strong> The call is still being recorded and will be saved. Ask your admin to check the transcription key in the portal.
            </span>
          </div>
        )}
        {!sttOff && p.notice && !ended && (
          <div className="banner warn" role="status"><WarningCircle size={16} weight="fill" /><span className="grow">{p.notice}</span></div>
        )}
      </div>

      <div className="live-body">
        <Transcript lines={feed.lines} interim={feed.interim} ended={ended} reading={feed.stats?.jarvis !== "off"} sttOff={sttOff} />
        {ended && p.wrapUp ? p.wrapUp : <VaniPanel feed={feed} sttOff={sttOff} />}
      </div>

      <footer className="status-bar">
        <span>Latency <b>{feed.stats?.latency_median_ms != null ? `${Math.round(feed.stats.latency_median_ms)} ms` : "n/a"}</b></span>
        {info && <span className="truncate" title={info.customer_source}>Customer audio <b>{sourceLabel(info)}</b></span>}
        {reconnects > 0 && <span className="warn-text">{reconnects} reconnect{reconnects > 1 ? "s" : ""}</span>}
        <span className="grow" />
        {ended && p.endReason && <span className="truncate" title={p.endReason}>Stopped: {p.endReason}</span>}
        {!ended && <span>Tell the customer the call is recorded</span>}
      </footer>
    </main>
  );
}

function useElapsed(startedAt: number | null, running: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);
  return startedAt ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
}

function sourceLabel(info: CaptureInfo) {
  switch (info.capture_mode) {
    case "bluetooth_handsfree": return `Phone over Bluetooth${info.codec ? `, ${info.codec}` : ""}${info.bridge ? ", through this laptop" : ""}`;
    case "process_loopback": return "App audio only";
    default: return "Whole system audio";
  }
}

function Meter({ label, db, cust }: { label: string; db: number; cust?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  // Levels update 10 times a second: write the transform directly instead of re-rendering layout.
  useEffect(() => {
    const pct = Math.max(0, Math.min(1, (db + 60) / 60));
    if (ref.current) ref.current.style.transform = `scaleX(${pct})`;
  }, [db]);
  return (
    <div className={`meter ${cust ? "cust" : ""}`}>
      <span>{label}</span>
      <div className="meter-track"><div className="meter-fill" ref={ref} /></div>
    </div>
  );
}
