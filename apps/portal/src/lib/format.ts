export const TZ = "Asia/Kolkata";

/** Start of today in India time, as an ISO string. */
export function startOfTodayIso(now = new Date()) {
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  return new Date(`${ymd}T00:00:00+05:30`).toISOString();
}

export function fmtTime(iso: string | null | undefined) {
  if (!iso) return "-";
  return new Intl.DateTimeFormat("en-IN", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

export function fmtDay(iso: string | null | undefined) {
  if (!iso) return "-";
  return new Intl.DateTimeFormat("en-IN", { timeZone: TZ, day: "numeric", month: "short" }).format(new Date(iso));
}

export function fmtWhen(iso: string | null | undefined) {
  if (!iso) return "-";
  const t = new Date(iso).getTime();
  const today = new Date(startOfTodayIso()).getTime();
  const day = 86_400_000;
  if (t >= today && t < today + day) return fmtTime(iso);
  if (t >= today + day && t < today + 2 * day) return `Tomorrow, ${fmtTime(iso)}`;
  if (t >= today - day && t < today) return `Yesterday, ${fmtTime(iso)}`;
  return `${fmtDay(iso)}, ${fmtTime(iso)}`;
}

export const LEAD_STATUS: Record<string, { label: string; color: "gray" | "jade" | "amber" | "blue" | "red" | "grass" | "orange" }> = {
  new: { label: "New", color: "gray" },
  attempted: { label: "Attempted", color: "orange" },
  interested: { label: "Interested", color: "jade" },
  follow_up: { label: "Follow-up", color: "amber" },
  meeting: { label: "Meeting", color: "blue" },
  won: { label: "Won", color: "grass" },
  lost: { label: "Not interested", color: "gray" },
  invalid: { label: "Wrong number", color: "red" },
  dnc: { label: "Do not call", color: "red" },
};

export const OUTCOME: Record<string, string> = {
  no_answer: "No answer", busy: "Busy", switched_off: "Switched off", wrong_number: "Wrong number",
  interested: "Interested", callback: "Call back later", meeting_booked: "Meeting booked", won: "Deal won",
  not_interested: "Not interested", do_not_call: "Do not call",
};

export function fmtBytes(n: number | null | undefined) {
  if (!n) return "-";
  return n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

/** Badge colour per call outcome: green for progress, amber for "try again", red for a closed door. */
export const OUTCOME_COLOR: Record<string, "jade" | "amber" | "red" | "gray" | "blue"> = {
  interested: "jade", meeting_booked: "blue", won: "jade", callback: "amber",
  no_answer: "gray", busy: "gray", switched_off: "gray", wrong_number: "red", not_interested: "red", do_not_call: "red",
};
