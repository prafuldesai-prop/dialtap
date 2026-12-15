import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { ArrowSquareOut, CheckCircle } from "@phosphor-icons/react";
import { inTauri, invoke, onCapture, onEvent } from "./lib/bridge";
import { useLiveCall, type CallRecord } from "./lib/useLiveCall";
import { supabase } from "./lib/cloud";
import { CALL_KINDS, type AudioTarget, type CallSignal, type CaptureInfo, type Defaults, type PhoneStatus } from "./lib/types";
import { api, API_BASE, fmtWhen, setUnauthorizedHandler, type Day, type Followup, type Lead, type Meta, type Session, type User } from "./lib/api";
import { useUpdates } from "./lib/useUpdates";
import { useReadiness } from "./lib/useReadiness";
import { useTheme } from "./lib/useTheme";
import { notify } from "./lib/notify";
import { readHours } from "./lib/callhours";
import { HoursContext } from "./lib/useHours";
import { openPortal } from "./lib/portal";
import { CaptureSettings, captureSummary, type Settings } from "./components/CaptureSettings";
import { Header, type HeaderState } from "./components/Header";
import { LiveCall } from "./components/LiveCall";
import { Login } from "./components/Login";
import { Waiting } from "./components/Waiting";
import { WrapUp, type SavedCall } from "./components/WrapUp";

// Storage keys keep their old names so 0.3.0 installs keep their sign-in and settings.
const LS_KEY = "dialtip.jarvis.settings.v2";
const LS_NOTIFIED = "dialtip.notified";
const LS_USER = "dialtap.user";
const STT_REFRESH_MS = 30 * 60_000;

const loadUser = (): Session | null => {
  try { const u = JSON.parse(localStorage.getItem(LS_USER) ?? "null") as User | null; return u ? { user: u } : null; } catch { return null; }
};

const DEFAULT_SETTINGS: Settings = {
  outDir: "", language: "multi", output: "headset", callKind: "phone_sim",
  phoneCaptureId: null, phoneRenderId: null, bridge: false, targetPid: null,
};

const NO_SIGNAL: CallSignal = { active: false, source: null, label: null, pid: null, phone_capture_id: null, since_ms: null };
const SOURCE_CALL_TYPE: Record<string, number> = { whatsapp: 4, zoom: 1, teams: 2, browser: 3, phone_link: 5, app: 1 };

type Phase = "idle" | "starting" | "live" | "ended";

const fuToLead = (f: Followup): Lead => ({
  id: f.lead_id, name: f.lead_name ?? "Lead", phone: f.lead_phone ?? null, company: f.lead_company ?? null,
  email: null, city: null, country: f.lead_country ?? null, timezone: f.lead_timezone ?? null,
  source: null, notes: null, extra: {}, owner_id: f.rep_id, status: f.lead_status ?? "",
  temperature: f.lead_temperature ?? null, flagged: f.lead_flagged ?? 0, attempts: 0, last_contact_at: null,
  last_outcome: null, last_summary: f.lead_last_summary ?? null, created_at: 0,
});

