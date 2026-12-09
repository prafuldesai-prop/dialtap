"use client";

import { useState } from "react";
import { patchJSON, type Followup } from "@/lib/api";
import { fromLocalInput, toLocalInput } from "@/lib/format";

/** Reschedule / cancel buttons for an open follow-up. Calls onChanged after a save. */
export function FollowupActions({ f, onChanged }: { f: Followup; onChanged: () => void }) {
  const [mode, setMode] = useState<"idle" | "move">("idle");
  const [due, setDue] = useState(() => toLocalInput(Math.max(f.due_at, Date.now() / 1000 + 3600)));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (f.status !== "open") return null;

  const run = async (body: Record<string, unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      await patchJSON(`/followups/${f.id}`, body);
      setMode("idle");
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (mode === "move") {
    return (
      <div className="row" style={{ gap: 6 }}>
        <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
        <input placeholder="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} style={{ width: 150 }} />
        <button className="btn-sm" disabled={busy || !due} onClick={() => run({ due_at: fromLocalInput(due), reason })}>Save</button>
        <button className="btn-ghost btn-sm" onClick={() => setMode("idle")}>Back</button>
        {err && <span className="msg-err">{err}</span>}
      </div>
    );
  }

  return (
    <div className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
      <button className="btn-ghost btn-sm" onClick={() => setMode("move")}>Reschedule</button>
      <button
        className="btn-ghost btn-sm"
        disabled={busy}
        onClick={() => {
          if (window.confirm("Cancel this follow-up?")) run({ status: "cancelled" });
        }}
      >
        Cancel
      </button>
      {err && <span className="msg-err">{err}</span>}
    </div>
  );
}
