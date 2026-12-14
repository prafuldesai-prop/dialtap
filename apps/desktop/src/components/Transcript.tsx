import { useEffect, useRef } from "react";
import { motion } from "motion/react";
import { ChatsCircle, Ear, Lightning, MicrophoneSlash, Smiley, SmileyMeh, SmileySad, SpeakerHigh } from "@phosphor-icons/react";
import { label, valence, type Line, type Read, type Stream, type Voice } from "../lib/types";

interface Props {
  lines: Line[];
  interim: Partial<Record<Stream, string>>;
  ended: boolean;
  /** False when Vani is off: no per-line read will come. */
  reading?: boolean;
  /** Live transcription is off for this call (recording only). */
  sttOff?: boolean;
}

const WHO: Record<Stream, string> = { A: "You", B: "Customer" };

/** Time into the call, m:ss. */
const time = (ms: number | null) => {
  if (ms == null) return "";
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export function Transcript({ lines, interim, ended, reading = true, sttOff }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    const el = box.current;
    // Instant, not smooth: a smooth scroll emits scroll events mid-way that would read as "user scrolled up".
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lines.length, interim.A, interim.B, lines]);

  const pending = (Object.entries(interim) as [Stream, string | undefined][]).filter(([, t]) => t);

  return (
    <section
      className="transcript"
      aria-label="Live transcript"
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
      }}
    >
      {lines.length === 0 && pending.length === 0 && (
        <div className="transcript-empty">
          {sttOff ? <MicrophoneSlash size={30} /> : <Ear size={30} />}
          <p>{sttOff
            ? ended ? "No live transcript for this call. The recording of both voices is saved with the call." : "No live transcript for this call. Both voices are still being recorded and will be saved with the call."
            : ended ? "No speech was transcribed in this call." : "Listening. Each line appears here as you or the customer speaks."}</p>
        </div>
      )}
      {lines.map((l) => (
        <motion.article
          key={l.id}
          className={`line ${l.stream === "A" ? "rep" : "cust"}`}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: "spring", stiffness: 280, damping: 32 }}
        >
          <div className="line-meta">
            <span className="line-who">{WHO[l.stream]}</span>
            <span className="line-when">{time(l.t_start_ms)}</span>
          </div>
          <div>
            <p className="line-text">{l.text}</p>
            {l.stream === "B" && <ReadChips read={l.read} voice={l.voice} reading={reading} />}
            {l.stream === "A" && l.voice?.overlap && <div className="chips"><span className="chip"><ChatsCircle size={13} /> Talked over</span></div>}
          </div>
        </motion.article>
      ))}
      {pending.map(([s, text]) => (
        <article key={`interim-${s}`} className={`line interim ${s === "A" ? "rep" : "cust"}`} aria-live="polite">
          <div className="line-meta"><span className="line-who">{WHO[s]}</span></div>
          <p className="line-text">{text}</p>
        </article>
      ))}
    </section>
  );
}

function ReadChips({ read, voice, reading }: { read?: Read; voice?: Voice; reading: boolean }) {
  if (!read) return reading ? <div className="chips"><span className="chip ghost">Reading</span></div> : null;
  const v = valence(read.emotion);
  const Icon = v === "pos" ? Smiley : v === "neg" ? SmileySad : SmileyMeh;
  return (
    <div className="chips">
      <span className={`chip ${v}`} title={read.cue}><Icon size={13} weight="fill" /> {label(read.emotion)}</span>
      <span className="chip">{label(read.intent)}</span>
      {voice?.wpm != null && voice.wpm > 190 && <span className="chip"><Lightning size={12} /> Fast</span>}
      {voice?.level_dbfs != null && voice.level_dbfs > -18 && <span className="chip"><SpeakerHigh size={12} /> Loud</span>}
      {voice?.overlap && <span className="chip"><ChatsCircle size={12} /> Talked over</span>}
    </div>
  );
}
