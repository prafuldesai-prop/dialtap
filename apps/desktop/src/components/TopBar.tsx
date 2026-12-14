import { useEffect, useState } from "react";
import { useAppVersion } from "../lib/useAppVersion";
import { Record, Sparkle, WifiHigh, WifiSlash, Waveform, SignOut, SlidersHorizontal, House, PhoneIncoming } from "@phosphor-icons/react";

interface Props {
  phase: "idle" | "starting" | "live" | "ended";
  startedAt: number | null;
  apiConnected: boolean;
  jarvis: "claude" | "mock" | "off" | null;
  userName: string | null;
  view: "home" | "setup";
  onView: (v: "home" | "setup") => void;
  onSignOut: () => void;
  callLabel: string | null;
  onServer: () => void;
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export function TopBar({ phase, startedAt, apiConnected, jarvis, userName, view, onView, onSignOut, callLabel, onServer }: Props) {
  const version = useAppVersion();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (phase !== "live") return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [phase]);
  const elapsed = startedAt ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
  const recording = phase === "live";
  const inCall = phase === "live" || phase === "ended";

  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="brand">
          <Waveform size={20} weight="bold" />
          <span>DialTip</span>
          {version && <span className="app-version" title="DialTip app version (updates itself)">v{version}</span>}
        </div>
        {userName && !inCall && (
          <nav className="tabs" aria-label="Sections">
            <button className={view === "home" ? "on" : ""} onClick={() => onView("home")}><House size={15} /> My day</button>
            <button className={view === "setup" ? "on" : ""} onClick={() => onView("setup")}><SlidersHorizontal size={15} /> Audio setup</button>
          </nav>
        )}
      </div>

      <div className="topbar-center" aria-live="polite">
        {recording && (
          <div className="consent" role="status">
            <Record size={14} weight="fill" className="rec" />
            Recording
            <span className="mono">{fmt(elapsed)}</span>
          </div>
        )}
        {phase === "ended" && <div className="pill">Call ended: wrap it up</div>}
        {!inCall && callLabel && (
          <div className="pill live-pill"><PhoneIncoming size={14} weight="fill" /> {callLabel}</div>
        )}
      </div>

      <div className="topbar-status">
        <button className={`status status-btn ${apiConnected ? "ok" : "bad"}`} title="DialTip server: click to change its address" onClick={onServer}>
          {apiConnected ? <WifiHigh size={16} /> : <WifiSlash size={16} />}
          {apiConnected ? "Server" : "Server offline"}
        </button>
        <span className={`status ${jarvis === "claude" ? "ok" : jarvis === "mock" ? "warn" : ""}`} title="Who analyses the call">
          <Sparkle size={16} weight={jarvis === "claude" ? "fill" : "regular"} />
          {jarvis === "claude" ? "Claude" : jarvis === "mock" ? "Jarvis (mock)" : jarvis === "off" ? "Jarvis off" : "Jarvis"}
        </span>
        {userName && (
          <span className="user">
            {userName}
            {!inCall && <button className="icon-btn" aria-label="Sign out" title="Sign out" onClick={onSignOut}><SignOut size={16} /></button>}
          </span>
        )}
      </div>
    </header>
  );
}
