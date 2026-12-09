"use client";

import Link from "next/link";
import { use, useEffect, useState } from "react";
import { ArrowLeft } from "@phosphor-icons/react";
import { patchJSON, postJSON, type Call, type Followup, type LeadDetail, type Meta } from "@/lib/api";
import { defaultFollowupInput, fmtDateTime, fmtDue, fmtDur, fromLocalInput } from "@/lib/format";
import { outcomeLabel, statusLabel, useData, useMeta } from "@/lib/hooks";
import { FlagMark, Loading, ModeBadge, Sentiment, Sparkline, TempBadge } from "@/components/ui";
import { FollowupActions } from "@/components/followup-actions";

export default function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const meta = useMeta();
  const { data: lead, error, reload, setData } = useData<LeadDetail>(`/leads/${id}`);

  if (!lead) return <Loading error={error} />;

  const sentiments = [...lead.calls].reverse().map((c) => c.customer_sentiment).filter((v): v is number => v != null);

  return (
    <>
      <Link href="/leads" className="back"><ArrowLeft size={13} /> Leads</Link>
      <div className="page-head">
        <div>
          <h1>{lead.name} <FlagMark on={lead.flagged} /></h1>
          <div className="facts">
            <span>Status <b>{statusLabel(meta, lead.status)}</b></span>
            <span>Owner <b>{lead.owner_name ?? "Unassigned"}</b></span>
            {lead.phone && <span>Phone <b className="mono">{lead.phone}</b></span>}
            {lead.company && <span>Company <b>{lead.company}</b></span>}
            {lead.source && <span>Source <b>{lead.source}</b></span>}
            <span>Attempts <b className="mono">{lead.attempts}</b></span>
            <span>Added <b>{fmtDateTime(lead.created_at)}</b></span>
          </div>
        </div>
      </div>

      <div className="detail-grid">
        <div className="grid" style={{ gap: 16 }}>
          <section className="panel">
            <div className="panel-head"><h2>Calls</h2><span className="muted mono">{lead.calls.length}</span></div>
            {lead.calls.length === 0 ? <p className="empty-block">No calls on this lead yet.</p> : (
              <ul className="timeline">
                {lead.calls.map((c) => <CallItem key={c.id} c={c} meta={meta} />)}
              </ul>
            )}
          </section>
          <Followups lead={lead} onChanged={reload} />
        </div>

        <div className="grid" style={{ gap: 16 }}>
          <EditLead lead={lead} meta={meta} onSaved={(l) => setData(l)} />
          <section className="panel">
            <h2>Customer sentiment across calls</h2>
            <div className="spark-wrap">
              <Sparkline values={sentiments} width={220} />
              {sentiments.length > 0 && <Sentiment v={sentiments[sentiments.length - 1]} />}
            </div>
          </section>
          {Object.keys(lead.extra).length > 0 && (
            <section className="panel">
              <h2>From the import</h2>
              <dl className="extra">
                {Object.entries(lead.extra).map(([k, v]) => [<dt key={`k${k}`}>{k}</dt>, <dd key={`v${k}`}>{v}</dd>])}
              </dl>
            </section>
          )}
        </div>
      </div>
    </>
  );
}

function CallItem({ c, meta }: { c: Call; meta: Meta | null }) {
  return (
    <li>
      <div className="when">
        <Link href={`/calls/${c.id}`}><b>{fmtDateTime(c.call_at)}</b></Link>
        <span className="muted">{c.rep_name}</span>
        <ModeBadge mode={c.mode} />
        <span>{outcomeLabel(meta, c.outcome)}</span>
        <TempBadge t={c.interest} />
        <FlagMark on={c.flagged} />
        {c.duration_s != null && <span className="mono muted">{fmtDur(c.duration_s)}</span>}
        {c.customer_sentiment != null && <Sentiment v={c.customer_sentiment} />}
      </div>
      {c.summary && <p>{c.summary}</p>}
      {c.next_step && <p><span className="muted">Next step:</span> {c.next_step}</p>}
      {c.no_dialtip_reason && (
        <p className="muted">Not recorded: {meta?.no_dialtip_reasons[c.no_dialtip_reason] ?? c.no_dialtip_reason}</p>
      )}
      {c.coach_note && <div className="coach"><span className="muted">Coach:</span> {c.coach_note}</div>}
    </li>
  );
}

