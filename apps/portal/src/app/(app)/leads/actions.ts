"use server";
import { revalidatePath } from "next/cache";
import { requireAdmin, requireMe } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { applyCallRules, DEFAULT_RULES, normPhone, NOT_CONNECTED, OUTCOMES, type FollowupRules } from "@/lib/crm";
import type { FormState } from "@/lib/form";

export type LeadField = "name" | "phone" | "company" | "email" | "city" | "source" | "notes";
export interface ImportRow { fields: Partial<Record<LeadField, string>>; extra: Record<string, string> }
export interface ImportResult { added: number; duplicates: number; skipped: number; error?: string }

const STATUSES = ["new", "attempted", "interested", "follow_up", "meeting", "won", "lost", "invalid", "dnc"];
const clean = (v: unknown, max = 500) => {
  const s = String(v ?? "").trim();
  return s ? s.slice(0, max) : null;
};

async function rules(): Promise<FollowupRules> {
  const { data } = await (await createClient()).from("app_settings").select("value").eq("key", "followup_rules").single();
  return { ...DEFAULT_RULES, ...((data?.value as Partial<FollowupRules>) ?? {}) };
}

/** Import one chunk of rows. `assignTo` holds rep ids: one = all to that rep, several = round-robin from `offset`. */
export async function importLeads(rows: ImportRow[], opts: { source: string | null; assignTo: string[]; offset: number; projectId?: string | null }): Promise<ImportResult> {
  await requireAdmin();
  const db = await createClient();
  if (rows.length > 1000) return { added: 0, duplicates: 0, skipped: 0, error: "Send at most 1000 rows at a time." };
  const phones = rows.map((r) => normPhone(r.fields.phone)).filter((p): p is string => !!p);
  const { data: existing, error: dupErr } = await db.rpc("existing_phones", { p_phones: phones });
  if (dupErr) return { added: 0, duplicates: 0, skipped: 0, error: dupErr.message };
  const seen = new Set<string>((existing as string[] | null) ?? []);
  let duplicates = 0, skipped = 0;
  const insert: Record<string, unknown>[] = [];
  for (const r of rows) {
    let phone = clean(r.fields.phone, 40);
    if (phone?.endsWith(".0")) phone = phone.slice(0, -2); // numbers from Excel
    const name = clean(r.fields.name, 200);
    if (!name && !phone) { skipped++; continue; }
    const pn = normPhone(phone);
    if (pn && seen.has(pn)) { duplicates++; continue; }
    if (pn) seen.add(pn);
    const owner: string | null = opts.assignTo.length ? opts.assignTo[(opts.offset + insert.length) % opts.assignTo.length] : null;
    insert.push({
      name: name ?? phone!, phone, phone_norm: pn,
      company: clean(r.fields.company, 200), email: clean(r.fields.email, 200), city: clean(r.fields.city, 100),
      source: clean(r.fields.source, 100) ?? clean(opts.source, 100), notes: clean(r.fields.notes, 2000),
      extra: r.extra ?? {}, owner_id: owner, status: "new", project_id: opts.projectId || null,
    });
  }
  if (insert.length) {
    // defaultToNull: false, so columns missing from some rows get their defaults instead of NULL
    const { error } = await db.from("leads").insert(insert, { defaultToNull: false });
    if (error) return { added: 0, duplicates, skipped, error: error.message };
  }
  revalidatePath("/leads");
  return { added: insert.length, duplicates, skipped };
}

export async function addLead(_: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const name = clean(form.get("name"), 200);
  const phone = clean(form.get("phone"), 40);
  if (!name) return { error: "Enter the lead's name." };
  const pn = normPhone(phone);
  const db = await createClient();
  if (pn) {
    const { data } = await db.rpc("existing_phones", { p_phones: [pn] });
    if ((data as string[] | null)?.length) return { error: "A lead with this phone number already exists." };
  }
  const owner = clean(form.get("owner_id"));
  const { error } = await db.from("leads").insert({
    name, phone, phone_norm: pn, company: clean(form.get("company"), 200), email: clean(form.get("email"), 200),
    city: clean(form.get("city"), 100), source: clean(form.get("source"), 100), notes: clean(form.get("notes"), 2000),
    owner_id: owner && owner !== "none" ? owner : null,
  });
  if (error) return { error: error.message };
  revalidatePath("/leads");
  return { ok: `${name} added.` };
}

