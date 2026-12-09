"use client";

import Link from "next/link";
import { use, useEffect, useState } from "react";
import { ArrowLeft } from "@phosphor-icons/react";
import { InsightView, ReadChips } from "@/components/jarvis";
import { FlagMark, Loading, ModeBadge, Sentiment, TempBadge } from "@/components/ui";
import { SPEAKER, audioUrl, patchJSON, type Call, type CallAI, type CallDetail, type Insight, type Meta } from "@/lib/api";
import { fmtDateTime, fmtDur } from "@/lib/format";
import { outcomeLabel, useData, useMeta } from "@/lib/hooks";

export default function CallPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const meta = useMeta();
  const { data: call, error, setData } = useData<CallDetail>(`/calls/${id}`);

  if (!call) return <Loading error={error} />;

  return (
    <>
      <Link href="/calls" className="back"><ArrowLeft size={13} /> Calls</Link>
      <div className="page-head">
        <div>
          <h1>
            <Link href={`/leads/${call.lead_id}`} className="plain">{call.lead_name}</Link>{" "}
            <FlagMark on={call.flagged} />
          </h1>
          <div className="facts">
            {call.lead_company && <span><b>{call.lead_company}</b></span>}
            {call.lead_phone && <span className="mono">{call.lead_phone}</span>}
            <span>Rep <b>{call.rep_name}</b></span>
            <span>When <b>{fmtDateTime(call.call_at)}</b></span>
            <span>Duration <b className="mono">{fmtDur(call.duration_s)}</b></span>
            <span>Outcome <b>{outcomeLabel(meta, call.outcome)}</b></span>
            <span>Interest <TempBadge t={call.interest} /></span>
            <span><ModeBadge mode={call.mode} /> <span className="muted">{call.direction}</span></span>
            <span>Sentiment <Sentiment v={call.customer_sentiment} /></span>
          </div>
        </div>
      </div>

      <div className="detail-grid">
        <div className="grid" style={{ gap: 16 }}>
          <section className="panel">
            <h2>Summary</h2>
            {call.summary ? <p style={{ marginTop: 0 }}>{call.summary}</p> : <p className="muted" style={{ marginTop: 0 }}>No summary written.</p>}
            {call.next_step && <p style={{ marginBottom: 0 }}><span className="muted">Next step:</span> {call.next_step}</p>}
          </section>
          {call.run_id ? <Recording call={call} /> : (
            <section className="panel">
              <h2>Not recorded</h2>
              <p className="muted" style={{ margin: 0 }}>
                Logged by hand.{" "}
                {call.no_dialtip_reason
                  ? `Reason: ${meta?.no_dialtip_reasons[call.no_dialtip_reason] ?? call.no_dialtip_reason}.`
                  : "No reason given (the call did not connect)."}
              </p>
            </section>
          )}
        </div>

        <div className="grid" style={{ gap: 16 }}>
          <CoachNote call={call} onSaved={(c) => setData({ ...call, coach_note: c.coach_note, coach_note_at: c.coach_note_at })} />
          {call.ai && <AiRead ai={call.ai} meta={meta} />}
          {call.insight && (
            <section className="panel">
              <h2>Jarvis, last read</h2>
              <InsightView insight={normInsight(call.insight)} />
            </section>
          )}
        </div>
      </div>
    </>
  );
}

const normInsight = (i: Insight): Insight => ({
  ...i,
  buying_signals: i.buying_signals ?? [],
  objections: i.objections ?? [],
  risks: i.risks ?? [],
  customer_mood: i.customer_mood ?? "",
  customer_state: i.customer_state ?? "",
});

