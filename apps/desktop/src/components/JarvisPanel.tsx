import { useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Copy, Check, Flag, Lightbulb, Sparkle, ThumbsUp, Warning, BookOpen } from "@phosphor-icons/react";
import type { CallFeed } from "../lib/useLiveCall";
import { label, valence } from "../lib/types";

const TEMPS = ["cold", "cool", "warm", "hot"] as const;

export function JarvisPanel({ feed }: { feed: CallFeed }) {
  const { insight, stats } = feed;
  const provider = stats?.jarvis;
  const talk = insight?.talk ?? stats?.talk;

  return (
    <aside className="jarvis" aria-label="Vani">
      <div className="jarvis-head">
        <Sparkle size={18} weight="fill" />
        <h2>Vani</h2>
        {feed.insightAt && <span className="muted small">updated {ago(feed.insightAt)}</span>}
      </div>

      {feed.jarvisError ? <div className={`notice ${provider === "off" ? "" : "bad"}`}>{feed.jarvisError}</div>
        : provider === "off" && <div className="notice">Vani is off for this call.</div>}

      {!insight ? (
        <div className="jarvis-wait">
          <div className="skeleton w60" />
          <div className="skeleton w90" />
          <div className="skeleton w75" />
          <p className="muted small">The first read comes after a few lines from the customer.</p>
        </div>
      ) : (
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={feed.insightAt}
            className="jarvis-body"
            initial={{ opacity: 0.4 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.35 }}
          >
            <section className="read">
              <div className={`mood ${valence(insight.customer_mood)}`}>
                <span className="muted small">Customer feels</span>
                <strong>{label(insight.customer_mood)}</strong>
              </div>
              <div className="temp" aria-label={`Deal temperature: ${insight.deal_temperature}`}>
                <span className="muted small">Deal</span>
                <div className="temp-steps">
                  {TEMPS.map((t, i) => (
                    <span key={t} className={TEMPS.indexOf(insight.deal_temperature) >= i ? "lit" : ""} />
                  ))}
                </div>
                <span className="temp-label">{insight.deal_temperature}</span>
              </div>
            </section>

            <p className="state">{insight.customer_state}</p>

            <SayNext text={insight.next_best_line} />

            {insight.answer && (
              <div className="doc-answer">
                <span className="muted small"><BookOpen size={14} /> From the project documents</span>
                <p>{insight.answer}</p>
                {insight.sources && insight.sources.length > 0 && (
                  <span className="muted small">{insight.sources.map((x) => `[${x.n}] ${x.document}`).join("  ")}</span>
                )}
              </div>
            )}

            <Bullets icon={<ThumbsUp size={15} />} title="Buying signals" items={insight.buying_signals} tone="pos" />
            <Bullets icon={<Warning size={15} />} title="Objections" items={insight.objections} tone="neg" />
            <Bullets icon={<Flag size={15} />} title="Risks" items={insight.risks} tone="neg" />

            {insight.coaching && (
              <div className="coach">
                <Lightbulb size={16} />
                <span>{insight.coaching}</span>
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      )}

      <MoodTrend points={feed.mood} />

      {talk && talk.rep_ratio != null && (
        <section className="talk" aria-label="Talk ratio">
          <div className="talk-head">
            <span className="muted small">Talk time</span>
            <span className="small mono">You {Math.round(talk.rep_ratio * 100)}% / Customer {100 - Math.round(talk.rep_ratio * 100)}%</span>
          </div>
          <div className="talk-bar">
            <span style={{ flexGrow: talk.rep_ratio }} className="talk-rep" />
            <span style={{ flexGrow: 1 - talk.rep_ratio }} className="talk-cust" />
          </div>
        </section>
      )}
    </aside>
  );
}

function SayNext({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  if (!text) return null;
  return (
    <section className="say-next">
      <div className="say-head">
        <span className="small">Say next</span>
        <button
          className="icon-btn"
          aria-label="Copy suggested line"
          onClick={() => {
            navigator.clipboard?.writeText(text).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            }).catch(() => {});
          }}
        >
          {copied ? <Check size={15} /> : <Copy size={15} />}
        </button>
      </div>
      <p>{text}</p>
    </section>
  );
}

function Bullets({ icon, title, items, tone }: { icon: ReactNode; title: string; items: string[]; tone: "pos" | "neg" }) {
  if (!items?.length) return null;
  return (
    <section className={`bullets ${tone}`}>
      <h3>{icon} {title}</h3>
      <ul>{items.map((t, i) => <li key={i}>{t}</li>)}</ul>
    </section>
  );
}

/** Customer sentiment per utterance, -1..1, as a small line chart. */
function MoodTrend({ points }: { points: { t: number; sentiment: number }[] }) {
  if (points.length < 2) return null;
  const W = 300, H = 56, pad = 4;
  const xs = (i: number) => pad + (i / (points.length - 1)) * (W - pad * 2);
  const ys = (s: number) => H / 2 - s * (H / 2 - pad);
  const d = points.map((p, i) => `${i ? "L" : "M"}${xs(i).toFixed(1)},${ys(p.sentiment).toFixed(1)}`).join(" ");
  const last = points[points.length - 1].sentiment;
  return (
    <section className="trend" aria-label="Customer sentiment trend">
      <div className="talk-head">
        <span className="muted small">Customer sentiment</span>
        <span className={`small mono ${last > 0.15 ? "pos-text" : last < -0.15 ? "neg-text" : ""}`}>
          {last > 0 ? "+" : ""}{last.toFixed(2)}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Sentiment over the call">
        <line x1="0" x2={W} y1={H / 2} y2={H / 2} className="trend-zero" />
        <path d={d} className="trend-line" />
      </svg>
    </section>
  );
}

function ago(t: number) {
  const s = Math.round((Date.now() - t) / 1000);
  return s < 5 ? "just now" : s < 60 ? `${s}s ago` : `${Math.round(s / 60)}m ago`;
}
