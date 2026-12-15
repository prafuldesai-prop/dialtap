// Copied from apps/portal/src/lib/callhours.ts (the window rules). Keep the two in step.
// Calling hours: each lead is called only inside its country's window (10:00 to 18:00 local by default).
// Pure functions, used by server pages and client components alike.

export interface HoursRule { start: string; end: string; days: number[] }
export interface CountryRule extends Partial<HoursRule> { tz?: string }
/** Stored in app_settings under "calling_hours". */
export interface CallingHours extends HoursRule { countries: Record<string, CountryRule> }

export const DEFAULT_HOURS: CallingHours = { start: "10:00", end: "18:00", days: [1, 2, 3, 4, 5], countries: {} };

/**
 * Main time zone per country. Countries with several zones get the one most business calls are in;
 * an admin can change it on Settings, Calling hours, and a lead can carry its own zone.
 */
export const COUNTRY_TZ: Record<string, string> = {
  "United States": "America/New_York", Canada: "America/Toronto", Mexico: "America/Mexico_City", Brazil: "America/Sao_Paulo",
  Argentina: "America/Argentina/Buenos_Aires", Chile: "America/Santiago", Colombia: "America/Bogota", Peru: "America/Lima",
  "United Kingdom": "Europe/London", Ireland: "Europe/Dublin", France: "Europe/Paris", Germany: "Europe/Berlin",
  Netherlands: "Europe/Amsterdam", Belgium: "Europe/Brussels", Luxembourg: "Europe/Luxembourg", Switzerland: "Europe/Zurich",
  Austria: "Europe/Vienna", Italy: "Europe/Rome", Spain: "Europe/Madrid", Portugal: "Europe/Lisbon", Denmark: "Europe/Copenhagen",
  Sweden: "Europe/Stockholm", Norway: "Europe/Oslo", Finland: "Europe/Helsinki", Poland: "Europe/Warsaw", Czechia: "Europe/Prague",
  Hungary: "Europe/Budapest", Romania: "Europe/Bucharest", Greece: "Europe/Athens", Turkey: "Europe/Istanbul", Ukraine: "Europe/Kyiv",
  Russia: "Europe/Moscow", Israel: "Asia/Jerusalem", "United Arab Emirates": "Asia/Dubai", "Saudi Arabia": "Asia/Riyadh",
  Qatar: "Asia/Qatar", Kuwait: "Asia/Kuwait", Bahrain: "Asia/Bahrain", Oman: "Asia/Muscat", Egypt: "Africa/Cairo",
  "South Africa": "Africa/Johannesburg", Nigeria: "Africa/Lagos", Kenya: "Africa/Nairobi", India: "Asia/Kolkata",
  Pakistan: "Asia/Karachi", Bangladesh: "Asia/Dhaka", "Sri Lanka": "Asia/Colombo", Nepal: "Asia/Kathmandu", Singapore: "Asia/Singapore",
  Malaysia: "Asia/Kuala_Lumpur", Indonesia: "Asia/Jakarta", Thailand: "Asia/Bangkok", Vietnam: "Asia/Ho_Chi_Minh",
  Philippines: "Asia/Manila", "Hong Kong": "Asia/Hong_Kong", China: "Asia/Shanghai", Taiwan: "Asia/Taipei", Japan: "Asia/Tokyo",
  "South Korea": "Asia/Seoul", Australia: "Australia/Sydney", "New Zealand": "Pacific/Auckland",
};

const ALIASES: Record<string, string> = {
  usa: "United States", us: "United States", "u.s.": "United States", "u.s.a.": "United States", america: "United States",
  "united states of america": "United States", uk: "United Kingdom", "u.k.": "United Kingdom", england: "United Kingdom",
  scotland: "United Kingdom", wales: "United Kingdom", "great britain": "United Kingdom", britain: "United Kingdom",
  uae: "United Arab Emirates", "u.a.e.": "United Arab Emirates", dubai: "United Arab Emirates", ksa: "Saudi Arabia",
  holland: "Netherlands", "the netherlands": "Netherlands", deutschland: "Germany", "czech republic": "Czechia",
  korea: "South Korea", "republic of korea": "South Korea", "türkiye": "Turkey", turkiye: "Turkey", nz: "New Zealand",
};

/** The canonical country name ("USA" -> "United States"), or the input tidied if it is not a known country. */
export function normCountry(raw: string | null | undefined): string | null {
  const t = (raw ?? "").trim().replace(/\s+/g, " ");
  if (!t) return null;
  const low = t.toLowerCase();
  if (ALIASES[low]) return ALIASES[low];
  const hit = Object.keys(COUNTRY_TZ).find((c) => c.toLowerCase() === low);
  return hit ?? t;
}

export const isKnownCountry = (c: string | null | undefined) => !!c && c in COUNTRY_TZ;

const ZONE_ABBR: Record<string, string> = {
  et: "America/New_York", est: "America/New_York", edt: "America/New_York", eastern: "America/New_York",
  ct: "America/Chicago", cst: "America/Chicago", cdt: "America/Chicago", central: "America/Chicago",
  mt: "America/Denver", mst: "America/Denver", mdt: "America/Denver", mountain: "America/Denver",
  pt: "America/Los_Angeles", pst: "America/Los_Angeles", pdt: "America/Los_Angeles", pacific: "America/Los_Angeles",
  akst: "America/Anchorage", hst: "Pacific/Honolulu", ist: "Asia/Kolkata", gmt: "Europe/London", bst: "Europe/London",
  cet: "Europe/Paris", cest: "Europe/Paris", aest: "Australia/Sydney", aedt: "Australia/Sydney", acst: "Australia/Adelaide",
  awst: "Australia/Perth", gst: "Asia/Dubai", sgt: "Asia/Singapore", jst: "Asia/Tokyo",
};

