import type { Dispatch, ReactElement, SetStateAction } from "react";
import {
  ArrowClockwise, Bluetooth, DeviceMobile, Headphones, Microphone, PhoneCall,
  Play, SpeakerHigh, WhatsappLogo, AppWindow, WarningCircle,
} from "@phosphor-icons/react";
import { CALL_KINDS, type AudioTarget, type CallKind, type Defaults, type PhoneStatus } from "../lib/types";

export interface Settings {
  apiUrl: string;
  outDir: string;
  language: string;
  output: "headset" | "speakers";
  callKind: CallKind;
  phoneCaptureId: string | null;
  phoneRenderId: string | null;
  bridge: boolean;
  targetPid: number | null;
}

interface Props {
  settings: Settings;
  setSettings: Dispatch<SetStateAction<Settings>>;
  defaults: Defaults | null;
  targets: AudioTarget[];
  phone: PhoneStatus | null;
  scanning: boolean;
  onScan: () => void;
  onStart: () => void;
  starting: boolean;
  error: string | null;
  apiConnected: boolean;
}

const KIND_ICON: Record<CallKind, ReactElement> = {
  phone_sim: <PhoneCall size={22} />,
  phone_whatsapp: <DeviceMobile size={22} />,
  whatsapp_desktop: <WhatsappLogo size={22} />,
  other_app: <AppWindow size={22} />,
};

const codec = (rate: number | null) =>
  rate === 16000 ? "Wideband (mSBC)" : rate === 8000 ? "Narrowband (CVSD)" : rate ? `${rate / 1000} kHz` : "Unknown codec";

const phoneName = (name: string) => name.replace(/^Headset\s*\(/i, "").replace(/\s*Hands-Free AG Audio\)?$/i, "").trim() || name;

