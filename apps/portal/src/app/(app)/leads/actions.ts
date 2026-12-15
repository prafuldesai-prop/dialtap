"use server";
import { revalidatePath } from "next/cache";
import { requireAdmin, requireMe } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { normPhone } from "@/lib/crm";
import type { FormState } from "@/lib/form";
import { isKnownCountry, normCountry, normZone, regionZone } from "@/lib/callhours";

export type LeadField = "name" | "phone" | "company" | "email" | "country" | "state" | "timezone" | "city" | "source" | "notes";

/** Country and own time zone for a lead, from list cells. A country typed into the city cell moves across. */
function place(f: { country?: string | null; state?: string | null; timezone?: string | null; city?: string | null }) {
  let country = normCountry(f.country);
  let city = clean(f.city, 100);
  if (!country && city && isKnownCountry(normCountry(city))) { country = normCountry(city); city = null; }
  const timezone = normZone(f.timezone) ?? regionZone(f.state, country);
  return { country: country ? country.slice(0, 80) : null, city, timezone };
}
export interface ImportRow { fields: Partial<Record<LeadField, string>>; extra: Record<string, string> }
export interface ImportResult { added: number; duplicates: number; skipped: number; error?: string }

const STATUSES = ["new", "attempted", "interested", "follow_up", "meeting", "won", "lost", "invalid", "dnc"];
const clean = (v: unknown, max = 500) => {
  const s = String(v ?? "").trim();
  return s ? s.slice(0, max) : null;
};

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
      company: clean(r.fields.company, 200), email: clean(r.fields.email, 200), ...place(r.fields),
      source: clean(r.fields.source, 100) ?? clean(opts.source, 100), notes: clean(r.fields.notes, 2000),
      extra: { ...(r.extra ?? {}), ...(r.fields.state?.trim() ? { State: r.fields.state.trim() } : {}),
        ...(r.fields.timezone?.trim() && !normZone(r.fields.timezone) ? { "Time zone": r.fields.timezone.trim() } : {}) },
      owner_id: owner, status: "new", project_id: opts.projectId || null,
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
    ...place({ country: clean(form.get("country")), city: clean(form.get("city")), timezone: clean(form.get("timezone")) }),
    source: clean(form.get("source"), 100), notes: clean(form.get("notes"), 2000),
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
    email: clean(form.get("email"), 200), notes: clean(form.get("notes"), 2000), city: clean(form.get("city"), 100),
    // Country and zone only when the form has them, so an older form cannot wipe them.
    ...(form.has("country") ? place({ country: clean(form.get("country")), city: clean(form.get("city")), timezone: clean(form.get("timezone")) }) : {}),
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
