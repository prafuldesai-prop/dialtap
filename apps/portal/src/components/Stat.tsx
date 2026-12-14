import { ArrowDownRight, ArrowUpRight } from "@phosphor-icons/react/dist/ssr";

/** A KPI tile. `delta` compares with the previous period; `tone="red"` marks a number that needs action. */
export function Stat({ label, value, note, tone, icon, delta, deltaLabel }: {
  label: string; value: React.ReactNode; note?: string; tone?: "red" | "jade"; icon?: React.ReactNode;
  delta?: number | null; deltaLabel?: string;
}) {
  return (
    <div className="stat">
      <div className="stat-label">
        {icon && <span className={`stat-icon${tone === "red" ? " red" : ""}`} aria-hidden>{icon}</span>}
        {label}
      </div>
      <div className="stat-value" style={tone === "red" ? { color: "var(--red-11)" } : undefined}>{value}</div>
      {(delta != null || note) && (
        <div className="stat-note">
          {delta != null && delta !== 0 && (
            <span className={delta > 0 ? "delta-up" : "delta-down"} style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
              {delta > 0 ? <ArrowUpRight size={12} weight="bold" aria-hidden /> : <ArrowDownRight size={12} weight="bold" aria-hidden />}
              {Math.abs(delta)}
            </span>
          )}
          {delta === 0 && <span>No change</span>}
          {delta != null && deltaLabel && <span>{deltaLabel}</span>}
          {note && <span>{note}</span>}
        </div>
      )}
    </div>
  );
}
