/** Client for the DialTip server (the PC on the office network that runs the API). */

const LS_SERVER = "dialtip.server";
const LS_SESSION = "dialtip.session";

export interface User { id: number; name: string; username: string; role: "admin" | "rep"; active: number }
export interface Session { token: string; user: User }

export type Interest = "hot" | "warm" | "cold";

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
  owner_name?: string | null;
  status: string;
  temperature: Interest | null;
  flagged: number;
  attempts: number;
  last_contact_at: number | null;
  last_outcome: string | null;
  last_summary: string | null;
  next_followup_at?: number | null;
  call_count?: number;
  created_at: number;
}

export interface Call {
  id: number;
  lead_id: number;
  rep_id: number;
  rep_name?: string;
  run_id: string | null;
  mode: "dialtip" | "manual";
  direction: "incoming" | "outgoing";
  outcome: string;
  connected: number;
  interest: Interest | null;
  summary: string | null;
  next_step: string | null;
  flagged: number;
  no_dialtip_reason: string | null;
  duration_s: number | null;
  call_at: number;
  customer_sentiment: number | null;
  coach_note: string | null;
  ai: Draft | null;
}

export interface Followup {
  id: number;
  lead_id: number;
  rep_id: number;
  due_at: number;
  note: string | null;
  source: "rep" | "flag" | "ai" | "retry" | "admin";
  status: "open" | "done" | "cancelled";
  reschedules: number;
  lead_name?: string;
  lead_company?: string | null;
  lead_phone?: string | null;
  lead_status?: string;
  lead_temperature?: Interest | null;
  lead_flagged?: number;
  lead_last_summary?: string | null;
}

export interface LeadDetail extends Lead { calls: Call[]; followups: Followup[] }

export interface RepStats {
  calls: number; connected: number; not_connected: number; dialtip_calls: number; manual_calls: number;
  recorded_share: number | null; talk_s: number; interested: number; meetings: number; won: number; hot: number;
  followups_done: number; followups_overdue: number; followups_due_today: number; online_minutes: number;
  avg_customer_sentiment: number | null;
}

export interface Day {
  overdue: Followup[];
  due_today: Followup[];
  new_leads: Lead[];
  no_next_step: Lead[];
  upcoming: Followup[];
  stats: RepStats;
  new_count: number;
}

export interface Meta {
  outcomes: Record<string, { label: string; connected: boolean }>;
  lead_statuses: Record<string, string>;
  no_dialtip_reasons: Record<string, string>;
}

export interface Draft {
  summary: string;
  outcome: string | null;
  interest: Interest | null;
  next_step: string;
  followup_ts: number | null;
  followup_reason: string | null;
  buying_signals: string[];
  objections: string[];
  chance: boolean;
  source: "claude" | "mock" | "none";
  note?: string;
  duration_s?: number | null;
  lead?: Lead | null;
}

export const getServer = () => localStorage.getItem(LS_SERVER) ?? "";
export const setServer = (s: string) => localStorage.setItem(LS_SERVER, s);

/** "192.168.1.20" / "192.168.1.20:8000" / "http://…" → "http://192.168.1.20:8000" */
export function normalizeServer(input: string): string {
  let s = input.trim().replace(/\/+$/, "");
  if (!s) return "";
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  const u = new URL(s);
  if (!u.port && u.protocol === "http:") u.port = "8000";
  return u.origin;
}

export const ingestUrl = (server: string) => `${server.replace(/^http/i, "ws")}/ws/ingest`;

export function loadSession(): Session | null {
  try {
    return JSON.parse(localStorage.getItem(LS_SESSION) ?? "null");
  } catch {
    return null;
  }
}
export const saveSession = (s: Session | null) =>
  s ? localStorage.setItem(LS_SESSION, JSON.stringify(s)) : localStorage.removeItem(LS_SESSION);

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

let onUnauthorized: (() => void) | null = null;
export const setUnauthorizedHandler = (f: () => void) => { onUnauthorized = f; };
let onUnreachable: (() => void) | null = null;
/** Called when the server does not answer at all (its address may have changed). */
export const setUnreachableHandler = (f: () => void) => { onUnreachable = f; };

export async function api<T>(path: string, opts: { method?: string; body?: unknown; server?: string; token?: string | null } = {}): Promise<T> {
  const server = opts.server ?? getServer();
  const token = opts.token === undefined ? loadSession()?.token : opts.token;
  let r: Response;
  try {
    r = await fetch(`${server}${path}`, {
      method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
      headers: {
        ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    if (opts.server === undefined) onUnreachable?.();
    throw new ApiError(0, `Cannot reach the DialTip server at ${server || "(not set)"}`);
  }
  if (r.status === 401 && token) onUnauthorized?.();
  if (!r.ok) {
    let msg = r.statusText;
    try {
      const j = await r.json();
      msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail);
    } catch { /* not JSON */ }
    throw new ApiError(r.status, msg);
  }
  return r.json();
}

// ---- formatting ----------------------------------------------------------------------------
export const fmtWhen = (ts: number | null | undefined) => {
  if (!ts) return "";
  const d = new Date(ts * 1000);
  const today = new Date();
  const tomorrow = new Date(); tomorrow.setDate(today.getDate() + 1);
  const time = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return `Today ${time}`;
  if (d.toDateString() === tomorrow.toDateString()) return `Tomorrow ${time}`;
  return `${d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })} ${time}`;
};

export const fmtLate = (ts: number) => {
  const m = Math.round((Date.now() / 1000 - ts) / 60);
  if (m < 60) return `${m} min late`;
  if (m < 60 * 24) return `${Math.round(m / 60)} h late`;
  return `${Math.round(m / 1440)} d late`;
};

export const fmtDur = (s: number | null | undefined) =>
  s == null ? "" : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

/** Local datetime-input value ↔ unix seconds */
export const toInput = (ts: number | null) => {
  if (!ts) return "";
  const d = new Date(ts * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
export const fromInput = (v: string) => (v ? new Date(v).getTime() / 1000 : null);

/** Next working day (Mon-Sat) at `hour`, `days` ahead. */
export const slot = (days: number, hour = 11) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  if (d.getDay() === 0) d.setDate(d.getDate() + 1);
  d.setHours(hour, 0, 0, 0);
  return d.getTime() / 1000;
};
