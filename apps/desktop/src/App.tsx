import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { inTauri, invoke, onCapture, onEvent } from "./lib/bridge";
import { useCallFeed } from "./lib/useCallFeed";
import {
  CALL_KINDS,
  type AudioTarget, type CallKind, type CallSignal, type CaptureInfo, type Defaults, type PhoneStatus,
} from "./lib/types";
import {
  api, fmtWhen, getServer, ingestUrl, loadSession, saveSession, setServer, setUnauthorizedHandler,
  setUnreachableHandler,
  type Day, type Followup, type Lead, type Meta, type Session,
} from "./lib/api";
import { findServer, loadIdentity, probe, saveIdentity, type Health } from "./lib/discover";
import { ServerDialog } from "./components/ServerDialog";
import { useUpdates } from "./lib/useUpdates";
import { useReadiness } from "./lib/useReadiness";
import { notify } from "./lib/notify";
import { Setup, type Settings } from "./components/Setup";
import { LiveCall } from "./components/LiveCall";
import { TopBar } from "./components/TopBar";
import { Login } from "./components/Login";
import { Home } from "./components/Home";
import { CallPrompt } from "./components/CallPrompt";
import { WrapUp, type SavedCall } from "./components/WrapUp";

const LS_KEY = "dialtip.jarvis.settings.v2";
const LS_NOTIFIED = "dialtip.notified";

const DEFAULT_SETTINGS: Settings = {
  apiUrl: "ws://127.0.0.1:8000/ws/ingest",
  outDir: "",
  language: "multi",
  output: "headset",
  callKind: "phone_sim",
  phoneCaptureId: null,
  phoneRenderId: null,
  bridge: false,
  targetPid: null,
};

const NO_SIGNAL: CallSignal = { active: false, source: null, label: null, pid: null, phone_capture_id: null, since_ms: null };
const SOURCE_CALL_TYPE: Record<string, number> = { whatsapp: 4, zoom: 1, teams: 2, browser: 3, phone_link: 5, app: 1 };

type Phase = "idle" | "starting" | "live" | "ended";

const fuToLead = (f: Followup): Lead => ({
  id: f.lead_id, name: f.lead_name ?? "Lead", phone: f.lead_phone ?? null, company: f.lead_company ?? null,
  email: null, city: null, source: null, notes: null, extra: {}, owner_id: f.rep_id, status: f.lead_status ?? "",
  temperature: f.lead_temperature ?? null, flagged: f.lead_flagged ?? 0, attempts: 0, last_contact_at: null,
  last_outcome: null, last_summary: f.lead_last_summary ?? null, created_at: 0,
});

