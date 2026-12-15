import { useEffect, useMemo, useState } from "react";
import { MagnifyingGlass, Plus } from "@phosphor-icons/react";
import { api, ApiError, type Lead } from "../lib/api";
import { hoursRank, leadHours, useHours, useNow } from "../lib/useHours";
import { HoursBadge } from "./HoursBadge";

interface Props {
  value: Lead | null;
  onChange: (lead: Lead | null) => void;
  /** Leads to offer before the rep types anything (e.g. the one they just dialled). */
  suggestions?: Lead[];
}

/** Pick which lead a call was with: search your leads, or add a new one (unknown caller). */
export function LeadPicker({ value, onChange, suggestions = [] }: Props) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Lead[]>([]);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const hours = useHours();
  const now = useNow();

  // Leads whose calling hours are open come first; the API order (most recent) breaks ties.
  const list = useMemo(() => {
    const src = q.trim() ? results : suggestions;
    return src
      .map((l, i) => ({ l, h: leadHours(l, hours, now), i }))
      .sort((a, b) => hoursRank(a.h, now) - hoursRank(b.h, now) || a.i - b.i);
  }, [q, results, suggestions, hours, now]);

  useEffect(() => {
    if (!q.trim()) { setResults([]); return; }
    const t = setTimeout(() => {
      api<{ leads: Lead[] }>(`/leads?limit=8&q=${encodeURIComponent(q.trim())}`)
        .then((r) => setResults(r.leads)).catch(() => setResults([]));
    }, 200);
    return () => clearTimeout(t);
  }, [q]);

  const add = async () => {
    setError(null);
    try {
      const lead = await api<Lead>("/leads", { body: { name, phone } });
      onChange(lead);
      setAdding(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        try {
          const d = JSON.parse(e.message);
          const lead = await api<Lead>(`/leads/${d.lead_id}`);
          onChange(lead);
          setAdding(false);
          return;
        } catch {
          setError("This number belongs to a lead of another rep.");
          return;
        }
      }
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  if (value) {
    const h = leadHours(value, hours, now);
    return (
      <div className="picked">
        <span className="avatar" aria-hidden>{value.name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("")}</span>
        <div className="truncate">
          <strong>{value.name}</strong>
          <div className="small muted truncate">{[value.company, value.phone].filter(Boolean).join(", ") || "No company or phone"}</div>
        </div>
        <HoursBadge h={h} />
        <button className="btn ghost sm" onClick={() => onChange(null)}>Change</button>
      </div>
    );
  }

  return (
    <div className="picker">
      {!adding ? (
        <>
          <label className="search">
            <MagnifyingGlass size={16} />
            <input autoFocus placeholder="Search your leads by name, company or phone" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <ul className="pick-list">
            {list.map(({ l, h }) => (
              <li key={l.id}>
                <button onClick={() => onChange(l)}>
                  <strong>{l.name}</strong>
                  <span className="muted small truncate">{[l.company, l.phone].filter(Boolean).join(", ")}</span>
                  <HoursBadge h={h} />
                </button>
              </li>
            ))}
            {q.trim() && results.length === 0 && <li className="empty-row">No lead matches "{q}".</li>}
          </ul>
          <button className="btn ghost sm" style={{ justifySelf: "start" }} onClick={() => { setAdding(true); setPhone(/\d{5,}/.test(q) ? q : ""); setName(/\d{5,}/.test(q) ? "" : q); }}>
            <Plus size={14} /> New lead (unknown caller)
          </button>
        </>
      ) : (
        <div className="add-lead">
          <label className="field"><span>Name</span><input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="field"><span>Phone</span><input value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
          {error && <p className="error">{error}</p>}
          <div className="row">
            <button className="btn primary sm" disabled={!name.trim() && !phone.trim()} onClick={add}>Add lead</button>
            <button className="btn ghost sm" onClick={() => setAdding(false)}>Back</button>
          </div>
        </div>
      )}
    </div>
  );
}
