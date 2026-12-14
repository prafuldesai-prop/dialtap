export type Stream = "A" | "B";
export const WHO: Record<Stream, string> = { A: "Rep", B: "Customer" };

export interface AudioTarget {
  pid: number;
  exe: string;
  label: string;
  call_type: number | null;
  has_session: boolean;
  playing: boolean;
}

export interface EndpointInfo {
  id: string;
  name: string;
  flow: "capture" | "render";
  mix_rate: number | null;
  handsfree: boolean;
  active: boolean;
}

export interface PhoneStatus {
  endpoints: EndpointInfo[];
  phone_link_running: boolean;
}

export interface Defaults {
  mic: string | null;
  mic_error: string | null;
  out_dir: string;
}

export interface CaptureInfo {
  mic: string;
  customer_source: string;
  capture_mode: string;
  fallback_reason: string | null;
  wav_rep: string;
  wav_customer: string;
  codec: string | null;
  bridge: string | null;
  phone_link_running: boolean;
}

export type CaptureEvent =
  | { kind: "levels"; rep_db: number; customer_db: number }
  | { kind: "audio"; stream: Stream; ts_ms: number; pcm: string }
  | { kind: "stt"; stream: Stream; piece: SttPiece }
  | { kind: "log"; level: string; message: string }
  | { kind: "stopped"; reason: string };

export type SttPiece =
  | { kind: "result"; text: string; is_final: boolean; speech_final: boolean; t0_ms: number | null; t1_ms: number | null; w0_ms: number | null; w1_ms: number | null }
  | { kind: "utterance_end" }
  | { kind: "status"; connected: boolean; reconnects: number; message: string | null }
  | { kind: "error"; message: string };

export interface Read {
  emotion: string;
  intensity: number;
  sentiment: number;
  intent: string;
  cue: string;
}

export interface Voice {
  level_dbfs: number | null;
  wpm: number | null;
  overlap: boolean;
}

export interface Line {
  id: number;
  stream: Stream;
  text: string;
  t_start_ms: number | null;
  t_end_ms: number | null;
  latency_ms: number | null;
  read?: Read;
  voice?: Voice;
}

export interface Insight {
  customer_state: string;
  customer_mood: string;
  deal_temperature: "cold" | "cool" | "warm" | "hot";
  buying_signals: string[];
  objections: string[];
  risks: string[];
  next_best_line: string;
  coaching: string;
  talk?: { rep_s: number; customer_s: number; rep_ratio: number | null };
  /** An answer from the project documents, with its [n] reference. */
  answer?: string | null;
  sources?: { n: number; document: string }[];
}

export interface LiveStats {
  latency_median_ms: number | null;
  latency_worst_ms: number | null;
  talk: { rep_s: number; customer_s: number; rep_ratio: number | null };
  jarvis: "claude" | "off";
  streams: Record<Stream, { stt_error: string | null; gaps: number }>;
}

/** Call setups we support first: phone calls over Bluetooth, then WhatsApp Desktop. */
export type CallKind = "phone_sim" | "phone_whatsapp" | "whatsapp_desktop" | "other_app";

export const CALL_KINDS: { kind: CallKind; title: string; detail: string; callType: number }[] = [
  { kind: "phone_sim", title: "SIM call on phone", detail: "Over Bluetooth. Phone Link or this laptop carries the audio.", callType: 5 },
  { kind: "phone_whatsapp", title: "WhatsApp on phone", detail: "The laptop acts as the phone's Bluetooth headset.", callType: 7 },
  { kind: "whatsapp_desktop", title: "WhatsApp Desktop", detail: "Captures only the WhatsApp app's audio.", callType: 4 },
  { kind: "other_app", title: "Another app", detail: "Zoom, Teams, Meet, or any app playing audio.", callType: 1 },
];

const POSITIVE = new Set(["interested", "excited", "happy", "confident", "curious"]);
const NEGATIVE = new Set(["confused", "hesitant", "skeptical", "frustrated", "annoyed", "anxious", "disappointed", "rushed"]);
export const valence = (emotion: string | undefined): "pos" | "neg" | "neu" =>
  !emotion ? "neu" : POSITIVE.has(emotion) ? "pos" : NEGATIVE.has(emotion) ? "neg" : "neu";

export const label = (s: string) => s.replace(/_/g, " ");

/** What the call detector in the desktop core sees (event `call_watch`). */
export interface CallSignal {
  active: boolean;
  source: "phone" | "whatsapp" | "zoom" | "teams" | "browser" | "phone_link" | "app" | null;
  label: string | null;
  pid: number | null;
  phone_capture_id: string | null;
  since_ms: number | null;
}
