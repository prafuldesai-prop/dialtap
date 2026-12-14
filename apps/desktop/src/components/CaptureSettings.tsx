import { useEffect, type Dispatch, type ReactElement, type SetStateAction } from "react";
import { motion } from "motion/react";
import {
  AppWindow, ArrowClockwise, Bluetooth, DeviceMobile, Headphones, Microphone, PhoneCall,
  SpeakerHigh, WarningCircle, WhatsappLogo, X,
} from "@phosphor-icons/react";
import { CALL_KINDS, type AudioTarget, type CallKind, type Defaults, type PhoneStatus } from "../lib/types";

export interface Settings {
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
  onClose: () => void;
}

const KIND_ICON: Record<CallKind, ReactElement> = {
  phone_sim: <PhoneCall size={18} />,
  phone_whatsapp: <DeviceMobile size={18} />,
  whatsapp_desktop: <WhatsappLogo size={18} />,
  other_app: <AppWindow size={18} />,
};

const codec = (rate: number | null) =>
  rate === 16000 ? "Wideband (mSBC)" : rate === 8000 ? "Narrowband (CVSD)" : rate ? `${rate / 1000} kHz` : "Unknown codec";

export const phoneName = (name: string) => name.replace(/^Headset\s*\(/i, "").replace(/\s*Hands-Free AG Audio\)?$/i, "").trim() || name;

/** One line for the waiting screen: what "Start listening now" will capture. */
export function captureSummary(s: Settings, phone: PhoneStatus | null, targets: AudioTarget[]) {
  const kind = CALL_KINDS.find((k) => k.kind === s.callKind)!;
  if (s.callKind === "phone_sim" || s.callKind === "phone_whatsapp") {
    const ep = phone?.endpoints.find((e) => e.id === s.phoneCaptureId);
    return `${kind.title}${ep ? ` (${phoneName(ep.name)})` : ""}`;
  }
  const t = targets.find((x) => x.pid === s.targetPid);
  return t ? t.label : s.callKind === "other_app" ? "whole system audio" : kind.title;
}