/** Give leads to one rep, share them round-robin, or unassign (empty list). Open follow-ups move with the lead. */
export async function assignLeads(leadIds: number[], repIds: string[]): Promise<FormState> {
  await requireAdmin();
  const db = await createClient();
  for (let i = 0; i < leadIds.length; i++) {
    const owner = repIds.length ? repIds[i % repIds.length] : null;
    const { error } = await db.from("leads").update({ owner_id: owner, updated_at: new Date().toISOString() }).eq("id", leadIds[i]);
    if (error) return { error: error.message };
    if (owner) await db.from("followups").update({ rep_id: owner }).eq("lead_id", leadIds[i]).eq("status", "open");
  }
  revalidatePath("/leads");
  return { ok: `${leadIds.length} lead${leadIds.length === 1 ? "" : "s"} ${repIds.length ? "assigned" : "unassigned"}.` };
}

/** Link leads to a project (Vani answers from its documents on their calls), or unlink (null). */
export async function setLeadsProject(leadIds: number[], projectId: string | null): Promise<FormState> {
  await requireAdmin();
  const { error } = await (await createClient()).from("leads").update({ project_id: projectId, updated_at: new Date().toISOString() }).in("id", leadIds);
  if (error) return { error: error.message };
  revalidatePath("/leads");
  revalidatePath("/projects");
  return { ok: `${leadIds.length} lead${leadIds.length === 1 ? "" : "s"} ${projectId ? "linked to the project" : "unlinked"}.` };
}

export async function deleteLeads(leadIds: number[]): Promise<FormState> {
  await requireAdmin();
  const { error } = await (await createClient()).from("leads").delete().in("id", leadIds);
  if (error) return { error: error.message };
  revalidatePath("/leads");
  return { ok: `${leadIds.length} deleted.` };
}

export async function updateLead(leadId: number, _: FormState, form: FormData): Promise<FormState> {
  const me = await requireMe();
  const db = await createClient();
  const fields: Record<string, unknown> = {
    name: clean(form.get("name"), 200), phone: clean(form.get("phone"), 40), company: clean(form.get("company"), 200),
    email: clean(form.get("email"), 200), city: clean(form.get("city"), 100), notes: clean(form.get("notes"), 2000),
    updated_at: new Date().toISOString(),
  };
  if (!fields.name) return { error: "The lead needs a name." };
  fields.phone_norm = normPhone(fields.phone as string | null);
  const status = String(form.get("status") ?? "");
  if (STATUSES.includes(status)) {
    fields.status = status;
    if (["won", "lost", "invalid", "dnc"].includes(status)) {
      fields.flagged = false;
      await db.from("followups").update({ status: "cancelled" }).eq("lead_id", leadId).eq("status", "open");
    }
  }
  const temp = String(form.get("temperature") ?? "");
  fields.temperature = ["hot", "warm", "cold"].includes(temp) ? temp : null;
  if (me.role === "admin" && form.has("project_id")) {
    const pr = String(form.get("project_id"));
    fields.project_id = pr && pr !== "none" ? pr : null;
  }
  if (me.role === "admin" && form.has("owner_id")) {
    const o = String(form.get("owner_id"));
    fields.owner_id = o && o !== "none" ? o : null;
    if (fields.owner_id) await db.from("followups").update({ rep_id: fields.owner_id }).eq("lead_id", leadId).eq("status", "open");
  }
  const { error } = await db.from("leads").update(fields).eq("id", leadId);
  if (error) return { error: error.message };
  revalidatePath(`/leads/${leadId}`);
  return { ok: "Saved." };
}

