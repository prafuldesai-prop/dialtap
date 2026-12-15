import type { LeadHours } from "../lib/useHours";

/** The lead's local time and whether their calling hours are open, e.g. "14:05 EST · Open". */
export function HoursBadge({ h }: { h: LeadHours | null }) {
  if (!h) return null;
  return (
    <span className="hours" title={h.open ? `Their local time. ${h.label}.` : `Their local time. Calling hours open ${h.opensAt}.`}>
      <span className="hours-time">{h.localTime} {h.zone}</span>
      <span className={`hours-badge ${h.open ? "open" : "closed"}`}>{h.open ? "Open" : h.label}</span>
    </span>
  );
}