function Recording({ call }: { call: CallDetail }) {
  const [audioErr, setAudioErr] = useState(false);
  const [src, setSrc] = useState("");
  useEffect(() => setSrc(call.run_id ? audioUrl(call.run_id) : ""), [call.run_id]);
  const lines = call.transcript ?? [];
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Recording</h2>
        <span className="muted" style={{ fontSize: 12 }}>Left channel = rep, right = customer</span>
      </div>
      {audioErr ? (
        <p className="muted">No recording on the server for this call.</p>
      ) : src ? (
        <audio controls preload="metadata" src={src} onError={() => setAudioErr(true)} />
      ) : null}
      <h2 style={{ marginTop: 8 }}>Transcript <span className="muted mono">{lines.length}</span></h2>
      <div className="transcript" style={{ height: "auto", maxHeight: "65vh", minHeight: 0 }}>
        {lines.length === 0 && <p className="empty">No transcript stored.</p>}
        {lines.map((l, i) => (
          <div key={l.id ?? i} className={`line ${l.stream}`}>
            <span className="who">{SPEAKER[l.stream]}</span>
            <span>{l.text}</span>
            <span className="meta">{clock(l.t_start_ms ?? l.received_ms, lines[0]?.t_start_ms ?? lines[0]?.received_ms)}</span>
            {l.read && <ReadChips read={l.read} />}
          </div>
        ))}
      </div>
    </section>
  );
}

/** Offset from the first line, m:ss. */
function clock(ms: number | null, startMs: number | null | undefined): string {
  if (ms == null || startMs == null) return "";
  return fmtDur(Math.max(0, (ms - startMs) / 1000));
}

function AiRead({ ai, meta }: { ai: CallAI; meta: Meta | null }) {
  return (
    <section className="panel">
      <h2>AI read</h2>
      <div className="stack" style={{ gap: 8, fontSize: 13 }}>
        {ai.summary && <p style={{ margin: 0 }}>{ai.summary}</p>}
        <div className="row" style={{ gap: 8 }}>
          {ai.outcome && <span className="badge">{outcomeLabel(meta, ai.outcome)}</span>}
          {ai.interest && <TempBadge t={ai.interest} />}
          {ai.chance && <span className="badge ok">chance</span>}
        </div>
        {ai.next_step && <p style={{ margin: 0 }}><span className="muted">Next step:</span> {ai.next_step}</p>}
        {ai.followup_at && (
          <p style={{ margin: 0 }}>
            <span className="muted">Suggested follow-up:</span> {ai.followup_at.replace("T", " ")}
            {ai.followup_reason ? ` (${ai.followup_reason})` : ""}
          </p>
        )}
        {!!ai.buying_signals?.length && (
          <div className="insight"><h3>Buying signals</h3><ul>{ai.buying_signals.map((s, i) => <li key={i}>{s}</li>)}</ul></div>
        )}
        {!!ai.objections?.length && (
          <div className="insight"><h3>Objections</h3><ul>{ai.objections.map((s, i) => <li key={i}>{s}</li>)}</ul></div>
        )}
        {ai.note && <p className="muted" style={{ margin: 0 }}>{ai.note}</p>}
      </div>
    </section>
  );
}

function CoachNote({ call, onSaved }: { call: Call; onSaved: (c: Call) => void }) {
  const [note, setNote] = useState(call.coach_note ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = note.trim() !== (call.coach_note ?? "");

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const c = await patchJSON<Call>(`/calls/${call.id}`, { coach_note: note });
      onSaved(c);
      setMsg({ ok: true, text: "Saved" });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Coaching note</h2>
        {call.coach_note_at && <span className="muted" style={{ fontSize: 12 }}>{fmtDateTime(call.coach_note_at)}</span>}
      </div>
      <textarea rows={4} style={{ width: "100%" }} value={note} onChange={(e) => setNote(e.target.value)}
        placeholder="What went well, what to try next time" />
      <div className="actions" style={{ marginTop: 8 }}>
        <button onClick={save} disabled={busy || !dirty}>{busy ? "Saving…" : "Save note"}</button>
        {msg && <span className={msg.ok ? "msg-ok" : "msg-err"}>{msg.text}</span>}
      </div>
    </section>
  );
}