export function Setup(p: Props) {
  const { settings: s, setSettings } = p;
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setSettings((x) => ({ ...x, [k]: v }));
  const isPhone = s.callKind === "phone_sim" || s.callKind === "phone_whatsapp";
  const phonesIn = p.phone?.endpoints.filter((e) => e.handsfree && e.flow === "capture") ?? [];
  const phonesOut = p.phone?.endpoints.filter((e) => e.handsfree && e.flow === "render") ?? [];
  const whatsapp = p.targets.filter((t) => t.call_type === 4);
  const bridge = s.callKind === "phone_whatsapp" || s.bridge;

  const ready = isPhone
    ? Boolean(s.phoneCaptureId) && (!bridge || Boolean(s.phoneRenderId))
    : s.callKind === "whatsapp_desktop" ? Boolean(s.targetPid) : true;

  return (
    <main className="setup">
      <section className="setup-main">
        <h1>Audio setup</h1>
        <p className="lede">DialTip detects calls by itself and asks to start Jarvis. Use this page to check your phone link and mic, or to start listening by hand.</p>

        <div className="kinds" role="radiogroup" aria-label="Call type">
          {CALL_KINDS.map((k) => (
            <button
              key={k.kind}
              role="radio"
              aria-checked={s.callKind === k.kind}
              className={`kind ${s.callKind === k.kind ? "on" : ""}`}
              onClick={() => set("callKind", k.kind)}
            >
              <span className="kind-icon">{KIND_ICON[k.kind]}</span>
              <span className="kind-title">{k.title}</span>
              <span className="kind-detail">{k.detail}</span>
            </button>
          ))}
        </div>

        <div className="source">
          <div className="source-head">
            <h2>{isPhone ? "Phone" : s.callKind === "whatsapp_desktop" ? "WhatsApp Desktop" : "App to capture"}</h2>
            <button className="ghost" onClick={p.onScan} disabled={p.scanning}>
              <ArrowClockwise size={16} className={p.scanning ? "spin" : ""} /> {p.scanning ? "Scanning" : "Rescan"}
            </button>
          </div>

          {isPhone && (
            <>
              {phonesIn.length === 0 ? (
                <div className="empty">
                  <Bluetooth size={28} />
                  <div>
                    <strong>No phone audio link found</strong>
                    <ol>
                      <li>Pair the phone in Windows Settings, Bluetooth &amp; devices.</li>
                      <li>On the phone, allow calls / phone audio for this laptop.</li>
                      <li>Start or answer the call, then press Rescan.</li>
                    </ol>
                    <p className="muted">Windows shows the link as "Hands-Free AG Audio". Phone Link sets this up automatically.</p>
                  </div>
                </div>
              ) : (
                <div className="choices">
                  {phonesIn.map((e) => (
                    <label key={e.id} className={`choice ${s.phoneCaptureId === e.id ? "on" : ""}`}>
                      <input type="radio" name="phone" checked={s.phoneCaptureId === e.id}
                        onChange={() => set("phoneCaptureId", e.id)} />
                      <DeviceMobile size={20} />
                      <span className="choice-main">{phoneName(e.name)}</span>
                      <span className="choice-meta">{e.active ? codec(e.mix_rate) : "Connected, start a call"}</span>
                    </label>
                  ))}
                </div>
              )}

              <fieldset className="route">
                <legend>Who carries the call audio</legend>
                <label className={`choice ${!bridge ? "on" : ""} ${s.callKind === "phone_whatsapp" ? "disabled" : ""}`}>
                  <input type="radio" name="route" checked={!bridge} disabled={s.callKind === "phone_whatsapp"}
                    onChange={() => set("bridge", false)} />
                  <span className="choice-main">Phone Link</span>
                  <span className="choice-meta">
                    {p.phone?.phone_link_running ? "Running" : "Not running"}
                  </span>
                </label>
                <label className={`choice ${bridge ? "on" : ""}`}>
                  <input type="radio" name="route" checked={bridge} onChange={() => set("bridge", true)} />
                  <span className="choice-main">This laptop (Route 1)</span>
                  <span className="choice-meta">Mic to phone, phone to your headset</span>
                </label>
                {s.callKind === "phone_whatsapp" && (
                  <p className="muted">WhatsApp calls on the phone need Route 1: Phone Link does not carry them.</p>
                )}
                {bridge && p.phone?.phone_link_running && (
                  <p className="warn"><WarningCircle size={16} /> Close Phone Link for Route 1, or it may hold the audio link.</p>
                )}
                {bridge && phonesOut.length > 1 && (
                  <label className="field">
                    <span>Send rep audio to</span>
                    <select value={s.phoneRenderId ?? ""} onChange={(e) => set("phoneRenderId", e.target.value)}>
                      {phonesOut.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                    </select>
                  </label>
                )}
              </fieldset>
            </>
          )}

          {s.callKind === "whatsapp_desktop" && (
            whatsapp.length === 0 ? (
              <div className="empty">
                <WhatsappLogo size={28} />
                <div>
                  <strong>WhatsApp Desktop is not running</strong>
                  <p className="muted">Open WhatsApp Desktop, start the call, then press Rescan.</p>
                </div>
              </div>
            ) : (
              <div className="choices">
                {whatsapp.map((t) => (
                  <label key={t.pid} className={`choice ${s.targetPid === t.pid ? "on" : ""}`}>
                    <input type="radio" name="wa" checked={s.targetPid === t.pid} onChange={() => set("targetPid", t.pid)} />
                    <WhatsappLogo size={20} />
                    <span className="choice-main">{t.label}</span>
                    <span className="choice-meta">{t.playing ? "Playing audio" : "Quiet"}</span>
                  </label>
                ))}
              </div>
            )
          )}

          {s.callKind === "other_app" && (
            <label className="field">
              <span>Customer audio from</span>
              <select value={s.targetPid ?? ""} onChange={(e) => set("targetPid", e.target.value ? Number(e.target.value) : null)}>
                <option value="">Whole system audio (fallback)</option>
                {p.targets.map((t) => (
                  <option key={t.pid} value={t.pid}>{t.label} ({t.exe}){t.playing ? ", playing" : ""}</option>
                ))}
              </select>
            </label>
          )}
        </div>

        {p.error && <p className="error" role="alert"><WarningCircle size={16} /> {p.error}</p>}

        <div className="start-row">
          <button className="primary" onClick={p.onStart} disabled={!ready || p.starting}>
            <Play size={18} weight="fill" /> {p.starting ? "Starting" : "Start listening"}
          </button>
          {!p.apiConnected && <span className="muted">The API is offline. Start it before the call.</span>}
        </div>
      </section>

      <aside className="setup-side">
        <h2>Before you dial</h2>
        <dl className="facts">
          <dt><Microphone size={16} /> Your mic</dt>
          <dd>{p.defaults?.mic ?? p.defaults?.mic_error ?? "Detecting"}</dd>
        </dl>

        <fieldset className="seg" aria-label="You listen on">
          <legend>You listen on</legend>
          <button className={s.output === "headset" ? "on" : ""} onClick={() => set("output", "headset")}>
            <Headphones size={16} /> Headset
          </button>
          <button className={s.output === "speakers" ? "on" : ""} onClick={() => set("output", "speakers")}>
            <SpeakerHigh size={16} /> Speakers
          </button>
        </fieldset>
        {s.output === "speakers" && <p className="muted small">Speakers leak the customer into your mic. Use a headset for clean separation.</p>}

        <label className="field">
          <span>Call language</span>
          <select value={s.language} onChange={(e) => set("language", e.target.value)}>
            <option value="multi">English + Hindi (Hinglish)</option>
            <option value="en">English</option>
            <option value="hi">Hindi</option>
          </select>
        </label>

        <p className="consent-note">Tell the customer the call is recorded.</p>

        <details className="advanced">
          <summary>Advanced</summary>
          <label className="field">
            <span>Server</span>
            <input value={s.apiUrl} readOnly />
          </label>
          <label className="field">
            <span>Recordings folder</span>
            <input value={s.outDir} onChange={(e) => set("outDir", e.target.value)} />
          </label>
        </details>
      </aside>
    </main>
  );
}
