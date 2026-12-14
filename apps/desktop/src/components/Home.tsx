import { useEffect, useState, type ReactNode } from "react";
import { ReadyCard } from "./ReadyCard";
import type { Readiness } from "../lib/useReadiness";
import { MagnifyingGlass, Flag, WarningCircle, Clock, Sparkle, UserPlus, CalendarBlank } from "@phosphor-icons/react";
import { api, fmtLate, fmtWhen, type Day, type Followup, type Lead, type LeadDetail, type Meta } from "../lib/api";
import { LeadCard, sourceLabel } from "./LeadCard";

interface Props {
  meta: Meta;
  day: Day | null;
  dayError: string | null;
  refreshKey: number;
  capturing: boolean;
  selected: number | null;
  onSelect: (id: number) => void;
  onDialled: (lead: LeadDetail) => void;
  onStartJarvis: (lead: LeadDetail) => void;
  onLogManual: (lead: LeadDetail | null) => void;
  onChanged: () => void;
  readiness: Readiness | null;
  onFix: (action: string) => void;
  onRefreshReady: () => void;
}

export function Home(p: Props) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Lead[] | null>(null);
  const [status, setStatus] = useState("");

  useEffect(() => {
    if (!q.trim() && !status) { setResults(null); return; }
    const t = setTimeout(() => {
      const params = new URLSearchParams({ limit: "100" });
      if (q.trim()) params.set("q", q.trim());
      if (status) params.set("status", status);
      api<{ leads: Lead[] }>(`/leads?${params}`).then((r) => setResults(r.leads)).catch(() => setResults([]));
    }, 200);
    return () => clearTimeout(t);
  }, [q, status, p.refreshKey]);

  const d = p.day;
  const s = d?.stats;

  return (
    <main className="home">
      <section className="queue" aria-label="My day">
        <ReadyCard readiness={p.readiness} onFix={p.onFix} onRefresh={p.onRefreshReady} />
        {s && (
          <div className="today-strip">
            <Stat n={s.calls} label="calls" />
            <Stat n={s.connected} label="connected" />
            <Stat n={s.recorded_share == null ? "–" : `${Math.round(s.recorded_share * 100)}%`} label="recorded" tone={s.recorded_share != null && s.recorded_share < 0.5 ? "neg" : undefined} />
            <Stat n={s.followups_done} label="follow-ups done" />
          </div>
        )}
        <div className="queue-search">
          <label className="search">
            <MagnifyingGlass size={16} />
            <input placeholder="Search all my leads" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Lead status">
            <option value="">Any status</option>
            {Object.entries(p.meta.lead_statuses).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>

        <div className="queue-scroll">
          {p.dayError && <p className="error small"><WarningCircle size={15} /> {p.dayError}</p>}
          {results ? (
            <Group title={`${results.length} lead${results.length === 1 ? "" : "s"}`}>
              {results.map((l) => <LeadItem key={l.id} lead={l} meta={p.meta} on={p.selected === l.id} onClick={() => p.onSelect(l.id)} />)}
            </Group>
          ) : !d ? (
            <div className="pad"><div className="skeleton w90" /><div className="skeleton w75" /><div className="skeleton w60" /></div>
          ) : (
            <>
              {d.overdue.length > 0 && (
                <Group title="Overdue" icon={<WarningCircle size={15} weight="fill" />} tone="neg" count={d.overdue.length}>
                  {d.overdue.map((f) => <FuItem key={f.id} f={f} on={p.selected === f.lead_id} onClick={() => p.onSelect(f.lead_id)} late />)}
                </Group>
              )}
              <Group title="Follow-ups today" icon={<Clock size={15} />} count={d.due_today.length}
                empty={d.overdue.length === 0 ? "Nothing due. Work through your new leads." : "Nothing else due today."}>
                {d.due_today.map((f) => <FuItem key={f.id} f={f} on={p.selected === f.lead_id} onClick={() => p.onSelect(f.lead_id)} />)}
              </Group>
              {d.no_next_step.length > 0 && (
                <Group title="Chances with no next step" icon={<Flag size={15} />} tone="warn" count={d.no_next_step.length}>
                  {d.no_next_step.map((l) => <LeadItem key={l.id} lead={l} meta={p.meta} on={p.selected === l.id} onClick={() => p.onSelect(l.id)} />)}
                </Group>
              )}
              <Group title="New leads" icon={<UserPlus size={15} />} count={d.new_count} empty="No new leads assigned. Ask your admin for more.">
                {d.new_leads.map((l) => <LeadItem key={l.id} lead={l} meta={p.meta} on={p.selected === l.id} onClick={() => p.onSelect(l.id)} />)}
              </Group>
              {d.upcoming.length > 0 && (
                <Group title="Coming up" icon={<CalendarBlank size={15} />} count={d.upcoming.length}>
                  {d.upcoming.map((f) => <FuItem key={f.id} f={f} on={p.selected === f.lead_id} onClick={() => p.onSelect(f.lead_id)} />)}
                </Group>
              )}
            </>
          )}
        </div>
        <div className="queue-foot">
          <button className="ghost block" onClick={() => p.onLogManual(null)}>Log a call that isn't in my list</button>
        </div>
      </section>

      <section className="detail">
        {p.selected ? (
          <LeadCard key={p.selected} leadId={p.selected} meta={p.meta} refreshKey={p.refreshKey} capturing={p.capturing} notReady={p.readiness && !p.readiness.ready ? p.readiness.checks.find((c) => !c.ok)?.label ?? "Not ready" : null}
            onDialled={p.onDialled} onStartJarvis={p.onStartJarvis} onLogManual={(l) => p.onLogManual(l)} onChanged={p.onChanged} />
        ) : (
          <div className="detail-empty">
            <Sparkle size={28} />
            <h2>Pick a lead to start</h2>
            <p className="muted">Overdue follow-ups first, then today's, then new leads. When you take a call on this laptop, DialTip notices it and asks whether to start Jarvis.</p>
          </div>
        )}
      </section>
    </main>
  );
}

