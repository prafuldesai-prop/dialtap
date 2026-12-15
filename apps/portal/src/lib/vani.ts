import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { createAdminClient } from "./supabase/server";

/**
 * Vani: the in-call agent. Stateless: the desktop app sends the transcript it holds and gets a read back.
 * Speaker separation is physical (rep mic / customer audio), so every line already knows who said it.
 */

export const MODEL = "claude-opus-5-5";

const EMOTIONS = ["neutral", "interested", "excited", "happy", "confident", "curious", "confused", "hesitant",
  "skeptical", "frustrated", "annoyed", "anxious", "disappointed", "rushed"];
const INTENTS = ["question", "objection", "agreement", "buying_signal", "pricing", "commitment", "information",
  "request", "complaint", "small_talk", "other"];
export const OUTCOME_KEYS = ["interested", "callback", "meeting_booked", "won", "not_interested", "do_not_call",
  "wrong_number", "no_answer", "busy", "switched_off"];

type Schema = Record<string, unknown>;
const str = (description: string): Schema => ({ type: "string", description });
const list = (description: string): Schema => ({ type: "array", items: { type: "string" }, description });
const obj = (properties: Record<string, Schema>): Schema => ({
  type: "object", properties, required: Object.keys(properties), additionalProperties: false,
});

export const UTTERANCE_SCHEMA = obj({
  emotion: { type: "string", enum: EMOTIONS, description: "Dominant emotion of the speaker in this utterance" },
  intensity: { type: "number", description: "How strongly the emotion shows, 0.0 to 1.0" },
  sentiment: { type: "number", description: "Attitude toward the deal or the other person, -1.0 to 1.0" },
  intent: { type: "string", enum: INTENTS, description: "What the utterance is doing in the conversation" },
  cue: str("At most 8 words: the evidence for this read, e.g. 'asks twice about discount, slower pace'"),
});

export const CALL_SCHEMA = obj({
  customer_state: str("One sentence: where the customer's head is right now"),
  customer_mood: { type: "string", enum: EMOTIONS },
  deal_temperature: { type: "string", enum: ["cold", "cool", "warm", "hot"] },
  buying_signals: list("0-3 short items, each under 10 words, quoting or paraphrasing the customer"),
  objections: list("0-3 short open objections or concerns, each under 10 words"),
  risks: list("0-2 short risks to the deal, each under 10 words"),
  next_best_line: str("What the rep could say next, in the call's language mix, under 25 words"),
  coaching: str("One tip about the rep's tone, pace, talk ratio or listening, under 15 words"),
  answer: { type: ["string", "null"], description: "If the customer asked something the project documents answer, the answer in under 30 words with its [n] reference; otherwise null" },
});

export const WRAPUP_SCHEMA = obj({
  summary: str("3-5 short sentences in plain English: who the customer is, what they need, what was agreed. No filler."),
  outcome: { type: "string", enum: OUTCOME_KEYS, description: "Best matching outcome of the call" },
  interest: { type: "string", enum: ["hot", "warm", "cold"], description: "How likely the customer is to buy" },
  next_step: str("The concrete next action for the rep, under 15 words"),
  followup_at: { type: ["string", "null"], description: "When to follow up, as India local datetime YYYY-MM-DDTHH:MM, or null if no follow-up makes sense" },
  followup_reason: { type: ["string", "null"], description: "Why this follow-up, under 12 words, quoting the customer if possible" },
  buying_signals: list("0-3 short items"),
  objections: list("0-3 short items"),
  chance: { type: "boolean", description: "true if there is a real chance of a sale worth chasing" },
});

export const UTTERANCE_SYSTEM = `You are Vani, an assistant that listens to live sales calls between a sales rep and a customer, often in India, in English, Hindi or Hinglish.

For the LAST utterance in the transcript, judge the speaker's emotion and intent.
Use both the words and the voice measurements given with each line:
- level_dbfs: loudness (about -30 is normal speech; louder than -18 is raised voice; quieter than -40 is soft or distant)
- wpm: speaking pace (120-160 is normal; above 190 is fast or rushed; below 100 is slow or hesitant)
- overlap: true if the other side was talking at the same time (interruption or cross-talk)
Speech-to-text can contain mistakes; read through obvious mis-recognitions.
Be calibrated: most lines are neutral or mildly positive. Only report strong emotion when the evidence supports it.`;

