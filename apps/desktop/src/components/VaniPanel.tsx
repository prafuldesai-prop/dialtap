import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { BookOpen, Check, Copy, Flag, Lightbulb, Sparkle, ThumbsUp, Warning } from "@phosphor-icons/react";
import type { CallFeed } from "../lib/useLiveCall";
import { label, valence } from "../lib/types";

const TEMPS = ["cold", "cool", "warm", "hot"] as const;

/** Vani's rolling read of the call: next line first, then the customer, signals, objections, coaching. */
export function VaniPanel({ feed, sttOff }: { feed: CallFeed; sttOff: boolean }) {
  const { insight, stats } = feed;
  const provider = stats?.jarvis;
  const talk = insight?.talk ?? stats?.talk;
  useTick(15_000);

  return (
    <aside className="vani" aria-label="Vani insights">
      <div className="vani-head">
        <h2><Sparkle size={16} weight="fill" /> Vani</h2>
        {feed.insightAt && <span className="small muted">Updated {ago(feed.insightAt)}</span>}
      </div>

      {feed.jarvisError && !sttOff && <p className={`note ${provider === "off" ? "" : "warn"}`}><Warning size={15} /> {feed.jarvisError}</p>}

      {!insight ? (
        <div className="panel vani-wait">
          {!sttOff && <><div className="skeleton w60" /><div className="skeleton w90" /><div className="skeleton w75" /></>}
          <p className="vani-note">
            {sttOff ? "Vani reads the call from the live transcript, which is off for this call. The recording is still saved."
              : provider === "off" ? "Vani is off for this call."
              : "The first read comes after a few lines from the customer."}
          </p>
        </div>
      ) : (
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div key={feed.insightAt} style={{ display: "grid", gap: 14 }} initial={{ opacity: 0.35 }} animate={{ opacity: 1 }} transition={{ duration: 0.35 }}>
            <SayNext text={insight.next_best_line} />

            <section className="panel read" aria-label="Customer">
              <div className="read-top">
                <div>
                  <div className="read-k">Customer feels</div>
                  <div className={`mood ${valence(insight.customer_mood)}`}>{label(insight.customer_mood)}</div>
                </div>
                <div className={`temp ${insight.deal_temperature}`} aria-label={`Deal temperature: ${insight.deal_temperature}`}>
                  <div className="read-k">Deal</div>
                  <div className="temp-steps" aria-hidden>
                    {TEMPS.map((t, i) => <span key={t} className={TEMPS.indexOf(insight.deal_temperature) >= i ? "lit" : ""} />)}
                  </div>
                  <span className="temp-label">{insight.deal_temperature}</span>
                </div>
              </div>
              <p className="state-text">{insight.customer_state}</p>
            </section>

            {(insight.buying_signals?.length || insight.objections?.length || insight.risks?.length || insight.answer) ? (
              <section className="panel blocks">
                {insight.answer && (
                  <div className="doc-answer">
                    <span className="k"><BookOpen size={14} /> From the project documents</span>
                    <p>{insight.answer}</p>
                    {insight.sources && insight.sources.length > 0 && (
                      <span className="small muted">{insight.sources.map((x) => `[${x.n}] ${x.document}`).join(", ")}</span>
                    )}
                  </div>
                )}
                <Bullets icon={<ThumbsUp size={14} weight="fill" />} title="Buying signals" items={insight.buying_signals} tone="pos" />
                <Bullets icon={<Warning size={14} weight="fill" />} title="Objections" items={insight.objections} tone="neg" />
                <Bullets icon={<Flag size={14} weight="fill" />} title="Risks" items={insight.risks} tone="neg" />
              </section>
            ) : null}

            {insight.coaching && (
              <div className="coach"><Lightbulb size={16} weight="fill" /><span><strong>Coaching.</strong> {insight.coaching}</span></div>
            )}
          </motion.div>
        </AnimatePresence>
      )}

      {(feed.mood.length >= 2 || (talk && talk.rep_ratio != null)) && (
        <section className="panel metrics" aria-label="Call measures">
          <MoodTrend points={feed.mood} />
          {talk && talk.rep_ratio != null && (
            <div>
              <div className="metric-head"><span>Talk time</span><b>{Math.round(talk.rep_ratio * 100)}% you</b></div>
              <div className="talk-bar" role="img" aria-label={`You ${Math.round(talk.rep_ratio * 100)} percent, customer ${100 - Math.round(talk.rep_ratio * 100)} percent`}>
                <span className="talk-rep" style={{ flexGrow: talk.rep_ratio }} />
                <span className="talk-cust" style={{ flexGrow: 1 - talk.rep_ratio }} />
              </div>
              <div className="legend"><span><i className="talk-rep" />You</span><span><i className="talk-cust" />Customer</span></div>
            </div>
          )}
        </section>
      )}
    </aside>
  );
}

function SayNext({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  if (!text) return null;
  return (
    <section className="say" aria-label="Say next">
      <div className="say-head">
        <span>Say next</span>
        <button className="icon-btn" aria-label={copied ? "Copied" : "Copy suggested line"} title="Copy"
          onClick={() => navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); }).catch(() => {})}>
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
    <div className={`list-block ${tone}`}>
      <h3>{icon} {title}</h3>
      <ul>{items.map((t, i) => <li key={i}>{t}</li>)}</ul>
    </div>
  );
}

/** Customer sentiment per line, -1..1: one 2px line over a dashed neutral midline. */
function MoodTrend({ points }: { points: { t: number; sentiment: number }[] }) {
  if (points.length < 2) return null;
  const W = 300, H = 52, pad = 4;
  const xs = (i: number) => (i / (points.length - 1)) * W;
  const ys = (s: number) => H / 2 - s * (H / 2 - pad);
  const d = points.map((p, i) => `${i ? "L" : "M"}${xs(i).toFixed(1)},${ys(p.sentiment).toFixed(1)}`).join(" ");
  const last = points[points.length - 1].sentiment;
  const word = last > 0.15 ? "Positive" : last < -0.15 ? "Negative" : "Neutral";
  return (
    <div className="trend">
      <div className="metric-head"><span>Customer sentiment</span><b className={last > 0.15 ? "pos-text" : last < -0.15 ? "neg-text" : ""}>{word}</b></div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Customer sentiment over the call, now ${word.toLowerCase()}`}>
        <line x1="0" x2={W} y1={H / 2} y2={H / 2} className="trend-zero" />
        <path d={d} className="trend-line" />
      </svg>
    </div>
  );
}

function useTick(ms: number) {
  const [, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set((n) => n + 1), ms); return () => clearInterval(t); }, [ms]);
}

function ago(t: number) {
  const s = Math.round((Date.now() - t) / 1000);
  return s < 10 ? "just now" : s < 60 ? `${s} s ago` : `${Math.round(s / 60)} min ago`;
}