function Stat({ n, label, tone }: { n: ReactNode; label: string; tone?: "neg" }) {
  return (
    <div className="stat">
      <span className={`stat-n mono ${tone === "neg" ? "neg-text" : ""}`}>{n}</span>
      <span className="muted small">{label}</span>
    </div>
  );
}

function Group({ title, icon, tone, count, empty, children }: {
  title: string; icon?: ReactNode; tone?: "neg" | "warn"; count?: number; empty?: string; children: ReactNode;
}) {
  const has = Array.isArray(children) ? children.length > 0 : !!children;
  return (
    <div className="group">
      <h3 className={tone ? `${tone}-head` : ""}>{icon} {title}{count != null && count > 0 && <span className="count">{count}</span>}</h3>
      {has ? <ul className="items">{children}</ul> : empty ? <p className="muted small pad">{empty}</p> : null}
    </div>
  );
}

function FuItem({ f, on, onClick, late }: { f: Followup; on: boolean; onClick: () => void; late?: boolean }) {
  return (
    <li>
      <button className={`item ${on ? "on" : ""}`} onClick={onClick}>
        <span className="item-top">
          <strong className="truncate">{f.lead_name}</strong>
          {f.lead_flagged ? <Flag size={13} weight="fill" className="warn-text" /> : null}
          {f.lead_temperature && <span className={`dot t-${f.lead_temperature}`} title={f.lead_temperature} />}
          <span className={`item-when small ${late ? "neg-text" : "muted"}`}>{late ? fmtLate(f.due_at) : fmtWhen(f.due_at).replace("Today ", "")}</span>
        </span>
        <span className="muted small truncate">{f.note || f.lead_company || sourceLabel(f.source)}</span>
      </button>
    </li>
  );
}

function LeadItem({ lead, meta, on, onClick }: { lead: Lead; meta: Meta; on: boolean; onClick: () => void }) {
  return (
    <li>
      <button className={`item ${on ? "on" : ""}`} onClick={onClick}>
        <span className="item-top">
          <strong className="truncate">{lead.name}</strong>
          {lead.flagged ? <Flag size={13} weight="fill" className="warn-text" /> : null}
          {lead.temperature && <span className={`dot t-${lead.temperature}`} title={lead.temperature} />}
          <span className="item-when muted small">{meta.lead_statuses[lead.status] ?? lead.status}</span>
        </span>
        <span className="muted small truncate">{[lead.company, lead.city, lead.phone].filter(Boolean).join(" · ")}</span>
      </button>
    </li>
  );
}
