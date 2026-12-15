import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { applyCallRules, CLOSED_STATUSES, DEFAULT_RULES, normPhone, NO_APP_REASONS, NOT_CONNECTED, OUTCOMES, type FollowupRules } from "@/lib/crm";
import { LEAD_STATUS, startOfTodayIso } from "@/lib/format";
import { callOut, desktopUser, FOLLOWUP_COLS, followupOut, HttpError, LEAD_COLS, leadOut, userOut, type DesktopUser } from "@/lib/desktop";
import { ask, CALL_SCHEMA, CALL_SYSTEM, clamp, UTTERANCE_SCHEMA, UTTERANCE_SYSTEM, VaniError, WRAPUP_SCHEMA, wrapupSystem } from "@/lib/vani";
import { searchProject, type Passage } from "@/lib/knowledge";
import { leadWindow, nextOpen, readHours } from "@/lib/callhours";

export const maxDuration = 60;

type Ctx = { params: Promise<{ path: string[] }> };
type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

// The desktop app calls from its own origin (http://tauri.localhost). It sends a bearer token, never cookies.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Max-Age": "86400",
};
const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: CORS });
const clean = (v: unknown, max = 500) => {
  const s = String(v ?? "").trim();
  return s ? s.slice(0, max) : null;
};
const iso = (unixS: unknown) => (typeof unixS === "number" && unixS > 0 ? new Date(unixS * 1000).toISOString() : null);

async function handle(req: Request, ctx: Ctx) {
  const path = (await ctx.params).path.join("/");
  const method = req.method;
  try {
    const me = await desktopUser(req);
    const body: Body = method === "GET" ? {} : await req.json().catch(() => ({}));
    const q = new URL(req.url).searchParams;
    const key = `${method} ${path.replace(/\/\d+(?=\/|$)/g, "/:id")}`;
    const id = Number(path.match(/\/(\d+)(?:\/|$)/)?.[1] ?? 0);
    switch (key) {
      case "GET me": return json(userOut(me));
      case "GET meta": return json(await meta(me));
      case "GET me/day": return json(await myDay(me));
      case "POST me/heartbeat": return json(await heartbeat(me, !!body.capturing));
      case "GET leads": return json(await listLeads(me, q.get("q"), Number(q.get("limit") ?? 50)));
      case "POST leads": return json(await createLead(me, body));
      case "GET leads/:id": return json(await leadDetail(me, id));
      case "PATCH leads/:id": return json(await updateLead(me, id, body));
      case "POST calls": return json(await logCall(me, body));
      case "POST calls/draft": return json(await draft(me, body));
      case "POST calls/read-note": return json(await readNote(me, body));
      case "PATCH followups/:id": return json(await updateFollowup(me, id, body));
      case "POST stt-token": return json(await sttToken());
      case "POST vani/read": return json(await vaniRead(body));
      case "POST vani/insight": return json(await vaniInsight(me, body));
      case "POST recordings/upload-url": return json(await recordingUploadUrl(me, body));
      case "GET updates/latest.json": return await updatesLatest(q.get("current"));
      default: return json({ detail: "Not found" }, 404);
    }
  } catch (e) {
    if (e instanceof HttpError || e instanceof VaniError) return json({ detail: e.message }, e.status);
    console.error("desktop api", path, e);
    return json({ detail: e instanceof Error ? e.message : "Server error" }, 500);
  }
}

export { handle as GET, handle as POST, handle as PATCH };
export const OPTIONS = () => new NextResponse(null, { status: 204, headers: CORS });

// ---- lists ----------------------------------------------------------------------------------
async function meta(me: DesktopUser) {
  const [{ data: users }, hours] = await Promise.all([
    me.db.from("profiles").select("id, full_name, email, role, active").eq("active", true).order("full_name"),
    callingHours(me),
  ]);
  return {
    outcomes: Object.fromEntries(Object.entries(OUTCOMES).map(([k, o]) => [k, { label: o.label, connected: o.connected }])),
    lead_statuses: Object.fromEntries(Object.entries(LEAD_STATUS).map(([k, s]) => [k, s.label])),
    no_dialtip_reasons: NO_APP_REASONS,
    users: (users ?? []).map(userOut),
    sources: [],
    calling_hours: hours,
  };
}

