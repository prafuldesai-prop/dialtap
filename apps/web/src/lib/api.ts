import { getToken, signOutToLogin } from "./session";

/**
 * API base URL. Resolved at runtime in the browser so the dashboard works when opened from
 * another PC on the LAN (http://<server-ip>:3000 -> http://<server-ip>:8000).
 * NEXT_PUBLIC_API_URL overrides it.
 */
export function apiBase(): string {
  const env = process.env.NEXT_PUBLIC_API_URL;
  if (env) return env.replace(/\/$/, "");
  if (typeof window === "undefined") return "http://localhost:8000";
  return `${window.location.protocol}//${window.location.hostname}:8000`;
}
export const wsBase = () => apiBase().replace(/^http/, "ws");

export type StreamTag = "A" | "B";
export const SPEAKER: Record<StreamTag, string> = { A: "Rep", B: "Customer" };

export const CALL_TYPES: Record<number, string> = {
  1: "Zoom desktop",
  2: "Teams desktop",
  3: "Google Meet (Chrome/Edge)",
  4: "WhatsApp Desktop",
  5: "Android SIM via Phone Link",
  6: "iPhone SIM via Phone Link",
  7: "WhatsApp on Android (Route 1)",
  8: "WhatsApp on iPhone (Route 1)",
  9: "SIM via Route 1",
  10: "Browser-only (getDisplayMedia)",
  // rows 7-9: Route 1 = laptop acts as the phone's Bluetooth headset
};

export interface Verdict {
  result: "pass" | "fail" | "pending";
  reasons: string[];
}

export interface Run {
  id: string;
  created_at: number;
  ended_at: number | null;
  status: "live" | "completed" | "disconnected";
  call_type: number | null;
  route: string | null;
  target_app: string | null;
  target_pid: number | null;
  capture_mode: string | null;
  mic_device: string | null;
  laptop: string | null;
  stt_provider: string | null;
  language: string | null;
  wav_rep: string | null;
  wav_customer: string | null;
  phone_model: string | null;
  phone_os: string | null;
  bt_chip: string | null;
  phone_link_on: number | null;
  phone_device: string | null;
  codec: string | null;
  jarvis_provider: string | null;
  audio_output: string | null;
  script: string | null;
  rep_captured: number | null;
  customer_captured: number | null;
  clean_separation: number | null;
  transcript_errors: number | null;
  crashes: number | null;
  notes: string | null;
  duration_s: number | null;
  latency_median_ms: number | null;
  latency_p95_ms: number | null;
  latency_worst_ms: number | null;
  drops: number | null;
  reconnects: number | null;
  cpu_avg: number | null;
  cpu_max: number | null;
  battery_start: number | null;
  battery_end: number | null;
  rep_active_s: number | null;
  customer_active_s: number | null;
  verdict: Verdict;
}

export interface Read {
  emotion: string;
  intensity: number;
  sentiment: number;
  intent: string;
  cue: string;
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
  created_ms?: number;
}

const POSITIVE = new Set(["interested", "excited", "happy", "confident", "curious"]);
const NEGATIVE = new Set(["confused", "hesitant", "skeptical", "frustrated", "annoyed", "anxious", "disappointed", "rushed"]);
export const valence = (e?: string) => (!e ? "neu" : POSITIVE.has(e) ? "pos" : NEGATIVE.has(e) ? "neg" : "neu");

export interface TranscriptRow {
  id?: number;
  read?: Read | null;
  stream: StreamTag;
  text: string;
  t_start_ms: number | null;
  t_end_ms: number | null;
  received_ms: number;
  latency_ms: number | null;
}

export class ApiError extends Error {
  constructor(public status: number, public detail: unknown) {
    super(typeof detail === "string" ? detail : detail ? JSON.stringify(detail) : `HTTP ${status}`);
  }
}

interface ReqOpts {
  method?: string;
  body?: unknown;
  /** Do not bounce to /login on 401 (the sign-in form itself). */
  noAuthRedirect?: boolean;
}

export async function request<T>(path: string, opts: ReqOpts = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  let body: BodyInit | undefined;
  if (opts.body instanceof FormData) body = opts.body;
  else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  const r = await fetch(`${apiBase()}${path}`, { method: opts.method ?? "GET", headers, body, cache: "no-store" });
  if (r.status === 401 && !opts.noAuthRedirect) {
    signOutToLogin();
    throw new ApiError(401, "signed out");
  }
  if (!r.ok) {
    let detail: unknown = await r.text();
    try {
      detail = (JSON.parse(detail as string) as { detail?: unknown }).detail ?? detail;
    } catch {
      /* plain text */
    }
    throw new ApiError(r.status, detail);
  }
  return r.json() as Promise<T>;
}

export const getJSON = <T>(path: string) => request<T>(path);
export const postJSON = <T>(path: string, body: unknown) => request<T>(path, { method: "POST", body });
export const patchJSON = <T>(path: string, body: unknown) => request<T>(path, { method: "PATCH", body });
export const postForm = <T>(path: string, form: FormData) => request<T>(path, { method: "POST", body: form });

