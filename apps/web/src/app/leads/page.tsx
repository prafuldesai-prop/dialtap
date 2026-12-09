"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { MagnifyingGlass, Plus, UploadSimple } from "@phosphor-icons/react";
import { postJSON, type LeadList } from "@/lib/api";
import { fmtDateTime, fmtDue } from "@/lib/format";
import { repsOf, statusLabel, useData, useMeta } from "@/lib/hooks";
import { FlagMark, Loading, TempBadge, UserSelect } from "@/components/ui";
import { AddLeadForm } from "@/components/lead-add";
import { LeadImport } from "@/components/lead-import";

export default function LeadsPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Leads />
    </Suspense>
  );
}

function Leads() {
  const params = useSearchParams();
  const router = useRouter();
  const meta = useMeta();
  const reps = repsOf(meta);

  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState(params.get("status") ?? "");
  const [owner, setOwner] = useState(params.get("unassigned") ? "none" : "");
  const [source, setSource] = useState("");
  const [temp, setTemp] = useState("");
  const [flagged, setFlagged] = useState(false);
  const [panel, setPanel] = useState<"none" | "add" | "import">("none");
  const [selected, setSelected] = useState<Set<number>>(new Set());

  useEffect(() => {
    const t = setTimeout(() => setQ(qInput.trim()), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  const path = useMemo(() => {
    const p = new URLSearchParams({ limit: "1000" });
    if (q) p.set("q", q);
    if (status) p.set("status", status);
    if (owner === "none") p.set("unassigned", "true");
    else if (owner) p.set("owner_id", owner);
    if (source) p.set("source", source);
    if (temp) p.set("temperature", temp);
    if (flagged) p.set("flagged", "true");
    return `/leads?${p}`;
  }, [q, status, owner, source, temp, flagged]);

  const { data, error, reload } = useData<LeadList>(path);
  useEffect(() => setSelected(new Set()), [path]);

  const leads = data?.leads ?? [];
  const allOn = leads.length > 0 && leads.every((l) => selected.has(l.id));
  const toggle = (id: number) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Leads</h1>
          <p className="sub">{data ? `${data.total} lead${data.total === 1 ? "" : "s"}${data.total > leads.length ? `, showing ${leads.length}` : ""}` : " "}</p>
        </div>
        <div className="row">
          <button className={panel === "add" ? "btn-ghost" : undefined} onClick={() => setPanel(panel === "add" ? "none" : "add")}>
            <Plus size={14} /> Add lead
          </button>
          <button className="btn-ghost" onClick={() => setPanel(panel === "import" ? "none" : "import")}>
            <UploadSimple size={14} /> Import
          </button>
        </div>
      </div>

      {panel === "add" && (
        <AddLeadForm meta={meta} onClose={() => setPanel("none")} onAdded={() => { reload(); }} />
      )}
      {panel === "import" && (
        <LeadImport meta={meta} onClose={() => setPanel("none")} onImported={() => reload()} />
      )}

      <div className="toolbar">
        <div className="search grow">
          <MagnifyingGlass size={14} />
          <input placeholder="Search name, company, phone, city" value={qInput} onChange={(e) => setQInput(e.target.value)} />
        </div>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">Any status</option>
          {meta && Object.entries(meta.lead_statuses).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <UserSelect users={meta?.users ?? []} value={owner} onChange={setOwner} empty="Any owner"
          extra={<option value="none">Unassigned</option>} />
        <select value={source} onChange={(e) => setSource(e.target.value)} aria-label="Source">
          <option value="">Any source</option>
          {meta?.sources.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select value={temp} onChange={(e) => setTemp(e.target.value)} aria-label="Temperature">
          <option value="">Any temperature</option>
          <option value="hot">Hot</option>
          <option value="warm">Warm</option>
          <option value="cold">Cold</option>
        </select>
        <label className="inline"><input type="checkbox" checked={flagged} onChange={(e) => setFlagged(e.target.checked)} /> Flagged</label>
      </div>

      {selected.size > 0 && (
        <AssignBar ids={[...selected]} reps={reps} onDone={() => { setSelected(new Set()); reload(); }}
          onClear={() => setSelected(new Set())} />
      )}

      {!data ? <Loading error={error} /> : (
        <section className="panel flush table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th className="check">
                  <input type="checkbox" checked={allOn} aria-label="Select all"
                    onChange={() => setSelected(allOn ? new Set() : new Set(leads.map((l) => l.id)))} />
                </th>
                <th>Name</th><th>Company</th><th>Phone</th><th>City</th><th>Owner</th><th>Status</th>
                <th>Temp.</th><th className="num">Attempts</th><th>Last contact</th><th>Next follow-up</th><th className="num">Calls</th>
              </tr>
            </thead>
            <tbody>
              {leads.length === 0 && (
                <tr><td colSpan={12} className="empty-row">
                  {q || status || owner || source || temp || flagged ? "No leads match these filters" : "No leads yet. Add one or import a list."}
                </td></tr>
              )}
              {leads.map((l) => {
                const late = l.next_followup_at != null && l.next_followup_at < Date.now() / 1000;
                return (
                  <tr key={l.id} className={`click ${selected.has(l.id) ? "selected" : ""}`}
                    onClick={() => router.push(`/leads/${l.id}`)}>
                    <td className="check" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={selected.has(l.id)} onChange={() => toggle(l.id)} aria-label={`Select ${l.name}`} />
                    </td>
                    <td>
                      <Link href={`/leads/${l.id}`} className="plain" onClick={(e) => e.stopPropagation()}>{l.name}</Link>{" "}
                      <FlagMark on={l.flagged} />
                    </td>
                    <td>{l.company ?? <span className="muted">—</span>}</td>
                    <td className="mono">{l.phone ?? "—"}</td>
                    <td>{l.city ?? <span className="muted">—</span>}</td>
                    <td>{l.owner_name ?? <span className="txt-warn">Unassigned</span>}</td>
                    <td>{statusLabel(meta, l.status)}</td>
                    <td><TempBadge t={l.temperature} /></td>
                    <td className="num">{l.attempts}</td>
                    <td className="muted" style={{ whiteSpace: "nowrap" }}>{l.last_contact_at ? fmtDateTime(l.last_contact_at) : "—"}</td>
                    <td style={{ whiteSpace: "nowrap" }} className={late ? "txt-bad" : undefined}
                      title={l.next_followup_at ? fmtDateTime(l.next_followup_at) : undefined}>
                      {l.next_followup_at ? (late ? fmtDue(l.next_followup_at) : fmtDateTime(l.next_followup_at)) : <span className="muted">—</span>}
                    </td>
                    <td className="num">{l.call_count}</td>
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

function AssignBar({ ids, reps, onDone, onClear }: {
  ids: number[];
  reps: { id: number; name: string }[];
  onDone: () => void;
  onClear: () => void;
}) {
  const [owner, setOwner] = useState("");
  const [split, setSplit] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const go = async (body: Record<string, unknown>) => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await postJSON<{ assigned: number }>("/leads/assign", { lead_ids: ids, ...body });
      setMsg(`Assigned ${r.assigned}`);
      onDone();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="selection-bar">
      <b>{ids.length} selected</b>
      <span className="muted">Assign to</span>
      <select value={owner} onChange={(e) => setOwner(e.target.value)}>
        <option value="">Pick a rep</option>
        {reps.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
      </select>
      <button className="btn-sm" disabled={busy || !owner} onClick={() => go({ owner_id: Number(owner) })}>Assign</button>
      <span className="muted" style={{ marginLeft: 8 }}>or split evenly between</span>
      {reps.map((r) => (
        <label key={r.id} className="inline row" style={{ gap: 4 }}>
          <input type="checkbox" checked={split.has(r.id)} onChange={() => setSplit((s) => {
            const n = new Set(s);
            if (n.has(r.id)) n.delete(r.id);
            else n.add(r.id);
            return n;
          })} />
          {r.name}
        </label>
      ))}
      <button className="btn-sm" disabled={busy || split.size < 2} onClick={() => go({ round_robin: [...split] })}>Split</button>
      <button className="btn-ghost btn-sm" onClick={onClear}>Clear</button>
      {msg && <span className="muted">{msg}</span>}
    </div>
  );
}