/** A call logged by hand (without the desktop app). Applies the follow-up rules. */
export async function logManualCall(leadId: number, _: FormState, form: FormData): Promise<FormState> {
  const me = await requireMe();
  const db = await createClient();
  const outcome = String(form.get("outcome") ?? "");
  if (!OUTCOMES[outcome]) return { error: "Choose what happened on the call." };
  const reason = clean(form.get("no_app_reason"));
  if (!reason && !(NOT_CONNECTED as readonly string[]).includes(outcome)) return { error: "Say why the call wasn't taken in DialTap." };
  const { data: lead } = await db.from("leads").select("id, status, attempts, owner_id").eq("id", leadId).single();
  if (!lead) return { error: "Lead not found." };
  if (lead.owner_id !== me.id) return { error: "Only the lead's owner can log calls on it." };
  const interestRaw = String(form.get("interest") ?? "");
  const interest = ["hot", "warm", "cold"].includes(interestRaw) ? (interestRaw as "hot" | "warm" | "cold") : null;
  const flagged = form.get("flagged") === "on";
  const followupLocal = clean(form.get("followup_at"));
  const followup_at = followupLocal ? new Date(`${followupLocal}:00+05:30`).getTime() : null;
  const summary = clean(form.get("summary"), 2000);
  const next_step = clean(form.get("next_step"), 500);

  const now = Date.now();
  const result = applyCallRules(lead, { outcome, interest, flagged, next_step, followup_at, followup_note: clean(form.get("followup_note"), 500) }, await rules(), now);
  const { data: call, error } = await db.from("calls").insert({
    lead_id: leadId, rep_id: me.id, mode: "manual", outcome, connected: OUTCOMES[outcome].connected,
    interest, summary, next_step, flagged, no_app_reason: reason,
    duration_s: Number(form.get("duration_min") || 0) * 60 || null,
  }).select("id").single();
  if (error || !call) return { error: error?.message ?? "Could not log the call." };
  const nowIso = new Date(now).toISOString();
  await db.from("followups").update({ status: "done", done_at: nowIso, done_call_id: call.id }).eq("lead_id", leadId).eq("status", "open");
  const closed = ["won", "lost", "invalid", "dnc"].includes(result.status);
  await db.from("leads").update({
    status: result.status, attempts: result.attempts, last_contact_at: nowIso, last_outcome: outcome, updated_at: nowIso,
    ...(interest ? { temperature: interest } : {}),
    ...(OUTCOMES[outcome].connected && summary ? { last_summary: summary.slice(0, 500) } : {}),
    ...(flagged && !closed ? { flagged: true } : {}),
    ...(closed ? { flagged: false } : {}),
  }).eq("id", leadId);
  if (result.followup) {
    await db.from("followups").insert({
      lead_id: leadId, rep_id: lead.owner_id ?? me.id, due_at: new Date(result.followup.due_at).toISOString(),
      note: result.followup.note, source: result.followup.source, created_by_call: call.id,
    });
  }
  revalidatePath(`/leads/${leadId}`);
  revalidatePath("/followups");
  const when = result.followup ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(result.followup.due_at) : null;
  return { ok: when ? `Call logged. Next follow-up: ${when}.` : "Call logged." };
}

export async function addFollowup(leadId: number, _: FormState, form: FormData): Promise<FormState> {
  const me = await requireMe();
  const db = await createClient();
  const local = clean(form.get("due_at"));
  if (!local) return { error: "Pick a date and time." };
  const { data: lead } = await db.from("leads").select("owner_id").eq("id", leadId).single();
  if (!lead) return { error: "Lead not found." };
  const { error } = await db.from("followups").insert({
    lead_id: leadId, rep_id: lead.owner_id ?? me.id, due_at: new Date(`${local}:00+05:30`).toISOString(),
    note: clean(form.get("note"), 500), source: me.role === "admin" ? "admin" : "rep",
  });
  if (error) return { error: error.message };
  revalidatePath(`/leads/${leadId}`);
  revalidatePath("/followups");
  return { ok: "Follow-up added." };
}

export async function setFollowup(id: number, change: { status?: "done" | "cancelled"; due_at?: string; reason?: string }): Promise<FormState> {
  await requireMe();
  const db = await createClient();
  const patch: Record<string, unknown> = {};
  if (change.status) { patch.status = change.status; if (change.status === "done") patch.done_at = new Date().toISOString(); }
  if (change.due_at) {
    const { data: f } = await db.from("followups").select("reschedules").eq("id", id).single();
    patch.due_at = new Date(`${change.due_at}:00+05:30`).toISOString();
    patch.reschedules = (f?.reschedules ?? 0) + 1;
    patch.reschedule_reason = clean(change.reason, 300);
  }
  const { error } = await db.from("followups").update(patch).eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/followups");
  revalidatePath("/leads", "layout");
  return { ok: "Updated." };
}
