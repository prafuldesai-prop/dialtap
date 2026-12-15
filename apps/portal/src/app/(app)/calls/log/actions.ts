"use server";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireMe } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { applyCallRules, DEFAULT_RULES, NO_APP_REASONS, NOT_CONNECTED, OUTCOMES, type FollowupRules } from "@/lib/crm";
import { CHANNELS, DECISION_MAKER, MOODS, OBJECTIONS, SIGNALS, TIMELINES, type CallAnswers } from "@/lib/callnotes";
import { leadWindow } from "@/lib/callhours";
import { getHours } from "@/lib/hours";
import { readLoggedCall } from "@/lib/notesread";
import type { FormState } from "@/lib/form";

const clean = (v: unknown, max = 500) => {
  const s = typeof v === "string" ? v.trim() : "";
  return s ? s.slice(0, max) : null;
};
const pick = (v: unknown, allowed: Record<string, string>) => (typeof v === "string" && v in allowed ? v : null);
const picks = (vs: unknown[], allowed: Record<string, string>) => [...new Set(vs.filter((v): v is string => typeof v === "string" && v in allowed))];
/** "2026-12-15T14:30" typed in India time. */
const ist = (local: string | null) => (local ? new Date(`${local}:00+05:30`).getTime() : null);

/** A call taken outside DialTap, with the rep's answers. Vani reads it after the page has moved on. */
export async function logOutsideCall(leadId: number, _: FormState, form: FormData): Promise<FormState> {
  const me = await requireMe();
  const db = await createClient();
  const { data: lead } = await db.from("leads").select("id, name, company, notes, status, attempts, owner_id, country, timezone").eq("id", leadId).maybeSingle();
  if (!lead) return { error: "Lead not found." };
  if (lead.owner_id !== me.id) return { error: "Only the lead's owner can log calls on it." };

  const outcome = String(form.get("outcome") ?? "");
  if (!OUTCOMES[outcome]) return { error: "Choose what happened on the call." };
  const connected = OUTCOMES[outcome].connected;
  const reason = pick(form.get("no_app_reason"), NO_APP_REASONS);
  if (!reason && !(NOT_CONNECTED as readonly string[]).includes(outcome)) return { error: "Say why the call wasn't recorded in DialTap." };

  const now = Date.now();
  const callAt = ist(clean(form.get("call_at"))) ?? now;
  if (!Number.isFinite(callAt)) return { error: "Check when the call happened." };
  if (callAt > now + 5 * 60_000) return { error: "The call time is in the future." };
  if (callAt < now - 60 * 86_400_000) return { error: "Only calls from the last 60 days can be logged." };
  const minutes = Number(form.get("duration_min") || 0);
  if (!Number.isFinite(minutes) || minutes < 0 || minutes > 600) return { error: "Length is in minutes, up to 600." };

  const summary = clean(form.get("summary"), 2000);
  if (connected && !summary) return { error: "Write a short summary of the conversation." };
  const interestRaw = String(form.get("interest") ?? "");
  const interest = ["hot", "warm", "cold"].includes(interestRaw) ? (interestRaw as "hot" | "warm" | "cold") : null;
  const next_step = clean(form.get("next_step"), 500);
  const flagged = form.get("flagged") === "on";
  const followupAt = ist(clean(form.get("followup_at")));
  if (followupAt != null && (!Number.isFinite(followupAt) || followupAt < now - 60_000)) return { error: "Pick a follow-up time in the future." };

  const answers: CallAnswers = { channel: pick(form.get("channel"), CHANNELS) ?? "sim" };
  if (connected) {
    Object.assign(answers, {
      spoke_to: clean(form.get("spoke_to"), 120), role: clean(form.get("role"), 120),
      decision_maker: pick(form.get("decision_maker"), DECISION_MAKER), need: clean(form.get("need"), 1000),
      objections: picks(form.getAll("objections"), OBJECTIONS), objection_other: clean(form.get("objection_other"), 200),
      signals: picks(form.getAll("signals"), SIGNALS), signal_other: clean(form.get("signal_other"), 200),
      competitors: clean(form.get("competitors"), 200), budget: clean(form.get("budget"), 120),
      timeline: pick(form.get("timeline"), TIMELINES), mood: pick(form.get("mood"), MOODS),
      promised: clean(form.get("promised"), 500),
    } satisfies Partial<CallAnswers>);
  }

  const [hours, { data: ruleRow }] = await Promise.all([getHours(), db.from("app_settings").select("value").eq("key", "followup_rules").maybeSingle()]);
  const rules: FollowupRules = { ...DEFAULT_RULES, ...((ruleRow?.value as Partial<FollowupRules>) ?? {}) };
  const result = applyCallRules(lead, { outcome, interest, flagged, next_step, followup_at: followupAt, followup_note: next_step }, rules, now, leadWindow(lead, hours));

  const duration_s = minutes ? Math.round(minutes * 60) : null;
  const { data: call, error } = await db.from("calls").insert({
    lead_id: leadId, rep_id: me.id, mode: "manual", direction: form.get("direction") === "incoming" ? "incoming" : "outgoing",
    outcome, connected, interest, summary, next_step, flagged, no_app_reason: reason, duration_s,
    call_at: new Date(callAt).toISOString(), answers, ai: connected ? { source: "notes", pending: true } : null,
  }).select("id").single();
  if (error || !call) return { error: error?.message ?? "Could not save the call." };

  const nowIso = new Date(now).toISOString();
  await db.from("followups").update({ status: "done", done_at: nowIso, done_call_id: call.id }).eq("lead_id", leadId).eq("status", "open");
  const closed = ["won", "lost", "invalid", "dnc"].includes(result.status);
  await db.from("leads").update({
    status: result.status, attempts: result.attempts, last_contact_at: new Date(callAt).toISOString(), last_outcome: outcome, updated_at: nowIso,
    ...(interest ? { temperature: interest } : {}),
    ...(connected && summary ? { last_summary: summary.slice(0, 500) } : {}),
    ...(flagged && !closed ? { flagged: true } : {}),
    ...(closed ? { flagged: false } : {}),
  }).eq("id", leadId);
  if (result.followup) {
    await db.from("followups").insert({
      lead_id: leadId, rep_id: lead.owner_id ?? me.id, due_at: new Date(result.followup.due_at).toISOString(),
      note: result.followup.note, source: result.followup.source, created_by_call: call.id,
    });
  }

  if (connected) {
    after(() => readLoggedCall(call.id, { lead, outcome, summary, next_step, interest, duration_s, answers }));
  }
  revalidatePath(`/leads/${leadId}`);
  revalidatePath("/followups");
  revalidatePath("/calls");
  redirect(`/calls/${call.id}?logged=1`);
}
