import { useEffect, useRef, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowCounterClockwise, Stop } from "@phosphor-icons/react";
import type { CallFeed } from "../lib/useLiveCall";
import type { CaptureInfo } from "../lib/types";
import { Transcript } from "./Transcript";
import { JarvisPanel } from "./JarvisPanel";

interface Props {
  feed: CallFeed;
  levels: { rep: number; cust: number };
  info: CaptureInfo | null;
  ended: boolean;
  endReason: string | null;
  reconnects: number;
  /** A problem the rep should see during the call (e.g. transcription is off). */
  notice?: string | null;
  onStop: () => void;
  onNewCall: () => void;
  /** Replaces the Vani panel once the call has ended (the wrap-up form). */
  side?: ReactNode;
  /** Who the call is with, shown above the transcript. */
  title?: ReactNode;
  /** Call-ended countdown from the detector (seconds left), with a way to keep listening. */
  autoStop?: { left: number; onCancel: () => void } | null;
}

export function LiveCall({ feed, levels, info, ended, endReason, reconnects, onStop, onNewCall, side, title, autoStop, notice }: Props) {
  return (
    <main className={`live ${ended && side ? "wrapping" : ""}`}>
      <section className="live-transcript" aria-label="Live transcript">
        {title && <div className="live-title">{title}</div>}
        {autoStop && !ended && (
          <div className="autostop" role="status">
            The call seems to have ended. Saving in {autoStop.left} s.
            <button className="ghost small-btn" onClick={autoStop.onCancel}>Keep listening</button>
          </div>
        )}
        {notice && !autoStop && <div className="autostop" role="status">{notice}</div>}
        <Transcript lines={feed.lines} interim={feed.interim} ended={ended} reading={feed.stats?.jarvis !== "off"} />
      </section>
      {ended && side ? <aside className="wrap-side">{side}</aside> : <JarvisPanel feed={feed} />}
      <footer className="live-footer">
        <Meter label="You" db={levels.rep} />
        <Meter label="Customer" db={levels.cust} />
        <div className="footer-facts">
          <span title="Speech to transcript, median">
            <span className="muted">Latency</span>{" "}
            <span className="mono">{feed.stats?.latency_median_ms != null ? `${Math.round(feed.stats.latency_median_ms)} ms` : "-"}</span>
          </span>
          {info && (
            <span className="truncate" title={info.customer_source}>
              <span className="muted">Customer audio</span> {sourceLabel(info)}
            </span>
          )}
          {reconnects > 0 && <span className="warn-text">{reconnects} reconnect{reconnects > 1 ? "s" : ""}</span>}
          {feed.sttError && <span className="warn-text truncate" title={feed.sttError}>Transcription issue</span>}
        </div>
        <AnimatePresence mode="wait" initial={false}>
          {ended ? (
            <motion.div key="ended" className="footer-actions" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              {endReason && <span className="muted small truncate" title={endReason}>{endReason}</span>}
              {!side && <button className="primary" onClick={onNewCall}><ArrowCounterClockwise size={16} /> New call</button>}
            </motion.div>
          ) : (
            <motion.div key="live" className="footer-actions" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              <button className="danger" onClick={onStop}><Stop size={16} weight="fill" /> End and save</button>
            </motion.div>
          )}
        </AnimatePresence>
      </footer>
    </main>
  );
}

function sourceLabel(info: CaptureInfo) {
  switch (info.capture_mode) {
    case "bluetooth_handsfree": return `Phone over Bluetooth${info.codec ? `, ${info.codec}` : ""}${info.bridge ? ", Route 1" : ""}`;
    case "process_loopback": return "App audio only";
    default: return "Whole system audio";
  }
}

function Meter({ label, db }: { label: string; db: number }) {
  const ref = useRef<HTMLDivElement>(null);
  // Level meters update 10x a second: write the transform directly instead of re-rendering layout.
  useEffect(() => {
    const pct = Math.max(0, Math.min(1, (db + 60) / 60));
    if (ref.current) ref.current.style.transform = `scaleX(${pct})`;
  }, [db]);
  return (
    <div className="meter">
      <span className="meter-label">{label}</span>
      <div className="meter-track"><div className="meter-fill" ref={ref} /></div>
    </div>
  );
}
