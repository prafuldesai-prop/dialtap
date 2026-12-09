"use client";

import { useState } from "react";
import { postForm, type ImportPreview, type ImportResult, type Meta } from "@/lib/api";
import { refreshMeta, repsOf } from "@/lib/hooks";

const FIELDS: [string, string][] = [
  ["name", "Name"],
  ["phone", "Phone"],
  ["company", "Company"],
  ["email", "Email"],
  ["city", "City"],
  ["notes", "Notes"],
  ["source", "Source column"],
];

type Assign = "none" | "one" | "split";

export function LeadImport({ meta, onClose, onImported }: { meta: Meta | null; onClose: () => void; onImported: () => void }) {
  const reps = repsOf(meta);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [source, setSource] = useState("");
  const [assign, setAssign] = useState<Assign>("none");
  const [owner, setOwner] = useState("");
  const [split, setSplit] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  const pick = async (f: File | null) => {
    setFile(f);
    setPreview(null);
    setResult(null);
    setErr(null);
    if (!f) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", f);
      const p = await postForm<ImportPreview>("/leads/import/preview", fd);
      setPreview(p);
      const m: Record<string, string> = {};
      for (const [k] of FIELDS) m[k] = p.mapping[k] ?? "";
      setMapping(m);
      setSource((s) => s || f.name.replace(/\.[^.]+$/, ""));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const canImport = !!preview && !!(mapping.name || mapping.phone)
    && (assign !== "one" || !!owner) && (assign !== "split" || split.size >= 1);

  const doImport = async () => {
    if (!file || !preview) return;
    setBusy(true);
    setErr(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const m: Record<string, string | null> = {};
      for (const [k] of FIELDS) m[k] = mapping[k] || null;
      fd.append("mapping", JSON.stringify(m));
      fd.append("source", source.trim());
      fd.append("owner_id", assign === "one" ? owner : "");
      fd.append("round_robin", assign === "split" ? [...split].join(",") : "");
      const r = await postForm<ImportResult>("/leads/import", fd);
      setResult(r);
      setPreview(null);
      setFile(null);
      onImported();
      refreshMeta().catch(() => {});
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel" style={{ marginBottom: 16 }}>
      <div className="panel-head"><h2>Import leads</h2><button className="btn-ghost btn-sm" onClick={onClose}>Close</button></div>

      {result && (
        <p className="msg-ok">
          Imported: <b className="mono">{result.added}</b> added · <span className="mono">{result.duplicates}</span> duplicates skipped
          (phone already exists) · <span className="mono">{result.skipped}</span> empty rows skipped
        </p>
      )}

      <div className="row">
        <input type="file" accept=".csv,.xlsx,.xlsm,.txt" key={result ? "done" : "pick"}
          onChange={(e) => pick(e.target.files?.[0] ?? null)} />
        {busy && <span className="muted">Working…</span>}
      </div>
      {err && <p className="msg-err">{err}</p>}

      {preview && (
        <>
          <p className="muted" style={{ margin: "12px 0 6px" }}>
            {preview.total} row{preview.total === 1 ? "" : "s"} in {file?.name}. First {preview.rows.length} shown.
            Columns you do not map are kept as extra details on each lead.
          </p>
          <div className="table-wrap" style={{ border: "1px solid var(--line)", borderRadius: 8, marginBottom: 12 }}>
            <table className="data">
              <thead><tr>{preview.headers.map((h) => <th key={h}>{h}</th>)}</tr></thead>
              <tbody>
                {preview.rows.map((r, i) => (
                  <tr key={i}>{preview.headers.map((h, j) => <td key={h}>{r[j]}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>

          <h2>Match the columns</h2>
          <div className="form">
            {FIELDS.map(([k, label]) => (
              <label key={k}>
                {label}
                <select value={mapping[k] ?? ""} onChange={(e) => setMapping((m) => ({ ...m, [k]: e.target.value }))}>
                  <option value="">Not in this file</option>
                  {preview.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                </select>
              </label>
            ))}
            <label>
              Source for these leads
              <input value={source} onChange={(e) => setSource(e.target.value)} placeholder="e.g. Expo Dec 2026" />
            </label>
          </div>
          {!mapping.name && !mapping.phone && <p className="msg-err">Map at least the name or the phone column.</p>}

          <h2 style={{ marginTop: 16 }}>Assign</h2>
          <div className="stack">
            <label className="inline row"><input type="radio" checked={assign === "none"} onChange={() => setAssign("none")} /> Leave unassigned</label>
            <label className="inline row">
              <input type="radio" checked={assign === "one"} onChange={() => setAssign("one")} /> All to one rep
              <select value={owner} onChange={(e) => { setOwner(e.target.value); setAssign("one"); }}>
                <option value="">Pick a rep</option>
                {reps.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </label>
            <div className="row">
              <label className="inline row"><input type="radio" checked={assign === "split"} onChange={() => setAssign("split")} /> Split evenly between</label>
              {reps.map((r) => (
                <label key={r.id} className="inline row" style={{ gap: 4 }}>
                  <input type="checkbox" checked={split.has(r.id)} onChange={() => {
                    setAssign("split");
                    setSplit((s) => {
                      const n = new Set(s);
                      if (n.has(r.id)) n.delete(r.id);
                      else n.add(r.id);
                      return n;
                    });
                  }} />
                  {r.name}
                </label>
              ))}
              {reps.length === 0 && <span className="muted">No reps yet</span>}
            </div>
          </div>

          <div className="actions">
            <button onClick={doImport} disabled={busy || !canImport}>
              {busy ? "Importing…" : `Import ${preview.total} row${preview.total === 1 ? "" : "s"}`}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