export const patchRun = (id: string, body: Partial<Run>) => patchJSON<Run>(`/runs/${id}`, body);

export const audioUrl = (runId: string) =>
  `${apiBase()}/runs/${runId}/audio?token=${encodeURIComponent(getToken() ?? "")}`;

export const dashboardWsUrl = () =>
  `${wsBase()}/ws/dashboard?token=${encodeURIComponent(getToken() ?? "")}`;

// ---- sales layer types ----------------------------------------------------------------------
export type Role = "admin" | "rep";
export type Temperature = "hot" | "warm" | "cold";

export interface User {
  id: number;
  name: string;
  username: string;
  role: Role;
  active: number;
  created_at?: number;
}

export interface Meta {
  outcomes: Record<string, { label: string; connected: boolean }>;
  lead_statuses: Record<string, string>;
  no_dialtip_reasons: Record<string, string>;
  users: User[];
  sources: string[];
}

export interface Lead {
  id: number;
  name: string;
  phone: string | null;
  company: string | null;
  email: string | null;
  city: string | null;
  source: string | null;
  notes: string | null;
  extra: Record<string, string>;
  owner_id: number | null;
  owner_name: string | null;
  status: string;
  temperature: Temperature | null;
  flagged: number;
  attempts: number;
  last_contact_at: number | null;
  last_outcome: string | null;
  last_summary: string | null;
  created_at: number;
  updated_at: number;
  next_followup_at: number | null;
  call_count: number;
}

export interface LeadList { total: number; leads: Lead[] }

export interface CallAI {
  summary?: string;
  outcome?: string | null;
  interest?: Temperature | null;
  next_step?: string;
  followup_at?: string | null;
  followup_reason?: string | null;
  buying_signals?: string[];
  objections?: string[];
  chance?: boolean;
  source?: string;
  note?: string;
}

export interface Call {
  id: number;
  lead_id: number;
  rep_id: number;
  run_id: string | null;
  mode: "dialtip" | "manual";
  direction: "outgoing" | "incoming";
  outcome: string;
  connected: number;
  interest: Temperature | null;
  summary: string | null;
  next_step: string | null;
  flagged: number;
  no_dialtip_reason: string | null;
  duration_s: number | null;
  call_at: number;
  created_at: number;
  ai: CallAI | null;
  customer_sentiment: number | null;
  coach_note: string | null;
  coach_note_at: number | null;
  rep_name?: string;
  lead_name?: string;
  lead_company?: string | null;
  lead_phone?: string | null;
}

export interface CallDetail extends Call {
  run?: Run | null;
  transcript?: TranscriptRow[];
  insight?: Insight | null;
}

export interface Followup {
  id: number;
  lead_id: number;
  rep_id: number;
  due_at: number;
  note: string | null;
  source: "rep" | "flag" | "ai" | "retry" | "admin";
  status: "open" | "done" | "cancelled";
  created_at: number;
  created_by_call: number | null;
  done_at: number | null;
  done_call_id: number | null;
  reschedules: number;
  reschedule_reason: string | null;
  rep_name?: string;
  lead_name?: string;
  lead_company?: string | null;
  lead_phone?: string | null;
  lead_status?: string;
  lead_temperature?: Temperature | null;
  lead_flagged?: number;
  lead_last_summary?: string | null;
}

export interface LeadDetail extends Lead {
  calls: Call[];
  followups: Followup[];
}

export interface RepStats {
  calls: number;
  connected: number;
  not_connected: number;
  dialtip_calls: number;
  manual_calls: number;
  recorded_share: number | null;
  talk_s: number;
  avg_call_s: number | null;
  rep_talk_ratio: number | null;
  avg_customer_sentiment: number | null;
  outcomes: Record<string, number>;
  interested: number;
  meetings: number;
  won: number;
  hot: number;
  followups_done: number;
  followups_overdue: number;
  followups_due_today: number;
  online_minutes: number;
  capturing_minutes: number;
  first_seen: number | null;
  last_seen: number | null;
  online_now: boolean;
  leads_owned: number;
  leads_new: number;
}

export interface TeamRep extends User { stats: RepStats }

export interface Team {
  range: { start: number; end: number; days: number };
  reps: TeamRep[];
  hot_calls: Call[];
  overdue: Followup[];
  funnel: Record<string, number>;
  by_source: { source: string; leads: number; positive: number; won: number }[];
  unassigned: number;
}

export interface ImportPreview {
  headers: string[];
  rows: string[][];
  total: number;
  mapping: Record<string, string | null>;
}

export interface ImportResult { added: number; duplicates: number; skipped: number }

export const fmtMs = (v: number | null | undefined) => (v == null ? "—" : `${Math.round(v)} ms`);
export const fmtTime = (ms: number | null | undefined) =>
  ms == null ? "" : new Date(ms).toLocaleTimeString([], { hour12: false });
export const fmtDate = (s: number) =>
  new Date(s * 1000).toLocaleString([], { dateStyle: "short", timeStyle: "short", hour12: false });
