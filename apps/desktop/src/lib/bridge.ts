import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { listen as tauriListen } from "@tauri-apps/api/event";
import type { CaptureEvent } from "./types";

/** True inside the Tauri window; false when the UI is opened in a plain browser (preview). */
export const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Browser preview: canned answers so the setup screen renders without the Rust core. */
const PREVIEW: Record<string, unknown> = {
  defaults: { mic: "Microphone Array (preview)", mic_error: null, out_dir: "C:\\Users\\you\\Documents\\DialTap\\recordings" },
  audio_targets: [
    { pid: 4120, exe: "WhatsApp.Root.exe", label: "WhatsApp Desktop", call_type: 4, has_session: true, playing: false },
    { pid: 7288, exe: "msedge.exe", label: "Edge (Meet)", call_type: 3, has_session: false, playing: false },
  ],
  phone_status: {
    phone_link_running: true,
    endpoints: [
      { id: "preview-in", name: "Headset (Galaxy S23 Hands-Free AG Audio)", flow: "capture", mix_rate: 16000, handsfree: true },
      { id: "preview-out", name: "Headset (Galaxy S23 Hands-Free AG Audio)", flow: "render", mix_rate: 16000, handsfree: true },
    ],
  },
};

/**
 * Dev preview only (stripped from builds): play a call without the Rust core.
 * In the console: __dialtapSim.emit({ kind: "stt", stream: "B", piece: {...} }).
 */
const simListeners = new Set<(ev: CaptureEvent) => void>();
const SIM = import.meta.env.DEV && !inTauri;
if (SIM) (window as unknown as { __dialtapSim: unknown }).__dialtapSim = { emit: (ev: CaptureEvent) => simListeners.forEach((f) => f(ev)) };

export async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (inTauri) return tauriInvoke<T>(cmd, args);
  if (cmd in PREVIEW) return PREVIEW[cmd] as T;
  if (SIM && cmd === "start_capture") {
    return { mic: "Microphone (preview)", customer_source: "Simulated call", capture_mode: "process_loopback", fallback_reason: null,
      wav_rep: "", wav_customer: "", codec: null, bridge: null, phone_link_running: false } as T;
  }
  if (SIM && cmd === "stop_capture") {
    setTimeout(() => simListeners.forEach((f) => f({ kind: "stopped", reason: "stopped by you" })), 50);
    return null as T;
  }
  if (SIM && cmd === "set_stt_token") return null as T;
  throw new Error("Capture needs the desktop app. This browser preview only shows the interface.");
}

export function onCapture(cb: (ev: CaptureEvent) => void): () => void {
  if (SIM) { simListeners.add(cb); return () => { simListeners.delete(cb); }; }
  if (!inTauri) return () => {};
  const un = tauriListen<CaptureEvent>("capture", ({ payload }) => cb(payload));
  return () => { un.then((f) => f()); };
}

/** Any other event from the desktop core (e.g. `call_watch`). */
export function onEvent<T>(name: string, cb: (payload: T) => void): () => void {
  if (!inTauri) return () => {};
  const un = tauriListen<T>(name, ({ payload }) => cb(payload));
  return () => { un.then((f) => f()); };
}