export default function App() {
  const [theme, setTheme] = useTheme();
  const [session, setSession] = useState<Session | null>(loadUser);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [settings, setSettings] = useState<Settings>(() => {
    try { return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(LS_KEY) ?? "{}") }; } catch { return DEFAULT_SETTINGS; }
  });
  const [showSettings, setShowSettings] = useState(false);
  const [defaults, setDefaults] = useState<Defaults | null>(null);
  const [targets, setTargets] = useState<AudioTarget[]>([]);
  const [phone, setPhone] = useState<PhoneStatus | null>(null);
  const [scanning, setScanning] = useState(false);
  const [day, setDay] = useState<Day | null>(null);

  const [phase, setPhase] = useState<Phase>("idle");
  const [record, setRecord] = useState<CallRecord | null>(null);
  const [info, setInfo] = useState<CaptureInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sttOff, setSttOff] = useState<{ reason: string } | null>(null);
  const [levels, setLevels] = useState({ rep: -120, cust: -120 });
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [endReason, setEndReason] = useState<string | null>(null);
  const [callLead, setCallLead] = useState<Lead | null>(null);
  const [callSource, setCallSource] = useState<string | null>(null);

  const [signal, setSignal] = useState<CallSignal>(NO_SIGNAL);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [fromSignal, setFromSignal] = useState(false);
  const [autoStopLeft, setAutoStopLeft] = useState<number | null>(null);
  const [keepListening, setKeepListening] = useState(false);
  const [toast, setToast] = useState<{ text: string; callId?: number } | null>(null);

  const updates = useUpdates(session ? API_BASE : null, phase !== "idle");
  const ready = useReadiness(!!session, phase !== "idle");

  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  const signOut = useCallback(() => {
    // "local" signs out this app only; the default ("global") would also end the rep's portal sessions.
    void supabase.auth.signOut({ scope: "local" });
    localStorage.removeItem(LS_USER);
    setSession(null);
    setDay(null);
  }, []);

  useEffect(() => { setUnauthorizedHandler(() => { localStorage.removeItem(LS_USER); setSession(null); }); }, []);

  // A stored sign-in: check it is still valid (and refresh the name and role).
  useEffect(() => {
    if (!session) return;
    supabase.auth.getSession().then(({ data, error }) => {
      // No session and no error: genuinely signed out. An error means offline, so keep the rep signed in.
      if (!data.session) { if (!error) signOut(); return; }
      api<User>("/me").then((u) => { localStorage.setItem(LS_USER, JSON.stringify(u)); setSession({ user: u }); }).catch(() => {});
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try { localStorage.setItem(LS_KEY, JSON.stringify(settings)); } catch { /* storage unavailable */ }
  }, [settings]);

  // ---- data from the portal: outcome labels, and today's follow-ups (lead suggestions, reminders) ----
  const refreshDay = useCallback(() => { api<Day>("/me/day").then(setDay).catch(() => {}); }, []);
  useEffect(() => {
    if (!session) return;
    api<Meta>("/meta").then(setMeta).catch((e) => setError(e.message));
    refreshDay();
    const t = setInterval(refreshDay, 60_000);
    return () => clearInterval(t);
  }, [session, refreshDay]);

  // Heartbeat: tells the admin this rep has the app open (and whether it is recording).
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
    if (due.length === 1) notify(`Follow up: ${due[0].lead_name}`, `${fmtWhen(due[0].due_at)}${due[0].note ? `. ${due[0].note}` : ""}`);
    else notify(`${due.length} follow-ups due`, due.slice(0, 3).map((f) => f.lead_name).join(", ") + (due.length > 3 ? " and more" : ""));
    seen.ids.push(...due.map((f) => f.id));
    localStorage.setItem(LS_NOTIFIED, JSON.stringify(seen));
  }, [day]);

  // ---- audio devices -----------------------------------------------------------------------
  const scan = useCallback(async () => {
    setScanning(true);
    try {
      const [t, p] = await Promise.all([invoke<AudioTarget[]>("audio_targets"), invoke<PhoneStatus>("phone_status")]);
      setTargets(t);
      setPhone(p);
      setSettings((s) => {
        const phonesIn = p.endpoints.filter((e) => e.handsfree && e.flow === "capture");
        const phonesOut = p.endpoints.filter((e) => e.handsfree && e.flow === "render");
        const capture = phonesIn.some((e) => e.id === s.phoneCaptureId) ? s.phoneCaptureId : phonesIn[0]?.id ?? null;
        const render = phonesOut.some((e) => e.id === s.phoneRenderId) ? s.phoneRenderId : phonesOut[0]?.id ?? null;
        return { ...s, phoneCaptureId: capture, phoneRenderId: render, targetPid: t.some((x) => x.pid === s.targetPid) ? s.targetPid : null };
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
    if (s.active && phaseRef.current === "idle") notify("Call detected", `${s.label ?? "A call"} is on. Open Vani to start.`);
  }), []);

  const live = useLiveCall(phase === "live" || phase === "ended", callLead?.id ?? null);
  const feed = live.feed;
  const finishLive = live.finish;

  // The core stopped: close the call record (last lines, recording) for the wrap-up.
  useEffect(() => {
    if (phase !== "ended" || record) return;
    let cancelled = false;
    finishLive().then((r) => { if (!cancelled) setRecord(r); });
    return () => { cancelled = true; };
  }, [phase, record, finishLive]);

  // Long call: refresh the Deepgram key so a dropped stream can reconnect.
  useEffect(() => {
    if (phase !== "live" || sttOff) return;
    const t = setInterval(() => {
      api<{ token: string }>("/stt-token", { body: {} }).then((r) => invoke("set_stt_token", { token: r.token })).catch(() => {});
    }, STT_REFRESH_MS);
    return () => clearInterval(t);
  }, [phase, sttOff]);

  // ---- start / stop ------------------------------------------------------------------------
  const startCapture = async (lead: Lead | null, sig: CallSignal | null) => {
    if (!session) return;
    setError(null);
    setPhase("starting");
    setRecord(null);
    setEndReason(null);
    setKeepListening(false);
    setSttOff(null);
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
      if (id) { phoneCaptureId = id; targetName = "Bluetooth phone"; }
      else if (sig.pid) { targetPid = sig.pid; targetName = "Phone Link"; }
      callType = 5;
    } else if (sig?.active && sig.pid) {
      targetPid = sig.pid;
      targetName = sig.label ?? "call app";
      callType = SOURCE_CALL_TYPE[sig.source ?? "app"] ?? 1;
    } else {
      // Started by hand: use the capture settings.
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

    // Short-lived Deepgram key from the portal. Without it the call is still recorded, not transcribed.
    let sttToken: string | null = null;
    try {
      sttToken = (await api<{ token: string }>("/stt-token", { body: {} })).token;
    } catch (e) {
      setSttOff({ reason: e instanceof Error ? e.message : String(e) });
    }
    const keyterms = [lead?.name, lead?.company, lead?.project_name, session.user.name, "DialTap", "Vani"].filter((x): x is string => !!x);

    try {
      const res = await invoke<CaptureInfo>("start_capture", {
        sttToken,
        config: {
          targetPid, targetName, callType, keyterms,
          outDir: settings.outDir || defaults?.out_dir || ".",
          language: settings.language,
          audioOutput: settings.output,
          phoneCaptureId, bridge, phoneRenderId,
        },
      });
      setInfo(res);
      setCallLead(lead);
      setCallSource(sig?.active ? sig.label : null);
      setFromSignal(Boolean(sig?.active) && !bridge);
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
    setError(null);
    setSttOff(null);
    setRecord(null);
    setInfo(null);
    setCallLead(null);
    setCallSource(null);
    setStartedAt(null);
    if (signal.active) setDismissed(signal.since_ms);
    if (r) {
      setToast({ text: r.followup ? `Saved to the portal. Follow-up ${fmtWhen(r.followup.due_at)}.` : "Saved to the portal.", callId: r.call.id });
      setTimeout(() => setToast(null), 7000);
    }
    refreshDay();
  };

  // ---- derived -----------------------------------------------------------------------------
  const suggestions = useMemo(() => {
    const out: Lead[] = [];
    const add = (l: Lead) => { if (!out.some((x) => x.id === l.id)) out.push(l); };
    day?.overdue.forEach((f) => add(fuToLead(f)));
    day?.due_today.forEach((f) => add(fuToLead(f)));
    return out.slice(0, 6);
  }, [day]);
  const detected = session && signal.active && phase !== "live" && phase !== "ended" && dismissed !== signal.since_ms ? signal : null;
  const r = ready.readiness;
  const hours = useMemo(() => readHours(meta?.calling_hours), [meta]);

  // ---- render ------------------------------------------------------------------------------
  if (!session) {
    return (
      <MotionConfig reducedMotion="user">
        <Login onSignedIn={(s) => { localStorage.setItem(LS_USER, JSON.stringify(s.user)); setSession(s); }} />
      </MotionConfig>
    );
  }

  const inCall = phase === "live" || phase === "ended";
  const headerState: HeaderState =
    inCall ? { kind: "in_call" }
      : detected ? { kind: "detected", label: detected.label }
      : r && !r.ready ? { kind: "not_ready", problems: r.checks.filter((c) => !c.ok).length }
      : r ? { kind: "ready", phone: r.phone }
      : { kind: "checking" };

  return (
    <MotionConfig reducedMotion="user">
      <HoursContext.Provider value={hours}>
      <div className="shell">
        <Header state={headerState} userName={session.user.name} theme={theme} onTheme={setTheme} onSignOut={inCall ? null : signOut} />
        <div className="sheet">
          {phase === "idle" && updates.state.kind !== "none" && (
            <div className={`update-bar ${updates.state.kind}`} role="status">
              {updates.state.kind === "ready" && <>
                <span>Vani {updates.state.info.version} is ready to install.</span>
                <button className="btn primary sm" onClick={() => updates.state.kind === "ready" && updates.install(updates.state.info)}>Restart to update</button>
                <button className="btn ghost sm" onClick={updates.dismiss}>Later</button>
              </>}
              {updates.state.kind === "installing" && <span>Updating Vani to {updates.state.info.version}. It reopens in a few seconds.</span>}
              {updates.state.kind === "failed" && <>
                <span>The update to {updates.state.info.version} failed: {updates.state.error}</span>
                <button className="btn ghost sm" onClick={updates.dismiss}>Close</button>
              </>}
            </div>
          )}

          {inCall ? (
            <LiveCall
              feed={feed}
              levels={levels}
              info={info}
              lead={callLead}
              source={callSource}
              startedAt={startedAt}
              ended={phase === "ended"}
              endReason={endReason}
              sttOff={sttOff}
              notice={phase === "live" ? error ?? feed.sttError : null}
              onStop={stop}
              autoStop={autoStopLeft != null ? { left: autoStopLeft, onCancel: () => setKeepListening(true) } : null}
              wrapUp={phase === "ended" && meta ? (
                <WrapUp meta={meta} record={record} lead={callLead} suggestions={suggestions} onSaved={finishCall} onCancel={() => finishCall(null)} />
              ) : undefined}
            />
          ) : (
            <Waiting
              readiness={r}
              onFix={ready.fix}
              onRefreshReady={ready.refresh}
              detected={detected}
              likely={null}
              suggestions={suggestions}
              starting={phase === "starting"}
              error={error}
              onStart={(l) => startCapture(l, signal.active ? signal : null)}
              onDismiss={() => setDismissed(signal.since_ms)}
              onManualStart={() => startCapture(null, null)}
              onOpenSettings={() => { setShowSettings(true); void scan(); }}
              captureSummary={captureSummary(settings, phone, targets)}
              stats={day?.stats ?? null}
            />
          )}
        </div>

        <AnimatePresence>
          {showSettings && !inCall && (
            <CaptureSettings
              settings={settings} setSettings={setSettings} defaults={defaults} targets={targets} phone={phone}
              scanning={scanning} onScan={scan} onClose={() => setShowSettings(false)}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {toast && (
            <motion.div className="toast" role="status" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              <CheckCircle size={17} weight="fill" />
              <span>{toast.text}</span>
              {toast.callId && <button className="link" onClick={() => openPortal(`/calls/${toast.callId}`)}>Open call <ArrowSquareOut size={13} /></button>}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      </HoursContext.Provider>
    </MotionConfig>
  );
}
