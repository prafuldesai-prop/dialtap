// Display helpers. API times are unix SECONDS (floats); everything shows in local time.
const LOCALE = "en-IN";

export const dash = "—";

export function fmtDateTime(s: number | null | undefined): string {
  if (s == null) return dash;
  const d = new Date(s * 1000);
  const sameDay = d.toDateString() === new Date().toDateString();
  const time = d.toLocaleTimeString(LOCALE, { hour: "numeric", minute: "2-digit" });
  if (sameDay) return `Today ${time}`;
  return `${d.toLocaleDateString(LOCALE, { day: "numeric", month: "short" })} ${time}`;
}

export function fmtClock(s: number | null | undefined): string {
  if (s == null) return dash;
  return new Date(s * 1000).toLocaleTimeString(LOCALE, { hour: "numeric", minute: "2-digit" });
}

export function fmtDay(s: number | null | undefined): string {
  if (s == null) return dash;
  return new Date(s * 1000).toLocaleDateString(LOCALE, { weekday: "short", day: "numeric", month: "short" });
}

/** Seconds → m:ss (or h:mm:ss). */
export function fmtDur(sec: number | null | undefined): string {
  if (sec == null) return dash;
  const t = Math.round(sec);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const ss = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Minutes → "3 h 20 m" / "45 m". */
export function fmtMinutes(min: number | null | undefined): string {
  if (min == null) return dash;
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h ? `${h} h ${m} m` : `${m} m`;
}

function span(sec: number): string {
  const a = Math.abs(sec);
  if (a < 3600) return `${Math.max(1, Math.round(a / 60))} min`;
  if (a < 86400 * 2) return `${Math.round(a / 3600)} h`;
  return `${Math.round(a / 86400)} d`;
}

/** "2 h late" for a past due time, "in 3 h" for a future one. */
export function fmtDue(s: number, now = Date.now() / 1000): string {
  return s < now ? `${span(now - s)} late` : `in ${span(s - now)}`;
}

export function fmtAgo(s: number | null | undefined, now = Date.now() / 1000): string {
  if (s == null) return dash;
  if (now - s < 60) return "just now";
  return `${span(now - s)} ago`;
}

export const pct = (v: number | null | undefined) => (v == null ? dash : `${Math.round(v * 100)}%`);

export const fmtSentiment = (v: number | null | undefined) =>
  v == null ? dash : `${v > 0 ? "+" : ""}${v.toFixed(2)}`;

export const sentimentClass = (v: number | null | undefined) =>
  v == null ? "" : v >= 0.15 ? "pos" : v <= -0.15 ? "neg" : "";

/** YYYY-MM-DD for the local date. */
export function isoDay(d = new Date()): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${String(d.getDate()).padStart(2, "0")}`;
}

/** unix seconds → value for <input type="datetime-local">. */
export function toLocalInput(s: number): string {
  const d = new Date(s * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${isoDay(d)}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export const fromLocalInput = (v: string): number => new Date(v).getTime() / 1000;

/** Tomorrow 11:00 local, the team's default follow-up slot. */
export function defaultFollowupInput(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(11, 0, 0, 0);
  return toLocalInput(d.getTime() / 1000);
}