async function rules(me: DesktopUser): Promise<FollowupRules> {
  const { data } = await me.db.from("app_settings").select("value").eq("key", "followup_rules").single();
  return { ...DEFAULT_RULES, ...((data?.value as Partial<FollowupRules>) ?? {}) };
}

async function callingHours(me: DesktopUser) {
  const { data } = await me.db.from("app_settings").select("value").eq("key", "calling_hours").maybeSingle();
  return readHours(data?.value);
}

/** Leads with their next open follow-up and call count. */
async function withCounts(me: DesktopUser, leads: any[]) { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!leads.length) return [];
  const ids = leads.map((l) => l.id);
  const [{ data: fus }, { data: calls }] = await Promise.all([
    me.db.from("followups").select("lead_id, due_at").in("lead_id", ids).eq("status", "open").order("due_at"),
    me.db.from("calls").select("lead_id").in("lead_id", ids),
  ]);
  const next = new Map<number, string>();
  for (const f of fus ?? []) if (!next.has(f.lead_id)) next.set(f.lead_id, f.due_at);
  const count = new Map<number, number>();
  for (const c of calls ?? []) count.set(c.lead_id, (count.get(c.lead_id) ?? 0) + 1);
  return leads.map((l) => leadOut(l, { next_followup_at: next.get(l.id) ?? null, call_count: count.get(l.id) ?? 0 }));
}

async function listLeads(me: DesktopUser, q: string | null, limit: number) {
  let query = me.db.from("leads").select(LEAD_COLS).order("updated_at", { ascending: false }).limit(Math.min(Math.max(limit, 1), 200));
  if (me.role !== "admin") query = query.eq("owner_id", me.id);
  const term = (q ?? "").replace(/[,()%*\\]/g, " ").trim();
  if (term) {
    const pn = normPhone(term);
    query = query.or([`name.ilike.%${term}%`, `company.ilike.%${term}%`, `phone.ilike.%${term}%`, `city.ilike.%${term}%`, ...(pn ? [`phone_norm.ilike.%${pn}%`] : [])].join(","));
  }
  const { data, error } = await query;
  if (error) throw new HttpError(500, error.message);
  return { total: data.length, leads: await withCounts(me, data) };
}

async function leadFor(me: DesktopUser, id: number) {
  const { data: lead } = await me.db.from("leads").select(LEAD_COLS).eq("id", id).single();
  if (!lead) throw new HttpError(404, "Lead not found.");
  if (me.role !== "admin" && lead.owner_id !== me.id) throw new HttpError(403, "This lead belongs to another rep.");
  return lead;
}

async function leadDetail(me: DesktopUser, id: number) {
  const lead = await leadFor(me, id);
  const [{ data: calls }, { data: fus }] = await Promise.all([
    me.db.from("calls").select("*, rep:profiles!calls_rep_id_fkey(full_name, email)").eq("lead_id", id).order("call_at", { ascending: false }),
    me.db.from("followups").select(FOLLOWUP_COLS).eq("lead_id", id).order("due_at", { ascending: false }),
  ]);
  const [out] = await withCounts(me, [lead]);
  return { ...out, calls: (calls ?? []).map(callOut), followups: (fus ?? []).map(followupOut) };
}

async function createLead(me: DesktopUser, body: Body) {
  const name = clean(body.name, 200);
  const phone = clean(body.phone, 40);
  if (!name && !phone) throw new HttpError(400, "A lead needs a name or a phone number.");
  const pn = normPhone(phone);
  const admin = createAdminClient();
  if (pn) {
    const { data: dup } = await admin.from("leads").select("id, name, owner_id").eq("phone_norm", pn).limit(1).maybeSingle();
    if (dup) {
      if (dup.owner_id === me.id || me.role === "admin") return leadDetail(me, dup.id);
      throw new HttpError(409, "This number is already a lead of another rep. Ask your admin to move it to you.");
    }
  }
  const { data, error } = await admin.from("leads").insert({
    name: name ?? phone, phone, phone_norm: pn, company: clean(body.company), city: clean(body.city),
    source: "Added in DialTap", owner_id: me.id, status: "new",
  }).select("id").single();
  if (error || !data) throw new HttpError(500, error?.message ?? "Could not add the lead.");
  return leadDetail(me, data.id);
}

