"use client";

import Link from "next/link";
import { useState } from "react";
import type { Followup } from "@/lib/api";
import { fmtDateTime, fmtDue } from "@/lib/format";
import { statusLabel, useData, useMeta } from "@/lib/hooks";
import { FlagMark, Loading, TempBadge, UserSelect } from "@/components/ui";
import { FollowupActions } from "@/components/followup-actions";

type Scope = "overdue" | "today" | "upcoming" | "done";
const TABS: [Scope, string][] = [["overdue", "Overdue"], ["today", "Today"], ["upcoming", "Upcoming"], ["done", "Done"]];
const EMPTY: Record<Scope, string> = {
  overdue: "Nothing overdue. Every follow-up is on time.",
  today: "Nothing due today",
  upcoming: "Nothing scheduled after today",
  done: "No finished follow-ups yet",
};

export default function FollowupsPage() {
  const meta = useMeta();
  const [scope, setScope] = useState<Scope>("overdue");
  const [rep, setRep] = useState("");
  const { data, error, reload } = useData<Followup[]>(`/followups?scope=${scope}${rep ? `&rep_id=${rep}` : ""}`, 60_000);
  const now = Date.now() / 1000;
  const done = scope === "done";

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Follow-ups</h1>
          <p className="sub">Today includes anything still open from earlier days.</p>
        </div>
        <UserSelect users={meta?.users ?? []} value={rep} onChange={setRep} empty="All reps" />
      </div>

      <div className="tabs">
        {TABS.map(([k, label]) => (
          <button key={k} className={scope === k ? "on" : undefined} onClick={() => setScope(k)}>
            {label}{scope === k && data ? <span className="count">{data.length}</span> : null}
          </button>
        ))}
      </div>

      {!data ? <Loading error={error} /> : (
        <section className="panel flush table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Due</th><th>Lead</th><th>Rep</th><th>Note</th><th>Source</th><th>Lead status</th><th>Temp.</th>
                <th>{done ? "Closed" : ""}</th>
              </tr>
            </thead>
            <tbody>
              {data.length === 0 && <tr><td colSpan={8} className="empty-row">{EMPTY[scope]}</td></tr>}
              {data.map((f) => {
                const late = f.status === "open" && f.due_at < now;
                return (
                  <tr key={f.id}>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {fmtDateTime(f.due_at)}
                      {late && <div className="txt-bad sub-line">{fmtDue(f.due_at, now)}</div>}
                    </td>
                    <td>
                      <Link href={`/leads/${f.lead_id}`} className="plain">{f.lead_name}</Link> <FlagMark on={f.lead_flagged} />
                      <div className="sub-line">{[f.lead_company, f.lead_phone].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td>{f.rep_name}</td>
                    <td style={{ maxWidth: 280 }}>
                      {f.note ?? <span className="muted">—</span>}
                      {f.reschedules > 0 && (
                        <div className="sub-line">Moved {f.reschedules}×{f.reschedule_reason ? `: ${f.reschedule_reason}` : ""}</div>
                      )}
                    </td>
                    <td className="muted">{f.source}</td>
                    <td>{statusLabel(meta, f.lead_status)}</td>
                    <td><TempBadge t={f.lead_temperature} /></td>
                    <td>
                      {done ? (
                        <span className={`badge ${f.status === "done" ? "ok" : ""}`} title={f.done_at ? fmtDateTime(f.done_at) : undefined}>
                          {f.status}
                        </span>
                      ) : <FollowupActions f={f} onChanged={reload} />}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
