import { createContext, useContext, useEffect, useState } from "react";
import { DEFAULT_HOURS, fmtLocal, leadWindow, windowState, zoneLabel, type CallingHours, type WindowState } from "./callhours";

/** The admin's calling hours (Settings > Calling hours in the portal), from GET /meta. */
export const HoursContext = createContext<CallingHours>(DEFAULT_HOURS);
export const useHours = () => useContext(HoursContext);

/** The current time, ticking every `ms` so local times and badges stay right. */
export function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export interface LeadHours extends WindowState {
  /** "EST", "GMT+11" */
  zone: string;
  /** "Tue 10:00" in the lead's time: the next opening when closed. */
  opensAt: string;
}

/** Where a lead stands against its calling window, or null when its country and zone are unknown. */
export function leadHours(lead: { country?: string | null; timezone?: string | null }, hours: CallingHours, now: number): LeadHours | null {
  const w = leadWindow(lead, hours);
  if (!w) return null;
  const s = windowState(w, now);
  return { ...s, zone: zoneLabel(w.tz, now), opensAt: fmtLocal(s.until, w.tz) };
}

/** Sort key: open now first, then leads with no known zone, then closed ones by how soon they open. */
export function hoursRank(h: LeadHours | null, now: number): number {
  if (!h) return 1e15;
  return h.open ? 0 : 2e15 + (h.until - now);
}