async function updateLead(me: DesktopUser, id: number, body: Body) {
  await leadFor(me, id);
  const fields: Body = { updated_at: new Date().toISOString() };
  if ("flagged" in body) fields.flagged = !!body.flagged;
  if (["hot", "warm", "cold", null].includes(body.temperature)) fields.temperature = body.temperature;
  for (const k of ["name", "company", "email", "city", "notes"]) if (typeof body[k] === "string") fields[k] = clean(body[k], 1000);
  const { error } = await me.db.from("leads").update(fields).eq("id", id);
  if (error) throw new HttpError(500, error.message);
  return leadDetail(me, id);
}

async function updateFollowup(me: DesktopUser, id: number, body: Body) {
  const { data: f } = await me.db.from("followups").select("id, rep_id, reschedules").eq("id", id).single();
  if (!f) throw new HttpError(404, "Follow-up not found.");
  const patch: Body = {};
  if (body.status === "done" || body.status === "cancelled") {
    patch.status = body.status;
    if (body.status === "done") patch.done_at = new Date().toISOString();
  }
  if (typeof body.due_at === "number") {
    patch.due_at = iso(body.due_at);
    patch.reschedules = (f.reschedules ?? 0) + 1;
    patch.reschedule_reason = clean(body.reason, 300);
  }
  const { data, error } = await me.db.from("followups").update(patch).eq("id", id).select(FOLLOWUP_COLS).single();
  if (error) throw new HttpError(500, error.message);
  return followupOut(data);
}

