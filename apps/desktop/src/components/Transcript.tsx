import { useEffect, useRef } from "react";
import { motion } from "motion/react";
import { Smiley, SmileyMeh, SmileySad, Lightning, SpeakerHigh, ChatsCircle, Ear } from "@phosphor-icons/react";
import { WHO, label, valence, type Line, type Read, type Stream, type Voice } from "../lib/types";

interface Props {
  lines: Line[];
  interim: Partial<Record<Stream, string>>;
  ended: boolean;
  /** False when Vani is off: no per-line read will come. */
  reading?: boolean;
}

/** Time into the call, m:ss. */
const time = (ms: number | null) => {
  if (ms == null) return "";
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export function Transcript({ lines, interim, ended, reading = true }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    const el = box.current;
    // Instant, not smooth: a smooth scroll emits scroll events mid-way that would read as "user scrolled up".
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lines.length, interim.A, interim.B, lines]);

  const pending = (Object.entries(interim) as [Stream, string | undefined][]).filter(([, t]) => t);

  return (
    <div
      className="transcript"
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
      }}
    >
      {lines.length === 0 && pending.length === 0 && (
        <div className="transcript-empty">
          <Ear size={28} />
          <p>{ended ? "No speech was transcribed in this call." : "Listening. Lines appear here as each person speaks."}</p>
        </div>
      )}
      {lines.map((l) => (
        <motion.article
          key={l.id}
          className={`bubble ${l.stream === "A" ? "rep" : "cust"}`}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: "spring", stiffness: 260, damping: 30 }}
        >
          <header>
            <span className="who">{WHO[l.stream]}</span>
            <span className="when mono">{time(l.t_start_ms)}</span>
          </header>
          <p>{l.text}</p>
          <ReadChips read={l.read} voice={l.voice} reading={reading} />
        </motion.article>
      ))}
      {pending.map(([s, text]) => (
        <article key={`interim-${s}`} className={`bubble interim ${s === "A" ? "rep" : "cust"}`} aria-live="polite">
          <header><span className="who">{WHO[s]}</span></header>
          <p>{text}</p>
        </article>
      ))}
    </div>
  );
}

function ReadChips({ read, voice, reading }: { read?: Read; voice?: Voice; reading: boolean }) {
  if (!read) return reading ? <div className="chips"><span className="chip ghost">Reading</span></div> : null;
  const v = valence(read.emotion);
  const Icon = v === "pos" ? Smiley : v === "neg" ? SmileySad : SmileyMeh;
  return (
    <div className="chips">
      <span className={`chip ${v}`} title={read.cue}>
        <Icon size={14} weight="fill" /> {label(read.emotion)}
      </span>
      <span className="chip">{label(read.intent)}</span>
      {voice?.wpm != null && voice.wpm > 190 && <span className="chip"><Lightning size={13} /> fast</span>}
      {voice?.level_dbfs != null && voice.level_dbfs > -18 && <span className="chip"><SpeakerHigh size={13} /> loud</span>}
      {voice?.overlap && <span className="chip"><ChatsCircle size={13} /> talked over</span>}
    </div>
  );
}