export default function App() {
  const [session, setSession] = useState<Session | null>(loadSession);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [view, setView] = useState<"home" | "setup">("home");
  const [settings, setSettings] = useState<Settings>(() => {
    try {
      return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(LS_KEY) ?? "{}") };
    } catch {
      return DEFAULT_SETTINGS;
    }
  });
  const [defaults, setDefaults] = useState<Defaults | null>(null);
  const [targets, setTargets] = useState<AudioTarget[]>([]);
  const [phone, setPhone] = useState<PhoneStatus | null>(null);
  const [scanning, setScanning] = useState(false);

  const [day, setDay] = useState<Day | null>(null);
  const [dayError, setDayError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);

  const [phase, setPhase] = useState<Phase>("idle");
  const [runId, setRunId] = useState<string | null>(null);
  const [info, setInfo] = useState<CaptureInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [levels, setLevels] = useState({ rep: -120, cust: -120 });
  const [apiLink, setApiLink] = useState<{ connected: boolean; reconnects: number } | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [endReason, setEndReason] = useState<string | null>(null);
  const [callLead, setCallLead] = useState<Lead | null>(null);

  const [signal, setSignal] = useState<CallSignal>(NO_SIGNAL);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [dialled, setDialled] = useState<{ lead: Lead; at: number } | null>(null);
  const [fromSignal, setFromSignal] = useState(false);
  const [autoStopLeft, setAutoStopLeft] = useState<number | null>(null);
  const [keepListening, setKeepListening] = useState(false);
  const [manualLog, setManualLog] = useState<{ lead: Lead | null } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [server, setServerState] = useState(getServer());
  const [serverDialog, setServerDialog] = useState<{ lost: boolean } | null>(null);
  const [searching, setSearching] = useState(false);
  const updates = useUpdates(session ? server : null, phase !== "idle");
  const ready = useReadiness(!!session, phase !== "idle");
  const lastSearch = useRef(0);

  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const serverRef = useRef(server);
  serverRef.current = server;
  const apiUrl = session && server ? ingestUrl(server) : settings.apiUrl;

  const signOut = useCallback(() => {
    if (session) api("/auth/logout", { method: "POST" }).catch(() => {});
    saveSession(null);
    setSession(null);
    setDay(null);
    setSelected(null);
  }, [session]);

  useEffect(() => { setUnauthorizedHandler(() => { saveSession(null); setSession(null); }); }, []);

  // ---- the office PC's address can change: find the server again -----------------------------
  const useServer = useCallback((base: string, h: Health) => {
    const moved = base !== serverRef.current;
    setServer(base);
    saveIdentity(h);
    setServerState(base);
    setServerDialog(null);
    if (moved) {
      setToast(`Connected to the DialTip server at ${base.replace(/^http:\/\//, "")}`);
      setTimeout(() => setToast(null), 5000);
    }
    api<Meta>("/meta").then(setMeta).catch(() => {});
    setRefreshKey((k) => k + 1);
    api<Day>("/me/day").then((d) => { setDay(d); setDayError(null); }).catch(() => {});
  }, []);

  const relocate = useCallback(async () => {
    if (Date.now() - lastSearch.current < 30_000) return;
    lastSearch.current = Date.now();
    const cur = serverRef.current;
    if (cur && (await probe(cur, 3000))) return; // a blip, not a move
    setSearching(true);
    const found = await findServer(cur, undefined, true);
    setSearching(false);
    if (found) useServer(found.server, found.health);
    else setServerDialog((d) => d ?? { lost: true });
  }, [useServer]);

  useEffect(() => { setUnreachableHandler(() => { void relocate(); }); }, [relocate]);

  // Signed in before the server had an identity: remember it now.
  useEffect(() => {
    if (session && server && !loadIdentity()) probe(server).then((h) => h && saveIdentity(h));
  }, [session, server]);

  useEffect(() => {
    try { localStorage.setItem(LS_KEY, JSON.stringify(settings)); } catch { /* storage unavailable */ }
  }, [settings]);

  // ---- data from the server ----------------------------------------------------------------
  const refreshDay = useCallback(() => {
    api<Day>("/me/day").then((d) => { setDay(d); setDayError(null); }).catch((e) => setDayError(e.message));
  }, []);
  const changed = useCallback(() => { setRefreshKey((k) => k + 1); refreshDay(); }, [refreshDay]);

  useEffect(() => {
    if (!session) return;
    api<Meta>("/meta").then(setMeta).catch((e) => setDayError(e.message));
    refreshDay();
    const t = setInterval(refreshDay, 60_000);
    return () => clearInterval(t);
  }, [session, refreshDay]);

  // Heartbeat: tells the admin this rep has DialTip open (and whether it is recording).
  useEffect(() => {
    if (!session) return;
    const beat = () => api("/me/heartbeat", { body: { capturing: phaseRef.current === "live" } }).catch(() => {});
    beat();
    const t = setInterval(beat, 60_000);
    return () => clearInterval(t);
  }, [session]);

  // Follow-up reminders: a Windows notification when one is due within 10 minutes (once each).
  useEffect(() => {
    if (!day) return;
    const today = new Date().toDateString();
    let seen: { day: string; ids: number[] };
    try { seen = JSON.parse(localStorage.getItem(LS_NOTIFIED) ?? "null") ?? { day: today, ids: [] }; } catch { seen = { day: today, ids: [] }; }
    if (seen.day !== today) seen = { day: today, ids: [] };
    const soon = Date.now() / 1000 + 600;
    const due = [...day.overdue, ...day.due_today].filter((f) => f.due_at <= soon && !seen.ids.includes(f.id));
    if (due.length === 0) return;
    if (due.length === 1) {
      const f = due[0];
      notify(`Follow up: ${f.lead_name}`, `${fmtWhen(f.due_at)}${f.note ? ` · ${f.note}` : ""}`);
    } else {
      notify(`${due.length} follow-ups due`, due.slice(0, 3).map((f) => f.lead_name).join(", ") + (due.length > 3 ? "…" : ""));
    }
    seen.ids.push(...due.map((f) => f.id));
    localStorage.setItem(LS_NOTIFIED, JSON.stringify(seen));
  }, [day]);

  // ---- audio devices -----------------------------------------------------------------------
  const scan = useCallback(async () => {
    setScanning(true);
    try {
      const [t, p] = await Promise.all([
        invoke<AudioTarget[]>("audio_targets"),
        invoke<PhoneStatus>("phone_status"),
      ]);
      setTargets(t);
      setPhone(p);
      setSettings((s) => {
        const phonesIn = p.endpoints.filter((e) => e.handsfree && e.flow === "capture");
        const phonesOut = p.endpoints.filter((e) => e.handsfree && e.flow === "render");
        const capture = phonesIn.some((e) => e.id === s.phoneCaptureId) ? s.phoneCaptureId : phonesIn[0]?.id ?? null;
        const render = phonesOut.some((e) => e.id === s.phoneRenderId) ? s.phoneRenderId : phonesOut[0]?.id ?? null;
        const pidOk = t.some((x) => x.pid === s.targetPid);
        return { ...s, phoneCaptureId: capture, phoneRenderId: render, targetPid: pidOk ? s.targetPid : null };
      });
      return p;
    } catch (e) {
      setError(String(e));
      return null;
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    invoke<Defaults>("defaults").then((d) => {
      setDefaults(d);
      setSettings((s) => ({ ...s, outDir: s.outDir || d.out_dir }));
    }).catch((e) => setError(String(e)));
    scan();
    if (inTauri) invoke<CallSignal>("call_watch_state").then(setSignal).catch(() => {});
  }, [scan]);

  // ---- events from the desktop core --------------------------------------------------------
  useEffect(() => onCapture((ev) => {
    switch (ev.kind) {
      case "levels": setLevels({ rep: ev.rep_db, cust: ev.customer_db }); break;
      case "started": setRunId(ev.run_id); break;
      case "connection": setApiLink(ev); break;
      case "log": if (ev.level === "error") setError(ev.message); break;
      case "stopped":
        setEndReason(ev.reason);
        setPhase("ended");
        setAutoStopLeft(null);
        setLevels({ rep: -120, cust: -120 });
        break;
    }
  }), []);

  useEffect(() => onEvent<CallSignal>("call_watch", (s) => {
    setSignal(s);
    if (s.active && phaseRef.current === "idle") notify("Call detected", `${s.label ?? "A call"}: open DialTip to start Jarvis.`);
  }), []);

  // Browser preview: follow whatever run the API is showing.
  const follow = useCallback((id: string, ended: boolean) => {
    if (inTauri) return;
    if (!ended) {
      setRunId(id);
      setStartedAt(Date.now());
      setPhase("live");
    } else if (phaseRef.current === "live") {
      setPhase("ended");
    }
  }, []);

  const feed = useCallFeed(apiUrl, runId, follow, session?.token);

  // ---- start / stop ------------------------------------------------------------------------
  const startCapture = async (lead: Lead | null, sig: CallSignal | null) => {
    if (!session) return;
    setError(null);
    setPhase("starting");
    setRunId(null);
    setEndReason(null);
    setKeepListening(false);
    let callType: number;
    let targetPid: number | null = null;
    let targetName = "system";
    let phoneCaptureId: string | null = null;
    let bridge = false;
    let phoneRenderId: string | null = null;

    if (sig?.active && (sig.source === "phone" || sig.source === "phone_link")) {
      // Phone call: tap the phone's hands-free audio link (works with Phone Link carrying the call).
      let id = sig.phone_capture_id ?? null;
      if (!id) {
        const p = await scan();
        id = p?.endpoints.find((e) => e.handsfree && e.flow === "capture" && e.active)?.id
          ?? p?.endpoints.find((e) => e.handsfree && e.flow === "capture")?.id ?? settings.phoneCaptureId;
      }
      if (id) {
        phoneCaptureId = id;
        targetName = "Bluetooth phone";
      } else if (sig.pid) {
        targetPid = sig.pid;
        targetName = "Phone Link";
      }
      callType = 5;
    } else if (sig?.active && sig.pid) {
      targetPid = sig.pid;
      targetName = sig.label ?? "call app";
      callType = SOURCE_CALL_TYPE[sig.source ?? "app"] ?? 1;
    } else {
      // Started by hand: use the audio setup page's choice.
      const kind = CALL_KINDS.find((k) => k.kind === settings.callKind)!;
      const isPhone = settings.callKind === "phone_sim" || settings.callKind === "phone_whatsapp";
      const target = targets.find((t) => t.pid === settings.targetPid);
      callType = kind.callType + (isPhone && settings.bridge && settings.callKind === "phone_sim" ? 4 : 0);
      targetPid = isPhone ? null : settings.targetPid;
      targetName = isPhone ? "Bluetooth phone" : target?.exe ?? "system";
      phoneCaptureId = isPhone ? settings.phoneCaptureId : null;
      bridge = isPhone && (settings.bridge || settings.callKind === "phone_whatsapp");
      phoneRenderId = isPhone ? settings.phoneRenderId : null;
    }

    try {
      const res = await invoke<CaptureInfo>("start_capture", {
        config: {
          apiUrl, targetPid, targetName, callType,
          outDir: settings.outDir || defaults?.out_dir || ".",
          language: settings.language,
          audioOutput: settings.output,
          phoneCaptureId, bridge, phoneRenderId,
          authToken: session.token,
          leadId: lead?.id ?? null,
        },
      });
      setInfo(res);
      setCallLead(lead);
      setFromSignal(Boolean(sig?.active) && !bridge);
      if (lead) setSelected(lead.id);
      setStartedAt(Date.now());
      setPhase("live");
    } catch (e) {
      setError(String(e));
      setPhase("idle");
    }
  };

  const stop = useCallback(async () => {
    setAutoStopLeft(null);
    try { await invoke("stop_capture"); } catch (e) { setError(String(e)); }
  }, []);

  // The detector says the call ended: count down 5 s, then save (the rep can keep listening).
  useEffect(() => {
    if (phase !== "live" || !fromSignal || keepListening) { setAutoStopLeft(null); return; }
    if (signal.active) { setAutoStopLeft(null); return; }
    if (startedAt && Date.now() - startedAt < 8000) return;
    setAutoStopLeft(5);
  }, [signal.active, phase, fromSignal, keepListening, startedAt]);

  useEffect(() => {
    if (autoStopLeft == null) return;
    if (autoStopLeft <= 0) { stop(); return; }
    const t = setTimeout(() => setAutoStopLeft((s) => (s == null ? null : s - 1)), 1000);
    return () => clearTimeout(t);
  }, [autoStopLeft, stop]);

  const finishCall = (r: SavedCall | null) => {
    setPhase("idle");
    setRunId(null);
    setInfo(null);
    setCallLead(null);
    setStartedAt(null);
    if (r) {
      setSelected(r.call.lead_id);
      setToast(r.followup ? `Saved. Follow-up ${fmtWhen(r.followup.due_at)}.` : "Saved.");
      setTimeout(() => setToast(null), 5000);
    }
    changed();
  };

  // ---- derived -----------------------------------------------------------------------------
  const suggestions = useMemo(() => {
    const out: Lead[] = [];
    const add = (l: Lead) => { if (!out.some((x) => x.id === l.id)) out.push(l); };
    if (dialled && Date.now() - dialled.at < 5 * 60_000) add(dialled.lead);
    day?.overdue.forEach((f) => add(fuToLead(f)));
    day?.due_today.forEach((f) => add(fuToLead(f)));
    return out.slice(0, 6);
  }, [dialled, day]);
  const likely = dialled && Date.now() - dialled.at < 5 * 60_000 ? dialled.lead : null;
  const showPrompt = Boolean(session && meta && signal.active && phase === "idle" && dismissed !== signal.since_ms && !manualLog);

  // ---- render ------------------------------------------------------------------------------
  if (!session) {
    return (
      <MotionConfig reducedMotion="user">
        <div className="shell no-bar"><Login onSignedIn={(s) => { saveSession(s); setServerState(getServer()); setSession(s); }} /></div>
      </MotionConfig>
    );
  }

  const inCall = phase === "live" || phase === "ended";

  return (
    <MotionConfig reducedMotion="user">
      <div className="shell">
        <TopBar
          phase={phase}
          startedAt={startedAt}
          apiConnected={feed.connected && (apiLink?.connected ?? true)}
          jarvis={feed.stats?.jarvis ?? null}
          userName={session.user.name}
          view={view}
          onView={setView}
          onSignOut={signOut}
          callLabel={signal.active ? signal.label : null}
          onServer={() => setServerDialog({ lost: false })}
        />
        {phase === "idle" && updates.state.kind !== "none" && (
          <div className={`update-banner ${updates.state.kind}`} role="status">
            {updates.state.kind === "ready" && <>
              <span>DialTip {updates.state.info.version} is ready.</span>
              <button className="primary" onClick={() => updates.state.kind === "ready" && updates.install(updates.state.info)}>Restart to update</button>
              <button className="ghost" onClick={updates.dismiss}>Later</button>
            </>}
            {updates.state.kind === "installing" && <span>Updating DialTip to {updates.state.info.version}… it will reopen in a few seconds.</span>}
            {updates.state.kind === "failed" && <>
              <span>Update to {updates.state.info.version} failed: {updates.state.error}</span>
              <button className="ghost" onClick={updates.dismiss}>Close</button>
            </>}
          </div>
        )}
        {searching && <div className="search-banner" role="status">The DialTip server is not answering. Searching the office network for it…</div>}
        {inCall && meta ? (
          <LiveCall
            feed={feed}
            levels={levels}
            info={info}
            ended={phase === "ended"}
            endReason={endReason}
            reconnects={apiLink?.reconnects ?? 0}
            onStop={stop}
            onNewCall={() => finishCall(null)}
            title={callLead ? <><strong>{callLead.name}</strong>{callLead.company && <span className="muted"> · {callLead.company}</span>}</> : <span className="muted">Lead not picked yet: choose it in the wrap-up</span>}
            autoStop={autoStopLeft != null ? { left: autoStopLeft, onCancel: () => setKeepListening(true) } : null}
            side={phase === "ended" ? (
              <WrapUp
                meta={meta}
                mode={runId ? "dialtip" : "manual"}
                runId={runId}
                lead={callLead}
                suggestions={suggestions}
                onSaved={finishCall}
                onCancel={() => finishCall(null)}
                cancelLabel="Not a sales call: don't log"
              />
            ) : undefined}
          />
        ) : view === "setup" ? (
          <Setup
            settings={{ ...settings, apiUrl }}
            setSettings={setSettings}
            defaults={defaults}
            targets={targets}
            phone={phone}
            scanning={scanning}
            onScan={scan}
            onStart={() => startCapture(null, null)}
            starting={phase === "starting"}
            error={error}
            apiConnected={feed.connected}
          />
        ) : meta ? (
          <Home
            meta={meta}
            day={day}
            dayError={dayError ?? (error && phase === "idle" ? error : null)}
            refreshKey={refreshKey}
            capturing={phase !== "idle"}
            selected={selected}
            onSelect={setSelected}
            onDialled={(l) => setDialled({ lead: l, at: Date.now() })}
            onStartJarvis={(l) => startCapture(l, signal.active ? signal : null)}
            onLogManual={(l) => setManualLog({ lead: l })}
            onChanged={changed}
            readiness={ready.readiness}
            onFix={ready.fix}
            onRefreshReady={ready.refresh}
          />
        ) : (
          <main className="home-loading"><p className="muted">{dayError ?? "Loading"}</p></main>
        )}

        {showPrompt && (
          <CallPrompt
            signal={signal}
            likely={likely}
            suggestions={suggestions}
            starting={phase !== "idle"}
            error={error}
            onStart={(l) => startCapture(l, signal)}
            onDismiss={() => setDismissed(signal.since_ms)}
          />
        )}

        {serverDialog && (
          <ServerDialog current={server} lost={serverDialog.lost} onUse={useServer} onClose={() => setServerDialog(null)} />
        )}

        {manualLog && meta && (
          <div className="modal-scrim" role="presentation">
            <div className="modal wide" role="dialog" aria-modal="true">
              <WrapUp
                meta={meta}
                mode="manual"
                lead={manualLog.lead}
                suggestions={suggestions}
                onSaved={(r) => { setManualLog(null); finishCall(r); }}
                onCancel={() => setManualLog(null)}
              />
            </div>
          </div>
        )}

        <AnimatePresence>
          {toast && (
            <motion.div className="toast" role="status" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              {toast}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}

export type { CallKind };
