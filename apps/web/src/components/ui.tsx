"use client";

import { Flag } from "@phosphor-icons/react";
import type { Temperature, User } from "@/lib/api";
import { fmtSentiment, sentimentClass } from "@/lib/format";

export function TempBadge({ t }: { t: Temperature | null | undefined }) {
  if (!t) return <span className="muted">—</span>;
  return <span className={`badge ${t}`}>{t}</span>;
}

export function ModeBadge({ mode }: { mode: "dialtip" | "manual" }) {
  return <span className={`badge ${mode}`}>{mode === "dialtip" ? "DialTip" : "Manual"}</span>;
}

export function FlagMark({ on }: { on: number | boolean | null | undefined }) {
  return on ? <Flag size={14} weight="fill" className="flag" aria-label="flagged" /> : null;
}

export function Sentiment({ v }: { v: number | null | undefined }) {
  return (
    <span className={`mono ${sentimentClass(v)}`} title="Customer sentiment, -1 to 1">
      {fmtSentiment(v)}
    </span>
  );
}

export function Loading({ error }: { error?: string | null }) {
  return error ? <p className="msg-err">Could not load: {error}</p> : <p className="muted">Loading…</p>;
}

export function UserSelect({
  users, value, onChange, empty = "Everyone", extra,
}: {
  users: User[];
  value: string;
  onChange: (v: string) => void;
  empty?: string;
  extra?: React.ReactNode;
}) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{empty}</option>
      {extra}
      {users.map((u) => (
        <option key={u.id} value={u.id}>{u.name}{u.role === "admin" ? " (admin)" : ""}</option>
      ))}
    </select>
  );
}

/** Sentiment across calls, oldest → newest, on a -1..1 scale. */
export function Sparkline({ values, width = 180, height = 36 }: { values: number[]; width?: number; height?: number }) {
  if (values.length === 0) return <span className="muted">No sentiment yet</span>;
  const pad = 3;
  const x = (i: number) => (values.length === 1 ? width / 2 : pad + (i * (width - 2 * pad)) / (values.length - 1));
  const y = (v: number) => pad + ((1 - (v + 1) / 2) * (height - 2 * pad));
  const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const last = values[values.length - 1];
  return (
    <svg className="spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img"
      aria-label={`Sentiment over ${values.length} calls, latest ${fmtSentiment(last)}`}>
      <line x1={0} x2={width} y1={y(0)} y2={y(0)} stroke="var(--line)" strokeDasharray="3 3" />
      {values.length > 1 && <polyline points={pts} fill="none" stroke="var(--muted)" strokeWidth={1.5} />}
      {values.map((v, i) => (
        <circle key={i} cx={x(i)} cy={y(v)} r={2.5}
          fill={v >= 0.15 ? "var(--accent)" : v <= -0.15 ? "var(--bad)" : "var(--muted)"} />
      ))}
    </svg>
  );
}
