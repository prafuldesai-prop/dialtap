/** Client for the DialTap portal API (/api/desktop). Sign-in is Supabase; see cloud.ts. */
import { accessToken, OfflineError, PORTAL, refreshedToken } from "./cloud";

export interface User { id: string; name: string; username: string; role: "admin" | "rep"; active: number }
export interface Session { user: User }

export type Interest = "hot" | "warm" | "cold";

export interface Lead {
  id: number;
  name: string;
  phone: string | null;
  company: string | null;
  email: string | null;
  city: string | null;
  country?: string | null;
  /** The lead's own IANA zone, when it differs from its country's. */
  timezone?: string | null;
  source: string | null;
  notes: string | null;
  extra: Record<string, string>;
  owner_id: string | null;
  project_id?: string | null;
  project_name?: string | null;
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
  rep_id: string;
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
  rep_id: string;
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
  lead_country?: string | null;
  lead_timezone?: string | null;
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
  /** Missing from portals older than the calling-hours release. */
  calling_hours?: unknown;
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

export const API_BASE = `${PORTAL}/api/desktop`;

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

let onUnauthorized: (() => void) | null = null;
export const setUnauthorizedHandler = (f: () => void) => { onUnauthorized = f; };

const OFFLINE = "Cannot reach the DialTap portal. Check this laptop's internet connection.";

/** Supabase errors while offline become a plain "cannot reach" error: offline never signs the rep out. */
async function tokenOr(get: () => Promise<string | null>): Promise<string | null> {
  try { return await get(); } catch (e) {
    if (e instanceof OfflineError) throw new ApiError(0, OFFLINE);
    throw e;
  }
}

export async function api<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const send = async (token: string) => {
    try {
      return await fetch(`${API_BASE}${path}`, {
        method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
        headers: {
          ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
          Authorization: `Bearer ${token}`,
        },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
    } catch {
      throw new ApiError(0, OFFLINE);
    }
  };
  const token = await tokenOr(accessToken);
  if (!token) {
    onUnauthorized?.();
    throw new ApiError(401, "Sign in again.");
  }
  let r = await send(token);
  if (r.status === 401) {
    // The token may have expired while the laptop slept: refresh once and retry before signing out.
    const fresh = await tokenOr(refreshedToken);
    if (fresh) r = await send(fresh);
    if (r.status === 401) onUnauthorized?.();
  }
  if (!r.ok) {
    let msg = r.statusText;
    try {
      const j = await r.json();
      msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail);
    } catch { /* not JSON */ }
    throw new ApiError(r.status, msg);
  }
  if (r.status === 204) return null as T;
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
