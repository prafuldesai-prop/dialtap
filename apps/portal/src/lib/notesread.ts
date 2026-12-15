import "server-only";
import { createAdminClient } from "./supabase/server";
import { ask, NOTES_SCHEMA, NOTES_SYSTEM, VaniError } from "./vani";
import { answerRows, type CallAnswers } from "./callnotes";
import { OUTCOMES } from "./crm";

export interface NotesRead {
  source: "notes"; customer_state: string; deal_temperature: string; buying_signals: string[]; objections: string[];
  risks: string[]; next_best_action: string; missing: string[]; chance: boolean;
}

/** Runs after the rep saves an unrecorded call: writes Vani's read into calls.ai, or a note saying why it could not. */
export async function readLoggedCall(callId: number, input: {
  lead: { name: string; company: string | null; country: string | null; notes: string | null };
  outcome: string; summary: string | null; next_step: string | null; interest: string | null; duration_s: number | null; answers: CallAnswers;
}) {
  const db = createAdminClient();
  const facts = [
    `Lead: ${input.lead.name}${input.lead.company ? `, ${input.lead.company}` : ""}${input.lead.country ? ` (${input.lead.country})` : ""}`,
    input.lead.notes ? `Notes on the lead: ${input.lead.notes}` : null,
    `Outcome the rep chose: ${OUTCOMES[input.outcome]?.label ?? input.outcome}`,
    input.duration_s ? `Length: about ${Math.round(input.duration_s / 60)} minutes` : null,
    input.interest ? `Rep's interest rating: ${input.interest}` : null,
    ...answerRows(input.answers).map(([k, v]) => `${k}: ${v}`),
    input.summary ? `Rep's summary: """${input.summary}"""` : null,
    input.next_step ? `Next step the rep set: ${input.next_step}` : null,
  ].filter(Boolean).join("\n");
  try {
    const read = await ask<Omit<NotesRead, "source">>(NOTES_SYSTEM, `${facts}\n\nGive your read of this call.`, NOTES_SCHEMA, "low", 4000);
    await db.from("calls").update({ ai: read ? { source: "notes", ...read } : { source: "notes", error: "Vani could not read these notes." } }).eq("id", callId);
  } catch (e) {
    const msg = e instanceof VaniError ? e.message : "Vani could not read these notes.";
    await db.from("calls").update({ ai: { source: "notes", error: msg } }).eq("id", callId);
    if (!(e instanceof VaniError)) console.error("notes read failed", e);
  }
}