export const CALL_SYSTEM = `You are Vani, a co-pilot whispering to a sales rep during a live call, often in India, in English, Hindi or Hinglish.
Read the transcript so far (Rep = the salesperson, Customer = the prospect) with per-line emotion reads and voice measurements, plus talk-time stats.
Give the rep a fast, honest read of the customer and one concrete next line. Be specific to what was actually said; never invent facts, prices or commitments that were not mentioned.
When passages from the project's documents are given, use them for facts (fees, dates, policies) and put the answer the rep needs in "answer" with its [n] reference. Never state a fact that is not in the passages or the call.
Write the next line in the same language mix the customer is using.`;

export function wrapupSystem() {
  const today = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date());
  return `You help sales reps in India finish their call notes. Calls are in English, Hindi or Hinglish; always write in English.
Be factual: use only what was said. Never invent prices, dates or promises.
Today is ${today} (India time). Working days are Monday to Saturday, 10:00 to 19:00.
Resolve relative times ("kal", "tomorrow", "next week", "Thursday evening") into a concrete local datetime within working hours.
If the customer showed interest but named no time, suggest the next working day at 11:00.`;
}

export class VaniError extends Error {
  constructor(message: string, public status = 502) { super(message); }
}

let cached: { key: string; at: number } | null = null;

/** The Anthropic key from the vault (cached for a minute per server instance). */
export async function anthropicKey(): Promise<string | null> {
  if (cached && Date.now() - cached.at < 60_000) return cached.key;
  const { data } = await createAdminClient().rpc("get_api_key", { p_provider: "anthropic" });
  if (!data) return null;
  cached = { key: data as string, at: Date.now() };
  return cached.key;
}

/** One structured call to Claude. Returns the parsed JSON, or null when Claude declined. */
export async function ask<T>(system: string, prompt: string, schema: Schema, effort: "low" | "medium", maxTokens = 8000): Promise<T | null> {
  const key = await anthropicKey();
  if (!key) throw new VaniError("Vani is off: an admin needs to add the Anthropic key in Settings, API keys.", 503);
  const client = new Anthropic({ apiKey: key, maxRetries: 1, timeout: 45_000 });
  try {
    const msg = await client.beta.messages.create({
      model: MODEL,
      max_tokens: maxTokens,
      output_config: { effort, format: { type: "json_schema", schema } },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: prompt }],
    });
    if (msg.stop_reason === "refusal") return null;
    const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    return text ? (JSON.parse(text) as T) : null;
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) { cached = null; throw new VaniError("Claude rejected the Anthropic key. An admin should check it in Settings, API keys.", 503); }
    if (e instanceof Anthropic.RateLimitError) throw new VaniError("Claude is busy (rate limit). Vani skipped this read.", 429);
    if (e instanceof Anthropic.APIError) throw new VaniError(`Claude error: ${e.message}`);
    if (e instanceof SyntaxError) return null;
    throw e;
  }
}

export const clamp = (v: unknown, lo: number, hi: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : 0;
};

/** Vani's read of a call the rep logged by hand: from their answers and notes, not a transcript. */
export const NOTES_SCHEMA = obj({
  customer_state: str("One or two sentences: where the customer stands, based only on the rep's notes"),
  deal_temperature: { type: "string", enum: ["cold", "cool", "warm", "hot"] },
  buying_signals: list("0-3 short items, each under 10 words"),
  objections: list("0-3 short open objections or concerns, each under 10 words"),
  risks: list("0-2 short risks to the deal, each under 10 words"),
  next_best_action: str("The most useful thing for the rep to do or say on the next contact, under 25 words"),
  missing: list("0-3 things the rep did not find out and should ask next time, each under 10 words"),
  chance: { type: "boolean", description: "true if there is a real chance of a sale worth chasing" },
});

export const NOTES_SYSTEM = `You are Vani, a sales co-pilot. A rep took a sales call outside the recording app and answered a short set of questions about it.
Read their answers and notes and give an honest read of the deal. There is no transcript: use only what the rep wrote, never invent quotes, prices, dates or promises.
If the notes are thin, say what is unknown rather than guessing, and list what the rep should find out next time. Always write in English.`;
