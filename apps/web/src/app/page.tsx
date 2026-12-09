"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { Meta, RepStats, Team, TeamRep } from "@/lib/api";
import { fmtAgo, fmtClock, fmtDateTime, fmtDay, fmtDue, fmtDur, fmtMinutes, isoDay, pct } from "@/lib/format";
import { outcomeLabel, useData, useMeta } from "@/lib/hooks";
import { FlagMark, Loading, Sentiment, TempBadge } from "@/components/ui";

const RANGES: [number, string][] = [[1, "Today"], [7, "7 days"], [30, "30 days"]];

export default function TodayPage() {
  const [day, setDay] = useState(isoDay());
  const [days, setDays] = useState(1);
  const meta = useMeta();
  const { data, error } = useData<Team>(`/team?day=${day}&days=${days}`, 30_000);
  const isToday = day === isoDay();

  const title = days === 1
    ? (isToday ? "Today" : fmtDay(new Date(`${day}T12:00`).getTime() / 1000))
    : `Last ${days} days`;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          <p className="sub">
            {days > 1 ? `Up to ${fmtDay(new Date(`${day}T12:00`).getTime() / 1000)} · ` : ""}Refreshes every 30 s
          </p>
        </div>
        <div className="row">
          <input type="date" value={day} max={isoDay()} onChange={(e) => setDay(e.target.value || isoDay())} />
          <div className="seg">
            {RANGES.map(([n, label]) => (
              <button key={n} className={days === n ? "on" : undefined} onClick={() => setDays(n)}>{label}</button>
            ))}
          </div>
        </div>
      </div>

      {!data ? <Loading error={error} /> : (
        <>
          {error && <p className="msg-err">Refresh failed: {error}</p>}
          {data.unassigned > 0 && (
            <div className="notice">
              <span>Unassigned leads: <b className="mono">{data.unassigned}</b></span>
              <Link href="/leads?unassigned=1">Assign →</Link>
            </div>
          )}

          {data.reps.length === 0 ? (
            <section className="panel empty-block" style={{ marginBottom: 16 }}>
              No reps yet. <Link href="/team">Add your first rep</Link> on the Team page.
            </section>
          ) : (
            <>
              <div className="rep-grid">
                {data.reps.map((r) => <RepCard key={r.id} rep={r} />)}
              </div>
              <Leaderboard reps={data.reps} />
            </>
          )}

          <div className="today-grid">
            <HotCalls team={data} meta={meta} />
            <Overdue team={data} />
          </div>
          <div className="today-grid">
            <Funnel funnel={data.funnel} meta={meta} />
            <Sources rows={data.by_source} />
          </div>
        </>
      )}
    </>
  );
}

function RepCard({ rep }: { rep: TeamRep }) {
  const s = rep.stats;
  const lowRecorded = s.recorded_share != null && s.recorded_share < 0.5;
  return (
    <section className="panel rep-card">
      <h3>
        <span className={`dot ${s.online_now ? "on" : ""}`} title={s.online_now ? "Online now" : "Offline"} />
        {rep.name}
        {!rep.active && <span className="badge" style={{ marginLeft: 8 }}>switched off</span>}
      </h3>
      <p className="seen">
        {s.first_seen ? <>First seen {fmtClock(s.first_seen)} · </> : null}
        {s.last_seen ? <>last seen {s.online_now ? "now" : fmtAgo(s.last_seen)}</> : "Not seen yet"}
        {s.online_minutes > 0 && <> · online {fmtMinutes(s.online_minutes)}</>}
      </p>
      <div className="big">
        <div><b>{s.calls}</b><span>Calls</span></div>
        <div><b>{s.connected}</b><span>Connected</span></div>
        <div><b>{s.meetings}</b><span>Meetings</span></div>
        <div><b>{s.won}</b><span>Won</span></div>
      </div>
      <dl className="kv2">
        <dt>DialTip / manual</dt><dd>{s.dialtip_calls} / {s.manual_calls}</dd>
        <dt>Recorded</dt><dd className={lowRecorded ? "txt-bad" : undefined}>{pct(s.recorded_share)}</dd>
        <dt>Talk time</dt><dd>{fmtDur(s.talk_s)}</dd>
        <dt>Avg call</dt><dd>{fmtDur(s.avg_call_s)}</dd>
        <dt>Interested</dt><dd>{s.interested}</dd>
        <dt>Hot</dt><dd className={s.hot ? "txt-bad" : undefined}>{s.hot}</dd>
        <dt>Follow-ups done</dt><dd>{s.followups_done}</dd>
        <dt>Due today</dt><dd>{s.followups_due_today}</dd>
        <dt>Overdue</dt><dd className={s.followups_overdue ? "txt-bad" : undefined}>{s.followups_overdue}</dd>
        <dt>Sentiment</dt><dd><Sentiment v={s.avg_customer_sentiment} /></dd>
        <dt>Rep talk</dt><dd>{pct(s.rep_talk_ratio)}</dd>
        <dt>New leads</dt><dd>{s.leads_new}</dd>
      </dl>
    </section>
  );
}

type SortKey = "connected" | "meetings" | "avg_customer_sentiment" | "recorded_share";
const SORTS: [SortKey, string][] = [
  ["connected", "Connected"],
  ["meetings", "Meetings"],
  ["avg_customer_sentiment", "Sentiment"],
  ["recorded_share", "Recorded"],
];