// ---- the rep's day ---------------------------------------------------------------------------
async function myDay(me: DesktopUser) {
  const now = Date.now();
  const todayStart = startOfTodayIso();
  const todayEnd = new Date(new Date(todayStart).getTime() + 86_400_000).toISOString();
  const [{ data: fus }, { data: upcoming }, { data: fresh, count: newCount }, { data: warm }, { data: calls }, { data: presence }, { count: done }] = await Promise.all([
    me.db.from("followups").select(FOLLOWUP_COLS).eq("rep_id", me.id).eq("status", "open").lt("due_at", todayEnd).order("due_at").limit(200),
    me.db.from("followups").select(FOLLOWUP_COLS).eq("rep_id", me.id).eq("status", "open").gte("due_at", todayEnd).order("due_at").limit(20),
    me.db.from("leads").select(LEAD_COLS, { count: "exact" }).eq("owner_id", me.id).eq("status", "new").order("created_at").limit(100),
    me.db.from("leads").select(LEAD_COLS).eq("owner_id", me.id).not("status", "in", `(${CLOSED_STATUSES.join(",")})`)
      .or("status.in.(interested,follow_up,meeting),temperature.in.(hot,warm),flagged.eq.true").order("updated_at", { ascending: false }).limit(100),
    me.db.from("calls").select("mode, outcome, connected, interest, duration_s, customer_sentiment").eq("rep_id", me.id).gte("call_at", todayStart),
    me.db.from("presence").select("minute").eq("user_id", me.id).gte("minute", Math.floor(new Date(todayStart).getTime() / 60_000)),
    me.db.from("followups").select("id", { count: "exact", head: true }).eq("rep_id", me.id).eq("status", "done").gte("done_at", todayStart),
  ]);
  const open = (fus ?? []).map(followupOut);
  const warmLeads = warm ?? [];
  let noNext: any[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (warmLeads.length) {
    const { data: has } = await me.db.from("followups").select("lead_id").in("lead_id", warmLeads.map((l) => l.id)).eq("status", "open");
    const covered = new Set((has ?? []).map((f) => f.lead_id));
    noNext = warmLeads.filter((l) => !covered.has(l.id)).slice(0, 50);
  }
  const cs = calls ?? [];
  const connected = cs.filter((c) => c.connected);
  const recorded = cs.filter((c) => c.mode === "dialtap");
  const sentiments = cs.map((c) => c.customer_sentiment).filter((v): v is number => typeof v === "number");
  const nowS = now / 1000;
  return {
    overdue: open.filter((f) => (f.due_at ?? 0) < nowS),
    due_today: open.filter((f) => (f.due_at ?? 0) >= nowS),
    new_leads: (fresh ?? []).map((l) => leadOut(l)),
    no_next_step: await withCounts(me, noNext),
    upcoming: (upcoming ?? []).map(followupOut),
    new_count: newCount ?? 0,
    stats: {
      calls: cs.length, connected: connected.length, not_connected: cs.length - connected.length,
      dialtip_calls: recorded.length, manual_calls: cs.length - recorded.length,
      recorded_share: connected.length ? Math.round((connected.filter((c) => c.mode === "dialtap").length / connected.length) * 100) / 100 : null,
      talk_s: connected.reduce((s, c) => s + (c.duration_s ?? 0), 0),
      interested: cs.filter((c) => c.outcome === "interested").length,
      meetings: cs.filter((c) => c.outcome === "meeting_booked").length,
      won: cs.filter((c) => c.outcome === "won").length,
      hot: cs.filter((c) => c.interest === "hot").length,
      followups_done: done ?? 0,
      followups_overdue: open.filter((f) => (f.due_at ?? 0) < nowS).length,
      followups_due_today: open.filter((f) => (f.due_at ?? 0) >= nowS).length,
      online_minutes: presence?.length ?? 0,
      avg_customer_sentiment: sentiments.length ? Math.round((sentiments.reduce((a, b) => a + b, 0) / sentiments.length) * 100) / 100 : null,
    },
  };
}

async function heartbeat(me: DesktopUser, capturing: boolean) {
  const minute = Math.floor(Date.now() / 60_000);
  await me.db.from("presence").upsert({ user_id: me.id, minute, capturing }, { onConflict: "user_id,minute" });
  return { ok: true, server_time: Date.now() / 1000 };
}

// ---- calls ----------------------------------------------------------------------------------
interface LineIn { speaker: "rep" | "customer"; text: string; t_start_ms?: number | null; t_end_ms?: number | null; read?: { sentiment?: number } | null }

async function logCall(me: DesktopUser, body: Body) {
  const lead = await leadFor(me, Number(body.lead_id));
  const outcome = String(body.outcome ?? "");
  if (!OUTCOMES[outcome]) throw new HttpError(400, "Choose what happened on the call.");
  const interest = ["hot", "warm", "cold"].includes(body.interest) ? body.interest : null;
  const rec = body.recorded as { lines?: LineIn[]; insights?: unknown[]; recording_path?: string; recording_bytes?: number } | undefined;
  const reason = clean(body.no_dialtip_reason);
  if (!rec && !reason && !(NOT_CONNECTED as readonly string[]).includes(outcome)) throw new HttpError(400, "Say why the call wasn't taken in DialTap.");
  if (rec?.recording_path && !rec.recording_path.startsWith(`${me.id}/`)) throw new HttpError(400, "That recording is not yours.");

  const lines = (rec?.lines ?? []).filter((l) => l && (l.speaker === "rep" || l.speaker === "customer") && String(l.text ?? "").trim()).slice(0, 5000);
  const custSent = lines.filter((l) => l.speaker === "customer" && typeof l.read?.sentiment === "number").map((l) => l.read!.sentiment!);
  const now = Date.now();
  const summary = clean(body.summary, 2000);
  const next_step = clean(body.next_step, 500);
  const flagged = !!body.flagged;
  const ai = body.ai && typeof body.ai === "object" ? body.ai : null;
  const win = leadWindow(lead, await callingHours(me));
  let followupAt = typeof body.followup_at === "number" ? body.followup_at * 1000 : null;
  // A time Vani suggested (not one the rep picked) moves into the lead's calling hours.
  if (followupAt && win && body.followup_source === "ai") followupAt = nextOpen(win, followupAt);
  const result = applyCallRules(lead, {
    outcome, interest, ai_interest: ai?.interest ?? null, flagged, next_step,
    followup_at: followupAt,
    followup_note: clean(body.followup_note, 500),
  }, await rules(me), now, win);

  const { data: call, error } = await me.db.from("calls").insert({
    lead_id: lead.id, rep_id: me.id, mode: rec ? "dialtap" : "manual",
    direction: body.direction === "incoming" ? "incoming" : "outgoing",
    outcome, connected: OUTCOMES[outcome].connected, interest, summary, next_step, flagged,
    no_app_reason: rec ? null : reason, duration_s: typeof body.duration_s === "number" ? body.duration_s : null,
    call_at: iso(body.call_at) ?? new Date(now).toISOString(), ai,
    customer_sentiment: custSent.length ? Math.round((custSent.reduce((a, b) => a + b, 0) / custSent.length) * 100) / 100 : null,
    recording_path: rec?.recording_path ?? null, recording_bytes: rec?.recording_bytes ?? null,
  }).select("*, rep:profiles!calls_rep_id_fkey(full_name, email)").single();
  if (error || !call) throw new HttpError(500, error?.message ?? "Could not save the call.");

  const admin = createAdminClient();
  for (let i = 0; i < lines.length; i += 500) {
    await admin.from("transcript_lines").insert(lines.slice(i, i + 500).map((l) => ({
      call_id: call.id, speaker: l.speaker, text: String(l.text).slice(0, 4000),
      t_start_ms: Number.isFinite(l.t_start_ms) ? Math.round(l.t_start_ms!) : null,
      t_end_ms: Number.isFinite(l.t_end_ms) ? Math.round(l.t_end_ms!) : null,
    })));
  }
  const insights = (rec?.insights ?? []).filter((x) => x && typeof x === "object").slice(-50);
  if (insights.length) await admin.from("insights").insert(insights.map((data) => ({ call_id: call.id, data })));

  const nowIso = new Date(now).toISOString();
  await me.db.from("followups").update({ status: "done", done_at: nowIso, done_call_id: call.id }).eq("lead_id", lead.id).eq("status", "open");
  const closed = (CLOSED_STATUSES as readonly string[]).includes(result.status);
  await me.db.from("leads").update({
    status: result.status, attempts: result.attempts, last_contact_at: nowIso, last_outcome: outcome, updated_at: nowIso,
    ...(interest ? { temperature: interest } : {}),
    ...(OUTCOMES[outcome].connected && summary ? { last_summary: summary.slice(0, 500) } : {}),
    ...(flagged && !closed ? { flagged: true } : {}),
    ...(closed ? { flagged: false } : {}),
  }).eq("id", lead.id);
  let followup = null;
  if (result.followup) {
    const src = result.followup.source === "rep" && body.followup_source === "ai" ? "ai" : result.followup.source;
    const { data } = await me.db.from("followups").insert({
      lead_id: lead.id, rep_id: lead.owner_id ?? me.id, due_at: new Date(result.followup.due_at).toISOString(),
      note: result.followup.note, source: src, created_by_call: call.id,
    }).select(FOLLOWUP_COLS).single();
    followup = data ? followupOut(data) : null;
  }
  return { call: callOut(call), followup };
}

// ---- Vani -----------------------------------------------------------------------------------
interface VLine { speaker: "rep" | "customer"; text: string; level_dbfs?: number | null; wpm?: number | null; overlap?: boolean; read?: { emotion?: string; intent?: string; sentiment?: number } | null }

const lineText = (l: VLine, i: number) => {
  const meas = { level_dbfs: l.level_dbfs == null ? null : Math.round(l.level_dbfs), wpm: l.wpm == null ? null : Math.round(l.wpm), overlap: !!l.overlap };
  let s = `[${i + 1}] ${l.speaker === "rep" ? "Rep" : "Customer"}: ${String(l.text).slice(0, 1500)}  ${JSON.stringify(meas)}`;
  if (l.read?.emotion) s += `  read=${l.read.emotion}/${l.read.intent}`;
  return s;
};

async function vaniRead(body: Body) {
  const line = body.line as VLine;
  if (!line?.text) throw new HttpError(400, "No line to read.");
  const context = ((body.context ?? []) as VLine[]).slice(-12);
  const prompt = `Earlier in the call:\n${context.map(lineText).join("\n") || "(start of call)"}\n\nUtterance to read:\n${lineText(line, context.length)}`;
  const read = await ask<Record<string, unknown>>(UTTERANCE_SYSTEM, prompt, UTTERANCE_SCHEMA, "low", 4000);
  if (!read) return { read: null };
  return { read: { ...read, intensity: clamp(read.intensity, 0, 1), sentiment: clamp(read.sentiment, -1, 1) } };
}

async function vaniInsight(me: DesktopUser, body: Body) {
  const lines = ((body.lines ?? []) as VLine[]).slice(-60);
  if (!lines.some((l) => l.speaker === "customer")) return { insight: null };
  let passages: Passage[] = [];
  let projectName: string | null = null;
  if (body.lead_id) {
    const lead = await leadFor(me, Number(body.lead_id)).catch(() => null);
    if (lead?.project_id) {
      projectName = lead.project?.name ?? null;
      const asked = lines.filter((l) => l.speaker === "customer").slice(-2).map((l) => l.text).join(" ");
      try { passages = (await searchProject(me.db, me.token, lead.project_id, asked, 4)).filter((p) => p.similarity >= 0.78); } catch { passages = []; }
    }
  }
  const docs = passages.length
    ? `\n\nPassages from the ${projectName ?? "project"} documents:\n${passages.map((p, i) => `[${i + 1}] (${p.document_name}) ${p.content}`).join("\n\n")}`
    : "";
  const prompt = `Talk-time so far: ${JSON.stringify(body.talk ?? {})}${docs}\n\nTranscript:\n${lines.map(lineText).join("\n")}`;
  const insight = await ask<Record<string, unknown>>(CALL_SYSTEM, prompt, CALL_SCHEMA, "medium", 8000);
  if (!insight) return { insight: null };
  return { insight: { ...insight, talk: body.talk ?? null, sources: passages.map((p, i) => ({ n: i + 1, document: p.document_name })) } };
}

const leadContext = (l: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!l) return "Lead: unknown caller";
  const bits = [`Lead: ${l.name}`];
  for (const k of ["company", "city", "source"]) if (l[k]) bits.push(`${k}: ${l[k]}`);
  if (l.project?.name) bits.push(`project: ${l.project.name}`);
  if (l.last_summary) bits.push(`previous call summary: ${l.last_summary}`);
  return bits.join(" | ");
};