function Followups({ lead, onChanged }: { lead: LeadDetail; onChanged: () => void }) {
  const [adding, setAdding] = useState(false);
  const [due, setDue] = useState(defaultFollowupInput);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const now = Date.now() / 1000;

  const add = async () => {
    setBusy(true);
    setErr(null);
    try {
      await postJSON<Followup>("/followups", { lead_id: lead.id, due_at: fromLocalInput(due), note: note.trim() || null });
      setNote("");
      setAdding(false);
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel flush table-wrap">
      <div className="panel-head" style={{ padding: "12px 14px 0" }}>
        <h2>Follow-ups</h2>
        {!adding && <button className="btn-ghost btn-sm" onClick={() => setAdding(true)}>Add follow-up</button>}
      </div>
      {adding && (
        <div className="row" style={{ padding: "4px 14px 12px", gap: 8 }}>
          <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
          <input placeholder="What to do" value={note} onChange={(e) => setNote(e.target.value)} style={{ flex: "1 1 200px" }} />
          <button className="btn-sm" disabled={busy || !due} onClick={add}>Save</button>
          <button className="btn-ghost btn-sm" onClick={() => setAdding(false)}>Cancel</button>
          {err && <span className="msg-err">{err}</span>}
        </div>
      )}
      <table className="data">
        <thead><tr><th>Due</th><th>Note</th><th>Source</th><th>Status</th><th>Rep</th><th /></tr></thead>
        <tbody>
          {lead.followups.length === 0 && <tr><td colSpan={6} className="empty-row">No follow-ups</td></tr>}
          {lead.followups.map((f) => {
            const late = f.status === "open" && f.due_at < now;
            return (
              <tr key={f.id}>
                <td style={{ whiteSpace: "nowrap" }}>
                  {fmtDateTime(f.due_at)}
                  {late && <div className="txt-bad sub-line">{fmtDue(f.due_at)}</div>}
                </td>
                <td>
                  {f.note ?? <span className="muted">—</span>}
                  {f.reschedules > 0 && (
                    <div className="sub-line">Moved {f.reschedules}×{f.reschedule_reason ? `: ${f.reschedule_reason}` : ""}</div>
                  )}
                </td>
                <td className="muted">{f.source}</td>
                <td>
                  <span className={`badge ${f.status === "open" ? (late ? "bad" : "") : f.status === "done" ? "ok" : ""}`}>
                    {late ? "overdue" : f.status}
                  </span>
                </td>
                <td>{f.rep_name}</td>
                <td><FollowupActions f={f} onChanged={onChanged} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

type EditForm = {
  name: string; phone: string; company: string; email: string; city: string; notes: string;
  owner_id: string; status: string; temperature: string; flagged: boolean;
};

const toForm = (l: LeadDetail): EditForm => ({
  name: l.name ?? "", phone: l.phone ?? "", company: l.company ?? "", email: l.email ?? "", city: l.city ?? "",
  notes: l.notes ?? "", owner_id: l.owner_id != null ? String(l.owner_id) : "", status: l.status,
  temperature: l.temperature ?? "", flagged: !!l.flagged,
});

function EditLead({ lead, meta, onSaved }: { lead: LeadDetail; meta: Meta | null; onSaved: (l: LeadDetail) => void }) {
  const [f, setF] = useState<EditForm>(() => toForm(lead));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => setF(toForm(lead)), [lead]);

  const set = (k: keyof EditForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setF((p) => ({ ...p, [k]: e.target.value }));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const nil = (s: string) => s.trim() || null;
      const l = await patchJSON<LeadDetail>(`/leads/${lead.id}`, {
        name: f.name.trim() || lead.name, phone: nil(f.phone), company: nil(f.company), email: nil(f.email),
        city: nil(f.city), notes: nil(f.notes), owner_id: f.owner_id ? Number(f.owner_id) : null,
        status: f.status, temperature: f.temperature || null, flagged: f.flagged ? 1 : 0,
      });
      onSaved(l);
      setMsg({ ok: true, text: "Saved" });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel">
      <h2>Details</h2>
      <form onSubmit={save} className="stack">
        <label className="field">Name<input value={f.name} onChange={set("name")} /></label>
        <label className="field">Phone<input value={f.phone} onChange={set("phone")} inputMode="tel" /></label>
        <label className="field">Company<input value={f.company} onChange={set("company")} /></label>
        <label className="field">Email<input type="email" value={f.email} onChange={set("email")} /></label>
        <label className="field">City<input value={f.city} onChange={set("city")} /></label>
        <label className="field">
          Owner
          <select value={f.owner_id} onChange={set("owner_id")}>
            <option value="">Unassigned</option>
            {meta?.users.map((u) => <option key={u.id} value={u.id}>{u.name}{u.role === "admin" ? " (admin)" : ""}</option>)}
          </select>
        </label>
        <label className="field">
          Status
          <select value={f.status} onChange={set("status")}>
            {meta && Object.entries(meta.lead_statuses).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="field">
          Temperature
          <select value={f.temperature} onChange={set("temperature")}>
            <option value="">Not set</option>
            <option value="hot">Hot</option>
            <option value="warm">Warm</option>
            <option value="cold">Cold</option>
          </select>
        </label>
        <label className="inline row" style={{ gap: 6, fontSize: 13 }}>
          <input type="checkbox" checked={f.flagged} onChange={(e) => setF((p) => ({ ...p, flagged: e.target.checked }))} />
          Flagged as a chance
        </label>
        <label className="field">Notes<textarea rows={3} value={f.notes} onChange={set("notes")} /></label>
        <div className="actions" style={{ marginTop: 0 }}>
          <button type="submit" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
          {msg && <span className={msg.ok ? "msg-ok" : "msg-err"}>{msg.text}</span>}
        </div>
      </form>
    </section>
  );
}