/** Settings for calls started by hand. Detected calls pick their source by themselves. */
export function CaptureSettings(p: Props) {
  const { settings: s, setSettings, onClose } = p;
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setSettings((x) => ({ ...x, [k]: v }));
  const isPhone = s.callKind === "phone_sim" || s.callKind === "phone_whatsapp";
  const phonesIn = p.phone?.endpoints.filter((e) => e.handsfree && e.flow === "capture") ?? [];
  const phonesOut = p.phone?.endpoints.filter((e) => e.handsfree && e.flow === "render") ?? [];
  const whatsapp = p.targets.filter((t) => t.call_type === 4);
  const bridge = s.callKind === "phone_whatsapp" || s.bridge;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <>
      <motion.div className="scrim" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
      <motion.aside className="drawer" role="dialog" aria-modal="true" aria-labelledby="cs-title"
        initial={{ x: 24, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 24, opacity: 0 }} transition={{ type: "spring", stiffness: 380, damping: 34 }}>
        <div className="drawer-head">
          <h2 id="cs-title">Capture settings</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="drawer-body">
          <p className="small muted">Vani picks the source by itself for calls it detects. These settings are for calls you start by hand.</p>

          <div>
            <div className="group-label">Call type</div>
            <div className="kinds" role="radiogroup" aria-label="Call type">
              {CALL_KINDS.map((k) => (
                <button key={k.kind} role="radio" aria-checked={s.callKind === k.kind} className="kind" onClick={() => set("callKind", k.kind)}>
                  {KIND_ICON[k.kind]}
                  <strong>{k.title}</strong>
                  <span>{k.detail}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="group-label">
              {isPhone ? "Phone" : s.callKind === "whatsapp_desktop" ? "WhatsApp Desktop" : "Customer audio from"}
              {s.callKind !== "other_app" && (
                <button className="btn ghost sm" onClick={p.onScan} disabled={p.scanning}>
                  <ArrowClockwise size={14} /> {p.scanning ? "Scanning" : "Rescan"}
                </button>
              )}
            </div>

            {isPhone && (phonesIn.length === 0 ? (
              <div className="empty-box">
                <Bluetooth size={20} />
                <div>
                  <strong>No phone audio link found</strong>
                  <ol>
                    <li>Pair the phone in Windows Settings, Bluetooth and devices.</li>
                    <li>On the phone, allow calls and phone audio for this laptop.</li>
                    <li>Start or answer the call, then press Rescan.</li>
                  </ol>
                </div>
              </div>
            ) : (
              <div className="choices">
                {phonesIn.map((e) => (
                  <label key={e.id} className={`choice ${s.phoneCaptureId === e.id ? "on" : ""}`}>
                    <input type="radio" name="phone" checked={s.phoneCaptureId === e.id} onChange={() => set("phoneCaptureId", e.id)} />
                    <span className="cm truncate">{phoneName(e.name)}</span>
                    <span className="cx">{e.active ? codec(e.mix_rate) : "Connected"}</span>
                  </label>
                ))}
              </div>
            ))}

            {s.callKind === "whatsapp_desktop" && (whatsapp.length === 0 ? (
              <div className="empty-box">
                <WhatsappLogo size={20} />
                <div><strong>WhatsApp Desktop is not running</strong><p className="small muted">Open it and start the call, then press Rescan.</p></div>
              </div>
            ) : (
              <div className="choices">
                {whatsapp.map((t) => (
                  <label key={t.pid} className={`choice ${s.targetPid === t.pid ? "on" : ""}`}>
                    <input type="radio" name="wa" checked={s.targetPid === t.pid} onChange={() => set("targetPid", t.pid)} />
                    <span className="cm">{t.label}</span>
                    <span className="cx">{t.playing ? "Playing audio" : "Quiet"}</span>
                  </label>
                ))}
              </div>
            ))}

            {s.callKind === "other_app" && (
              <select aria-label="Customer audio from" value={s.targetPid ?? ""} onChange={(e) => set("targetPid", e.target.value ? Number(e.target.value) : null)}>
                <option value="">Whole system audio (fallback)</option>
                {p.targets.map((t) => <option key={t.pid} value={t.pid}>{t.label} ({t.exe}){t.playing ? ", playing" : ""}</option>)}
              </select>
            )}
          </div>

          {isPhone && (
            <div>
              <div className="group-label">Who carries the call audio</div>
              <div className="choices">
                <label className={`choice ${!bridge ? "on" : ""} ${s.callKind === "phone_whatsapp" ? "disabled" : ""}`}>
                  <input type="radio" name="route" checked={!bridge} disabled={s.callKind === "phone_whatsapp"} onChange={() => set("bridge", false)} />
                  <span className="cm">Phone Link</span>
                  <span className="cx">{p.phone?.phone_link_running ? "Running" : "Not running"}</span>
                </label>
                <label className={`choice ${bridge ? "on" : ""}`}>
                  <input type="radio" name="route" checked={bridge} onChange={() => set("bridge", true)} />
                  <span className="cm">This laptop</span>
                  <span className="cx">Mic to phone, phone to your headset</span>
                </label>
              </div>
              {s.callKind === "phone_whatsapp" && <p className="note" style={{ marginTop: 8 }}>WhatsApp calls on the phone need this laptop: Phone Link does not carry them.</p>}
              {bridge && p.phone?.phone_link_running && <p className="note warn" style={{ marginTop: 8 }}><WarningCircle size={15} /> Close Phone Link first, or it may hold the audio link.</p>}
              {bridge && phonesOut.length > 1 && (
                <label className="field" style={{ marginTop: 10 }}>
                  <span>Send your voice to</span>
                  <select value={s.phoneRenderId ?? ""} onChange={(e) => set("phoneRenderId", e.target.value)}>
                    {phonesOut.map((e) => <option key={e.id} value={e.id}>{phoneName(e.name)}</option>)}
                  </select>
                </label>
              )}
            </div>
          )}

          <div>
            <div className="group-label">You listen on</div>
            <div className="seg" role="radiogroup" aria-label="You listen on">
              <button role="radio" aria-checked={s.output === "headset"} onClick={() => set("output", "headset")}><Headphones size={15} /> Headset</button>
              <button role="radio" aria-checked={s.output === "speakers"} onClick={() => set("output", "speakers")}><SpeakerHigh size={15} /> Speakers</button>
            </div>
            {s.output === "speakers" && <p className="note" style={{ marginTop: 8 }}>Speakers leak the customer into your mic. A headset keeps the two voices apart.</p>}
          </div>

          <label className="field">
            <span>Call language</span>
            <select value={s.language} onChange={(e) => set("language", e.target.value)}>
              <option value="multi">English and Hindi (Hinglish)</option>
              <option value="en">English</option>
              <option value="hi">Hindi</option>
            </select>
          </label>

          <dl className="facts">
            <dt><Microphone size={15} /> Your mic</dt>
            <dd className="truncate">{p.defaults?.mic ?? p.defaults?.mic_error ?? "Detecting"}</dd>
          </dl>

          <details>
            <summary>Advanced</summary>
            <label className="field">
              <span>Recordings folder on this laptop</span>
              <input value={s.outDir} onChange={(e) => set("outDir", e.target.value)} />
            </label>
          </details>
        </div>
        <div className="drawer-foot">
          <button className="btn primary" onClick={onClose}>Done</button>
        </div>
      </motion.aside>
    </>
  );
}
