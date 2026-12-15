import { nextDayAt, nextOpen, type Window } from "./callhours";

// Shared CRM vocabulary and the follow-up rules (same rules as the office system, numbers set by the admin).

export const CLOSED_STATUSES = ["won", "lost", "invalid", "dnc"] as const;
export const NOT_CONNECTED = ["no_answer", "busy", "switched_off"] as const;

export const OUTCOMES: Record<string, { label: string; connected: boolean; status: string | null }> = {
  no_answer: { label: "No answer", connected: false, status: null },
  busy: { label: "Busy", connected: false, status: null },
  switched_off: { label: "Switched off / unreachable", connected: false, status: null },
  wrong_number: { label: "Wrong number", connected: false, status: "invalid" },
  interested: { label: "Interested", connected: true, status: "interested" },
  callback: { label: "Call back later", connected: true, status: "follow_up" },
  meeting_booked: { label: "Meeting / demo booked", connected: true, status: "meeting" },
  won: { label: "Deal won", connected: true, status: "won" },
  not_interested: { label: "Not interested", connected: true, status: "lost" },
  do_not_call: { label: "Do not call", connected: true, status: "dnc" },
};

export const NO_APP_REASONS: Record<string, string> = {
  away_from_desk: "Away from my desk",
  customer_called_mobile: "Customer called my mobile",
  whatsapp_on_phone: "WhatsApp call on my phone",
  app_issue: "DialTap / laptop issue",
  forgot: "Forgot to start DialTap",
  other: "Other",
};

export interface FollowupRules {
  retry_after_hours: number;
  max_retries: number;
  work_start_hour: number;
  work_end_hour: number;
  followup_hour: number;
  /** ISO weekdays: 1 = Monday ... 7 = Sunday */
  working_days: number[];
}

export const DEFAULT_RULES: FollowupRules = {
  retry_after_hours: 3, max_retries: 3, work_start_hour: 10, work_end_hour: 19, followup_hour: 11,
  working_days: [1, 2, 3, 4, 5, 6],
};

/** Last 10 digits, for duplicate checks. */
export function normPhone(phone: string | null | undefined): string | null {
  const d = (phone ?? "").replace(/\D/g, "");
  return d.length >= 6 ? d.slice(-10) : null;
}

// ---- office time (India) -----------------------------------------------------------------
const IST_MS = 5.5 * 3600_000;
const istParts = (t: number) => {
  const d = new Date(t + IST_MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), isoDay: ((d.getUTCDay() + 6) % 7) + 1 };
};
const istAt = (y: number, m: number, d: number, hour: number) => Date.UTC(y, m, d, hour) - IST_MS;

/** The next working day after `now`, at `hour`:00 office time. */
export function nextWorkingSlot(now: number, hour: number, rules: FollowupRules): number {
  const p = istParts(now);
  for (let i = 1; i <= 14; i++) {
    const t = istAt(p.y, p.m, p.d + i, hour);
    if (rules.working_days.includes(istParts(t).isoDay)) return t;
  }
  return istAt(p.y, p.m, p.d + 1, hour);
}

/** Retry time after an unanswered call: later today if still inside working hours, else next working morning. */
export function retrySlot(now: number, rules: FollowupRules): number {
  const t = now + rules.retry_after_hours * 3600_000;
  const p = istParts(now);
  const endToday = istAt(p.y, p.m, p.d, rules.work_end_hour);
  if (t > endToday || !rules.working_days.includes(p.isoDay)) return nextWorkingSlot(now, rules.work_start_hour + 1, rules);
  return t;
}

export interface CallInput {
  outcome: string;
  interest?: "hot" | "warm" | "cold" | null;
  ai_interest?: "hot" | "warm" | "cold" | null;
  flagged?: boolean;
  next_step?: string | null;
  followup_at?: number | null;
  followup_note?: string | null;
}

/**
 * What a logged call does to the lead and its next follow-up. Pure: the caller writes the result.
 * Given the lead's calling window, automatic follow-ups land inside it (their local time) instead of office hours.
 */
export function applyCallRules(
  lead: { status: string; attempts: number },
  call: CallInput,
  rules: FollowupRules,
  now = Date.now(),
  win: Window | null = null,
): {
  status: string;
  attempts: number;
  followup: { due_at: number; source: "rep" | "flag" | "ai" | "retry"; note: string | null } | null;
} {
  const o = OUTCOMES[call.outcome];
  const notConnected = (NOT_CONNECTED as readonly string[]).includes(call.outcome);
  const attempts = o.connected ? 0 : lead.attempts + (notConnected ? 1 : 0);
  const status = o.status ?? (["new", "attempted"].includes(lead.status) ? "attempted" : lead.status);
  if ((CLOSED_STATUSES as readonly string[]).includes(status)) return { status, attempts, followup: null };

  const typedNote = call.followup_note?.trim() || null;
  if (call.followup_at) return { status, attempts, followup: { due_at: call.followup_at, source: "rep", note: typedNote } };
  if (notConnected) {
    if (attempts >= rules.max_retries) return { status, attempts, followup: null };
    return {
      status, attempts,
      followup: { due_at: win ? nextOpen(win, now + rules.retry_after_hours * 3600_000) : retrySlot(now, rules), source: "retry", note: typedNote ?? `Try ${attempts + 1} of ${rules.max_retries}: ${o.label.toLowerCase()} last time` },
    };
  }
  let reason: string | null = null;
  let source: "rep" | "flag" | "ai" = "rep";
  if (call.flagged) { reason = "flagged as a chance"; source = "flag"; }
  else if (call.interest === "hot" || call.interest === "warm") reason = `rep marked it ${call.interest}`;
  else if (call.ai_interest === "hot" || call.ai_interest === "warm") { reason = `Vani read the call as ${call.ai_interest}`; source = "ai"; }
  else if (["interested", "callback", "meeting_booked"].includes(call.outcome)) reason = o.label.toLowerCase();
  if (!reason) return { status, attempts, followup: null };
  return {
    status, attempts,
    followup: { due_at: win ? nextDayAt(win, now, rules.followup_hour * 60) : nextWorkingSlot(now, rules.followup_hour, rules), source, note: typedNote ?? (call.next_step?.trim() || `Follow up: ${reason}`) },
  };
}