function draftOut(d: Body) {
  let followup_ts: number | null = null;
  if (typeof d.followup_at === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(d.followup_at)) {
    const t = new Date(`${d.followup_at.slice(0, 16)}:00+05:30`).getTime();
    if (Number.isFinite(t)) followup_ts = t / 1000;
  }
  return { ...d, followup_ts, source: "claude" };
}

const EMPTY_DRAFT = { summary: "", outcome: null, interest: null, next_step: "", followup_at: null, followup_ts: null, followup_reason: null, buying_signals: [], objections: [], chance: false, source: "none" };

async function draft(me: DesktopUser, body: Body) {
  const lead = body.lead_id ? await leadFor(me, Number(body.lead_id)).catch(() => null) : null;
  const lines = ((body.lines ?? []) as VLine[]).slice(-400);
  const base = { duration_s: typeof body.duration_s === "number" ? body.duration_s : null, lead: lead ? leadOut(lead) : null };
  if (!lines.length) return { ...EMPTY_DRAFT, ...base, note: "Nothing was transcribed in this call." };
  const text = lines.map((l) => `${l.speaker === "rep" ? "Rep" : "Customer"}: ${l.text}` + (l.read?.emotion ? `  [${l.read.emotion}, sentiment ${Number(l.read.sentiment ?? 0).toFixed(1)}]` : "")).join("\n");
  const prompt = `${leadContext(lead)}\n\nLast live read by Vani: ${body.last_insight ? JSON.stringify(body.last_insight) : "none"}\n\nTranscript (Rep = our salesperson, Customer = the prospect):\n${text}\n\nFill in the wrap-up.`;
  try {
    const d = await ask<Body>(wrapupSystem(), prompt, WRAPUP_SCHEMA, "low", 8000);
    return d ? { ...draftOut(d), ...base } : { ...EMPTY_DRAFT, ...base, note: "Vani could not draft this call; fill it in yourself." };
  } catch (e) {
    if (e instanceof VaniError) return { ...EMPTY_DRAFT, ...base, note: e.message };
    throw e;
  }
}

