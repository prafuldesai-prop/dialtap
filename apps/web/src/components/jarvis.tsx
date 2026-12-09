import { valence, type Insight, type Read } from "@/lib/api";

export function ReadChips({ read }: { read: Read }) {
  const v = valence(read.emotion);
  return (
    <span className="reads">
      <span className={`chip ${v}`} title={read.cue}>{read.emotion.replace(/_/g, " ")}</span>
      <span className="chip">{read.intent.replace(/_/g, " ")}</span>
      <span className="chip" title="sentiment, -1 to 1">{read.sentiment > 0 ? "+" : ""}{read.sentiment.toFixed(1)}</span>
    </span>
  );
}

export function InsightView({ insight }: { insight: Insight }) {
  return (
    <div className="insight">
      <div>
        <div className="muted" style={{ fontSize: 12 }}>Customer feels · deal {insight.deal_temperature}</div>
        <div className={`mood ${valence(insight.customer_mood)}`}>{insight.customer_mood.replace(/_/g, " ")}</div>
      </div>
      <p style={{ margin: 0 }}>{insight.customer_state}</p>
      {insight.next_best_line && <div className="say"><b>Say next</b>{insight.next_best_line}</div>}
      {insight.buying_signals.length > 0 && <div><h3>Buying signals</h3><ul>{insight.buying_signals.map((s, i) => <li key={i}>{s}</li>)}</ul></div>}
      {insight.objections.length > 0 && <div><h3>Objections</h3><ul>{insight.objections.map((s, i) => <li key={i}>{s}</li>)}</ul></div>}
      {insight.risks.length > 0 && <div><h3>Risks</h3><ul>{insight.risks.map((s, i) => <li key={i}>{s}</li>)}</ul></div>}
      {insight.coaching && <p className="muted" style={{ margin: 0 }}>Tip: {insight.coaching}</p>}
    </div>
  );
}
