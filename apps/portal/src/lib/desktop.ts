import "server-only";
import { createClient as createPlainClient, isAuthRetryableFetchError, type SupabaseClient } from "@supabase/supabase-js";
import type { Role } from "./auth";

/** API for the DialTap desktop app. The app signs in to Supabase itself and sends its access token. */

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export interface DesktopUser {
  id: string;
  email: string;
  full_name: string;
  role: Role;
  active: boolean;
  token: string;
  /** Supabase as this user: row-level security applies. */
  db: SupabaseClient;
}

export async function desktopUser(req: Request): Promise<DesktopUser> {
  const token = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) throw new HttpError(401, "Sign in again.");
  const db = createPlainClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: auth, error } = await db.auth.getUser(token);
  // 503, not 401: the app must not sign the rep out because Supabase was briefly unreachable.
  if (error && isAuthRetryableFetchError(error)) throw new HttpError(503, "Could not reach the sign-in service. Try again in a moment.");
  if (!auth.user) throw new HttpError(401, "Your session has ended. Sign in again.");
  const { data: p } = await db.from("profiles").select("id, email, full_name, role, active").eq("id", auth.user.id).single();
  if (!p || !p.active) throw new HttpError(403, "This account is switched off. Ask your admin.");
  return { ...(p as Omit<DesktopUser, "token" | "db">), token, db };
}

// ---- shapes the desktop app expects (unix seconds, 0/1 flags) ---------------------------------
const secs = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() / 1000 : null);
const name = (p: { full_name?: string | null; email?: string | null } | null | undefined) =>
  p ? p.full_name || (p.email ?? "").split("@")[0] : null;

export const userOut = (p: { id: string; full_name: string; email: string; role: Role; active: boolean }) => ({
  id: p.id, name: name(p), username: p.email, role: p.role, active: p.active ? 1 : 0,
});

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export function leadOut(l: Row, extra: { next_followup_at?: string | null; call_count?: number } = {}) {
  return {
    id: l.id, name: l.name, phone: l.phone, company: l.company, email: l.email, city: l.city, country: l.country ?? null, timezone: l.timezone ?? null, source: l.source,
    notes: l.notes, extra: l.extra ?? {}, owner_id: l.owner_id, owner_name: name(l.owner), project_id: l.project_id ?? null,
    project_name: l.project?.name ?? null,
    status: l.status, temperature: l.temperature, flagged: l.flagged ? 1 : 0, attempts: l.attempts,
    last_contact_at: secs(l.last_contact_at), last_outcome: l.last_outcome, last_summary: l.last_summary,
    next_followup_at: secs(extra.next_followup_at), call_count: extra.call_count ?? 0, created_at: secs(l.created_at),
  };
}

export function callOut(c: Row) {
  return {
    id: c.id, lead_id: c.lead_id, rep_id: c.rep_id, rep_name: name(c.rep), run_id: null,
    mode: c.mode === "dialtap" ? "dialtip" : "manual", direction: c.direction, outcome: c.outcome,
    connected: c.connected ? 1 : 0, interest: c.interest, summary: c.summary, next_step: c.next_step,
    flagged: c.flagged ? 1 : 0, no_dialtip_reason: c.no_app_reason, duration_s: c.duration_s,
    call_at: secs(c.call_at), customer_sentiment: c.customer_sentiment, coach_note: c.coach_note, ai: c.ai ?? null,
    has_recording: !!c.recording_path,
  };
}

export function followupOut(f: Row) {
  const l = f.lead ?? {};
  return {
    id: f.id, lead_id: f.lead_id, rep_id: f.rep_id, due_at: secs(f.due_at), note: f.note, source: f.source,
    status: f.status, reschedules: f.reschedules,
    lead_name: l.name, lead_company: l.company ?? null, lead_phone: l.phone ?? null, lead_status: l.status,
    lead_temperature: l.temperature ?? null, lead_flagged: l.flagged ? 1 : 0, lead_last_summary: l.last_summary ?? null,
    lead_country: l.country ?? null, lead_timezone: l.timezone ?? null,
  };
}

export const LEAD_COLS = "*, owner:profiles!leads_owner_id_fkey(full_name, email), project:projects(name)";
export const FOLLOWUP_COLS = "*, lead:leads(name, company, phone, status, temperature, flagged, last_summary, country, timezone)";