async function readNote(me: DesktopUser, body: Body) {
  const note = clean(body.note, 4000);
  if (!note) return EMPTY_DRAFT;
  const lead = body.lead_id ? await leadFor(me, Number(body.lead_id)).catch(() => null) : null;
  const outcome = OUTCOMES[body.outcome] ? body.outcome : null;
  const prompt = `${leadContext(lead)}\n\nThe rep took this call WITHOUT recording it${outcome ? ` and chose the outcome ${outcome}` : ""}. Their note:\n"""${note}"""\n\nTurn the note into the wrap-up. Keep the rep's facts; tidy the wording.`;
  try {
    const d = await ask<Body>(wrapupSystem(), prompt, WRAPUP_SCHEMA, "low", 8000);
    return d ? draftOut(d) : { ...EMPTY_DRAFT, summary: note, note: "Vani could not read this note." };
  } catch (e) {
    if (e instanceof VaniError) return { ...EMPTY_DRAFT, summary: note, note: e.message };
    throw e;
  }
}

// ---- speech-to-text key, recordings, updates -------------------------------------------------
/** A Deepgram key that lives an hour. The master key never leaves the server. */
async function sttToken() {
  const { data: key } = await createAdminClient().rpc("get_api_key", { p_provider: "deepgram" });
  if (!key) throw new HttpError(503, "Transcription is off: an admin needs to add the Deepgram key in Settings, API keys.");
  const r = await fetch("https://api.deepgram.com/v1/auth/grant", {
    method: "POST",
    headers: { Authorization: `Token ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ttl_seconds: 3600 }),
  });
  if (r.status === 401 || r.status === 403) throw new HttpError(503, "Deepgram refused the key (it needs Member access or higher). An admin should check it in Settings, API keys.");
  if (!r.ok) throw new HttpError(502, `Deepgram error ${r.status}.`);
  const j = (await r.json()) as { access_token: string; expires_in?: number };
  return { token: j.access_token, expires_in: j.expires_in ?? 3600 };
}

async function recordingUploadUrl(me: DesktopUser, body: Body) {
  const bytes = Number(body.bytes ?? 0);
  if (!(bytes > 0) || bytes > 200 * 1024 * 1024) throw new HttpError(400, "Recording size is not valid.");
  const month = new Date().toISOString().slice(0, 7);
  const path = `${me.id}/${month}/${crypto.randomUUID()}.ogg`;
  const { data, error } = await createAdminClient().storage.from("recordings").createSignedUploadUrl(path);
  if (error || !data) throw new HttpError(500, error?.message ?? "Could not prepare the upload.");
  return { path, signed_url: data.signedUrl, token: data.token };
}

/** Tauri updater manifest for the newest signed release. */
async function updatesLatest(current: string | null) {
  const admin = createAdminClient();
  const { data: rel } = await admin.from("app_releases").select("version, notes, installer_path, signature, published_at")
    .not("signature", "is", null).order("published_at", { ascending: false }).limit(1).maybeSingle();
  if (!rel?.signature) return new NextResponse(null, { status: 204, headers: CORS });
  if (current && !newer(rel.version, current)) return new NextResponse(null, { status: 204, headers: CORS });
  const { data: signed } = await admin.storage.from("releases").createSignedUrl(rel.installer_path, 3600);
  if (!signed) throw new HttpError(500, "Could not sign the download.");
  return json({
    version: rel.version, notes: rel.notes ?? "", pub_date: rel.published_at,
    platforms: { "windows-x86_64": { signature: rel.signature, url: signed.signedUrl } },
  });
}

function newer(a: string, b: string) {
  const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
}