export function validZone(tz: string): boolean {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}

/** A time zone from a lead list cell: IANA name ("America/Chicago") or a common abbreviation ("PST"). */
export function normZone(raw: string | null | undefined): string | null {
  const t = (raw ?? "").trim();
  if (!t) return null;
  const abbr = ZONE_ABBR[t.toLowerCase()];
  if (abbr) return abbr;
  return t.includes("/") && validZone(t) ? t : null;
}

// ---- time math in a zone ------------------------------------------------------------------
export interface Window { tz: string; start: number; end: number; days: number[]; country: string | null; fromLead: boolean }

const toMin = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return (h || 0) * 60 + (m || 0); };
export const fmtMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

const partsFmt = new Map<string, Intl.DateTimeFormat>();
function parts(t: number, tz: string) {
  let f = partsFmt.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", weekday: "short" });
    partsFmt.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  const isoDay = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[p.weekday as string] ?? 1;
  return { y: +p.year, m: +p.month - 1, d: +p.day, min: +p.hour * 60 + +p.minute, isoDay };
}

/** UTC ms of local date y-m-d at `min` minutes past midnight in `tz` (DST-safe to the minute). */
function at(y: number, m: number, d: number, min: number, tz: string) {
  let t = Date.UTC(y, m, d, 0, min);
  for (let i = 0; i < 3; i++) {
    const p = parts(t, tz);
    const diff = (Date.UTC(y, m, d, 0, min) - Date.UTC(p.y, p.m, p.d, 0, p.min)) / 60_000;
    if (!diff) break;
    t += diff * 60_000;
  }
  return t;
}

/** The calling window for a lead: its own zone if set, else its country's rule, else none. */
export function leadWindow(lead: { country?: string | null; timezone?: string | null }, hours: CallingHours): Window | null {
  const country = normCountry(lead.country);
  const rule = (country && hours.countries[country]) || {};
  const tz = (lead.timezone && validZone(lead.timezone) ? lead.timezone : null) ?? rule.tz ?? (country ? COUNTRY_TZ[country] : undefined);
  if (!tz) return null;
  return {
    tz, country, fromLead: !!lead.timezone,
    start: toMin(rule.start ?? hours.start), end: toMin(rule.end ?? hours.end), days: rule.days ?? hours.days,
  };
}

/** `t` if it is inside the window, else the next opening. */
export function nextOpen(w: Window, t: number): number {
  const p = parts(t, w.tz);
  if (w.days.includes(p.isoDay) && p.min >= w.start && p.min < w.end) return t;
  for (let i = 0; i <= 14; i++) {
    if (i === 0 && p.min >= w.start) continue;
    const o = at(p.y, p.m, p.d + i, w.start, w.tz);
    if (w.days.includes(parts(o, w.tz).isoDay)) return o;
  }
  return t;
}

/** The next calling day after today (lead's local date), at `min` minutes past midnight local. */
export function nextDayAt(w: Window, now: number, min: number): number {
  const p = parts(now, w.tz);
  const m = Math.min(Math.max(min, w.start), w.end - 30);
  for (let i = 1; i <= 14; i++) {
    const t = at(p.y, p.m, p.d + i, m, w.tz);
    if (w.days.includes(parts(t, w.tz).isoDay)) return t;
  }
  return at(p.y, p.m, p.d + 1, m, w.tz);
}

export interface WindowState {
  open: boolean;
  /** Their local time now, e.g. "09:12". */
  localTime: string;
  /** When it opens next (closed) or closes (open). */
  until: number;
  label: string;
}

const short = (ms: number) => {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), r = min % 60;
  return h >= 24 ? `${Math.round(h / 24)}d` : r && h < 10 ? `${h}h ${r}m` : `${h}h`;
};

export function windowState(w: Window, now = Date.now()): WindowState {
  const p = parts(now, w.tz);
  const localTime = fmtMin(p.min);
  const open = w.days.includes(p.isoDay) && p.min >= w.start && p.min < w.end;
  if (open) {
    const closes = at(p.y, p.m, p.d, w.end, w.tz);
    return { open, localTime, until: closes, label: `Open, closes in ${short(closes - now)}` };
  }
  const opens = nextOpen(w, now);
  return { open, localTime, until: opens, label: `Opens in ${short(opens - now)}` };
}

/** "Tue 10:00" in the lead's local time. */
export function fmtLocal(t: number, tz: string) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(t);
}

/** Short zone label for a time, e.g. "EST", "CET", "GMT+11". */
export function zoneLabel(tz: string, t = Date.now()) {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(t);
  return p.find((x) => x.type === "timeZoneName")?.value ?? tz;
}

export function readHours(value: unknown): CallingHours {
  const v = (value ?? {}) as Partial<CallingHours>;
  return {
    start: typeof v.start === "string" ? v.start : DEFAULT_HOURS.start,
    end: typeof v.end === "string" ? v.end : DEFAULT_HOURS.end,
    days: Array.isArray(v.days) && v.days.length ? v.days : DEFAULT_HOURS.days,
    countries: v.countries && typeof v.countries === "object" ? v.countries : {},
  };
}