function Leaderboard({ reps }: { reps: TeamRep[] }) {
  const [key, setKey] = useState<SortKey>("connected");
  const rows = useMemo(() => {
    const v = (s: RepStats) => s[key] ?? -Infinity;
    return [...reps].sort((a, b) => v(b.stats) - v(a.stats) || b.stats.calls - a.stats.calls);
  }, [reps, key]);
  return (
    <section className="panel flush table-wrap" style={{ marginBottom: 16 }}>
      <h2>Leaderboard</h2>
      <table className="data">
        <thead>
          <tr>
            <th className="num">#</th><th>Rep</th><th className="num">Calls</th>
            {SORTS.map(([k, label]) => (
              <th key={k} className={`num sort ${key === k ? "sorted" : ""}`} onClick={() => setKey(k)}
                aria-sort={key === k ? "descending" : undefined}>
                {label}{key === k ? " ↓" : ""}
              </th>
            ))}
            <th className="num">Won</th><th className="num">Overdue</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id}>
              <td className="num">{i + 1}</td>
              <td><span className={`dot ${r.stats.online_now ? "on" : ""}`} />{r.name}</td>
              <td className="num">{r.stats.calls}</td>
              <td className="num">{r.stats.connected}</td>
              <td className="num">{r.stats.meetings}</td>
              <td className="num"><Sentiment v={r.stats.avg_customer_sentiment} /></td>
              <td className={`num ${r.stats.recorded_share != null && r.stats.recorded_share < 0.5 ? "txt-bad" : ""}`}>
                {pct(r.stats.recorded_share)}
              </td>
              <td className="num">{r.stats.won}</td>
              <td className={`num ${r.stats.followups_overdue ? "txt-bad" : ""}`}>{r.stats.followups_overdue}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function HotCalls({ team, meta }: { team: Team; meta: Meta | null }) {
  const router = useRouter();
  return (
    <section className="panel flush table-wrap">
      <h2>Hot calls</h2>
      <table className="data">
        <thead><tr><th>When</th><th>Lead</th><th>Rep</th><th>Outcome</th><th>Interest</th></tr></thead>
        <tbody>
          {team.hot_calls.length === 0 && <tr><td colSpan={5} className="empty-row">No hot calls in this range</td></tr>}
          {team.hot_calls.map((c) => (
            <tr key={c.id} className="click" onClick={() => router.push(`/calls/${c.id}`)}>
              <td className="num" style={{ textAlign: "left" }}>{fmtDateTime(c.call_at)}</td>
              <td>
                <Link href={`/calls/${c.id}`} className="plain" onClick={(e) => e.stopPropagation()}>{c.lead_name}</Link>{" "}
                <FlagMark on={c.flagged} />
                {c.lead_company && <div className="sub-line">{c.lead_company}</div>}
              </td>
              <td>{c.rep_name}</td>
              <td>{outcomeLabel(meta, c.outcome)}</td>
              <td><TempBadge t={c.interest} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Overdue({ team }: { team: Team }) {
  return (
    <section className="panel flush table-wrap">
      <h2>Overdue follow-ups <span className="muted mono">{team.overdue.length}</span></h2>
      <table className="data">
        <thead><tr><th>Rep</th><th>Lead</th><th>Due</th><th>Note</th></tr></thead>
        <tbody>
          {team.overdue.length === 0 && <tr><td colSpan={4} className="empty-row">Nothing overdue</td></tr>}
          {team.overdue.map((f) => (
            <tr key={f.id}>
              <td>{f.rep_name}</td>
              <td>
                <Link href={`/leads/${f.lead_id}`} className="plain">{f.lead_name}</Link> <FlagMark on={f.lead_flagged} />
                {f.lead_company && <div className="sub-line">{f.lead_company}</div>}
              </td>
              <td className="txt-bad" style={{ whiteSpace: "nowrap" }} title={fmtDateTime(f.due_at)}>{fmtDue(f.due_at)}</td>
              <td className="muted">{f.note ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const POSITIVE = new Set(["interested", "follow_up", "meeting", "won"]);

function Funnel({ funnel, meta }: { funnel: Record<string, number>; meta: Meta | null }) {
  const keys = meta ? Object.keys(meta.lead_statuses) : Object.keys(funnel);
  const max = Math.max(1, ...Object.values(funnel));
  const total = Object.values(funnel).reduce((a, b) => a + b, 0);
  return (
    <section className="panel">
      <div className="panel-head"><h2>Pipeline</h2><span className="muted mono">{total} leads</span></div>
      {total === 0 ? <p className="empty-block">No leads yet. <Link href="/leads">Import a list</Link>.</p> : (
        <div className="funnel">
          {keys.map((k) => (
            <Link key={k} href={`/leads?status=${k}`} className={`funnel-row plain ${POSITIVE.has(k) ? "positive" : ""}`}>
              <span>{meta?.lead_statuses[k] ?? k}</span>
              <span className="funnel-bar"><div style={{ width: `${((funnel[k] ?? 0) / max) * 100}%` }} /></span>
              <span className="n">{funnel[k] ?? 0}</span>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}

function Sources({ rows }: { rows: Team["by_source"] }) {
  return (
    <section className="panel flush table-wrap">
      <h2>Lead sources</h2>
      <table className="data">
        <thead><tr><th>Source</th><th className="num">Leads</th><th className="num">Positive</th><th className="num">Won</th><th className="num">Conversion</th></tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={5} className="empty-row">No leads yet</td></tr>}
          {rows.map((r) => (
            <tr key={r.source}>
              <td>{r.source}</td>
              <td className="num">{r.leads}</td>
              <td className="num">{r.positive}</td>
              <td className="num">{r.won}</td>
              <td className="num">{r.leads ? `${((r.won / r.leads) * 100).toFixed(1)}%` : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
