"use client";

import Link from "next/link";
import { useState } from "react";
import { ApiError, postJSON, type LeadDetail, type Meta } from "@/lib/api";
import { refreshMeta, repsOf } from "@/lib/hooks";

const EMPTY = { name: "", phone: "", company: "", email: "", city: "", source: "", notes: "", owner_id: "" };

interface Dup { message?: string; lead_id?: number; name?: string }

export function AddLeadForm({ meta, onClose, onAdded }: { meta: Meta | null; onClose: () => void; onAdded: () => void }) {
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [dup, setDup] = useState<Dup | null>(null);
  const [added, setAdded] = useState<LeadDetail | null>(null);

  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setF((p) => ({ ...p, [k]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setDup(null);
    setAdded(null);
    try {
      const body: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(f)) if (v.trim()) body[k] = v.trim();
      if (f.owner_id) body.owner_id = Number(f.owner_id);
      const lead = await postJSON<LeadDetail>("/leads", body);
      setAdded(lead);
      setF(EMPTY);
      onAdded();
      if (body.source) refreshMeta().catch(() => {});
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        try {
          setDup(JSON.parse(String(e.detail)) as Dup);
        } catch {
          setErr(String(e.detail));
        }
      } else setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel" style={{ marginBottom: 16 }}>
      <div className="panel-head"><h2>Add a lead</h2><button className="btn-ghost btn-sm" onClick={onClose}>Close</button></div>
      <form onSubmit={submit}>
        <div className="form">
          <label>Name<input value={f.name} onChange={set("name")} autoFocus /></label>
          <label>Phone<input value={f.phone} onChange={set("phone")} inputMode="tel" /></label>
          <label>Company<input value={f.company} onChange={set("company")} /></label>
          <label>Email<input type="email" value={f.email} onChange={set("email")} /></label>
          <label>City<input value={f.city} onChange={set("city")} /></label>
          <label>
            Source
            <input value={f.source} onChange={set("source")} list="lead-sources" placeholder="e.g. Website, IndiaMART" />
            <datalist id="lead-sources">{meta?.sources.map((s) => <option key={s} value={s} />)}</datalist>
          </label>
          <label>
            Owner
            <select value={f.owner_id} onChange={set("owner_id")}>
              <option value="">Unassigned</option>
              {repsOf(meta).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
          <label className="wide">Notes<textarea rows={2} value={f.notes} onChange={set("notes")} /></label>
        </div>
        <div className="actions">
          <button type="submit" disabled={busy || (!f.name.trim() && !f.phone.trim())}>{busy ? "Adding…" : "Add lead"}</button>
          {added && <span className="msg-ok">Added <Link href={`/leads/${added.id}`}>{added.name}</Link></span>}
          {dup && (
            <span className="msg-err">
              A lead with this phone number exists
              {dup.lead_id != null && <>: <Link href={`/leads/${dup.lead_id}`}>{dup.name ?? `lead #${dup.lead_id}`}</Link></>}
            </span>
          )}
          {err && <span className="msg-err">{err}</span>}
        </div>
      </form>
    </section>
  );
}
