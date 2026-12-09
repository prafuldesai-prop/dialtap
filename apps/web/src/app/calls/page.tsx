"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { Call } from "@/lib/api";
import { fmtDateTime, fmtDur, isoDay } from "@/lib/format";
import { outcomeLabel, useData, useMeta } from "@/lib/hooks";
import { FlagMark, Loading, ModeBadge, Sentiment, TempBadge, UserSelect } from "@/components/ui";

const RANGES: [number, string][] = [[1, "Day"], [7, "7 days"], [30, "30 days"]];

export default function CallsPage() {
  const router = useRouter();
  const meta = useMeta();
  const [day, setDay] = useState(isoDay());
  const [days, setDays] = useState(1);
  const [rep, setRep] = useState("");
  const [mode, setMode] = useState("");
  const [outcome, setOutcome] = useState("");

  const path = `/calls?day=${day}&days=${days}${rep ? `&rep_id=${rep}` : ""}`;
  const { data, error } = useData<Call[]>(path, 60_000);

  const calls = useMemo(
    () => (data ?? []).filter((c) => (!mode || c.mode === mode) && (!outcome || c.outcome === outcome)),
    [data, mode, outcome],
  );
  const connected = calls.filter((c) => c.connected).length;
  const talk = calls.reduce((a, c) => a + (c.connected ? c.duration_s ?? 0 : 0), 0);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Calls</h1>
          <p className="sub">
            {data ? <><span className="mono">{calls.length}</span> calls · <span className="mono">{connected}</span> connected · talk <span className="mono">{fmtDur(talk)}</span></> : " "}
          </p>
        </div>
      </div>

      <div className="toolbar">
        <input type="date" value={day} max={isoDay()} onChange={(e) => setDay(e.target.value || isoDay())} />
        <div className="seg">
          {RANGES.map(([n, label]) => (
            <button key={n} className={days === n ? "on" : undefined} onClick={() => setDays(n)}>{label}</button>
          ))}
        </div>
        <UserSelect users={meta?.users ?? []} value={rep} onChange={setRep} empty="All reps" />
        <select value={mode} onChange={(e) => setMode(e.target.value)} aria-label="Mode">
          <option value="">DialTip and manual</option>
          <option value="dialtip">DialTip only</option>
          <option value="manual">Manual only</option>
        </select>
        <select value={outcome} onChange={(e) => setOutcome(e.target.value)} aria-label="Outcome">
          <option value="">Any outcome</option>
          {meta && Object.entries(meta.outcomes).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
      </div>

      {!data ? <Loading error={error} /> : (
        <section className="panel flush table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>When</th><th>Lead</th><th>Rep</th><th>Mode</th><th>Outcome</th><th>Interest</th>
                <th className="num">Duration</th><th className="num">Sentiment</th><th>Summary</th>
              </tr>
            </thead>
            <tbody>
              {calls.length === 0 && (
                <tr><td colSpan={9} className="empty-row">
                  {data.length ? "No calls match these filters" : days === 1 && day === isoDay() ? "No calls yet today" : "No calls in this range"}
                </td></tr>
              )}
              {calls.map((c) => (
                <tr key={c.id} className="click" onClick={() => router.push(`/calls/${c.id}`)}>
                  <td style={{ whiteSpace: "nowrap" }}>{fmtDateTime(c.call_at)}</td>
                  <td>
                    <Link href={`/calls/${c.id}`} className="plain" onClick={(e) => e.stopPropagation()}>{c.lead_name}</Link>{" "}
                    <FlagMark on={c.flagged} />
                    {c.lead_company && <div className="sub-line">{c.lead_company}</div>}
                  </td>
                  <td>{c.rep_name}</td>
                  <td><ModeBadge mode={c.mode} /></td>
                  <td className={c.connected ? undefined : "muted"}>{outcomeLabel(meta, c.outcome)}</td>
                  <td><TempBadge t={c.interest} /></td>
                  <td className="num">{fmtDur(c.duration_s)}</td>
                  <td className="num"><Sentiment v={c.customer_sentiment} /></td>
                  <td className="muted" style={{ maxWidth: 320 }}>
                    {c.summary ? (c.summary.length > 110 ? `${c.summary.slice(0, 110)}…` : c.summary) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
