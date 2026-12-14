"use server";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { DriveError, ROOT_FOLDER, driveFolder, driveSettings, driveToken, driveUpload, monthOf, recordingName, saveDriveSettings } from "@/lib/storage";
import type { FormState } from "@/lib/form";

const MONTH = /^\d{4}-\d{2}$/;

interface CallRow { id: number; call_at: string; recording_path: string; recording_bytes: number | null; lead: { name: string } | { name: string }[] | null; rep: { full_name: string } | { full_name: string }[] | null }
const one = <T,>(x: T | T[] | null) => (Array.isArray(x) ? x[0] ?? null : x);

/** Recorded calls (still in DialTap storage) whose month is in the list. */
async function recordedCalls(months: string[], ids?: number[]): Promise<CallRow[]> {
  if (!months.every((m) => MONTH.test(m))) throw new Error("Bad month.");
  const db = createAdminClient();
  let q = db.from("calls").select("id, call_at, recording_path, recording_bytes, lead:leads(name), rep:profiles(full_name)")
    .not("recording_path", "is", null).order("call_at").limit(5000);
  if (ids) q = q.in("id", ids);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as CallRow[]).filter((c) => ids || months.includes(monthOf(c.call_at)));
}

const nameOf = (c: CallRow) => recordingName({ id: c.id, call_at: c.call_at, lead: one(c.lead)?.name, rep: one(c.rep)?.full_name });

// ---- ZIP download ------------------------------------------------------------------------------
export interface ZipFile { id: number; name: string; url: string; bytes: number | null }

/** Short-lived links to each recording in the chosen months, for the browser to put in a ZIP. */
export async function listForZip(months: string[]): Promise<{ files?: ZipFile[]; error?: string }> {
  await requireAdmin();
  try {
    const calls = await recordedCalls(months);
    if (!calls.length) return { error: "No recordings in those months." };
    const { data, error } = await createAdminClient().storage.from("recordings").createSignedUrls(calls.map((c) => c.recording_path), 3600);
    if (error || !data) return { error: error?.message ?? "Could not prepare the files." };
    return { files: calls.map((c, i) => ({ id: c.id, name: nameOf(c), url: data[i]?.signedUrl ?? "", bytes: c.recording_bytes })).filter((f) => f.url) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** After the admin saved the ZIP: remove those recordings from DialTap storage. Cannot be undone. */
export async function removeAfterZip(ids: number[]): Promise<{ removed?: number; error?: string }> {
  await requireAdmin();
  if (!ids.length || ids.length > 5000 || !ids.every(Number.isInteger)) return { error: "Nothing to remove." };
  const db = createAdminClient();
  const calls = await recordedCalls([], ids);
  if (!calls.length) return { removed: 0 };
  const { error } = await db.storage.from("recordings").remove(calls.map((c) => c.recording_path));
  if (error) return { error: error.message };
  const { error: upErr } = await db.from("calls")
    .update({ recording_path: null, archived_to: "zip", archived_at: new Date().toISOString() })
    .in("id", calls.map((c) => c.id));
  if (upErr) return { error: upErr.message };
  revalidatePath("/settings/storage");
  return { removed: calls.length };
}

// ---- Google Drive ------------------------------------------------------------------------------
/** The calls to move, so the page can send them a few at a time and show progress. */
export async function listForDrive(months: string[]): Promise<{ ids?: number[]; error?: string }> {
  await requireAdmin();
  try {
    const calls = await recordedCalls(months);
    return calls.length ? { ids: calls.map((c) => c.id) } : { error: "No recordings in those months." };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** Moves a few recordings to Drive: upload, check, record the link, then delete from DialTap storage. */
export async function moveToDrive(ids: number[]): Promise<{ moved: number; failed: { id: number; error: string }[]; fatal?: string }> {
  await requireAdmin();
  if (!ids.length || ids.length > 10 || !ids.every(Number.isInteger)) return { moved: 0, failed: [], fatal: "Bad request." };
  const db = createAdminClient();
  let token: string;
  let root: string;
  try {
    token = await driveToken();
    const s = await driveSettings();
    root = s.root_folder_id ?? (await driveFolder(token, ROOT_FOLDER));
  } catch (e) {
    return { moved: 0, failed: [], fatal: e instanceof Error ? e.message : String(e) };
  }
  const folders = new Map<string, string>();
  const failed: { id: number; error: string }[] = [];
  let moved = 0;
  for (const c of await recordedCalls([], ids)) {
    try {
      const month = monthOf(c.call_at);
      if (!folders.has(month)) folders.set(month, await driveFolder(token, month, root));
      const { data: file, error: dlErr } = await db.storage.from("recordings").download(c.recording_path);
      if (dlErr || !file) throw new Error(`could not read it from storage (${dlErr?.message ?? "missing"})`);
      const up = await driveUpload(token, folders.get(month)!, nameOf(c), file, "audio/ogg");
      if (up.size && Number(up.size) !== file.size) throw new Error("Drive stored a different size; kept in DialTap");
      const { error: upErr } = await db.from("calls")
        .update({ recording_path: null, archived_to: "drive", archived_at: new Date().toISOString(), drive_file_id: up.id, drive_link: up.webViewLink })
        .eq("id", c.id);
      if (upErr) throw new Error(upErr.message);
      // Only now, with the copy in Drive and the link saved, remove it from DialTap storage.
      await db.storage.from("recordings").remove([c.recording_path]);
      moved++;
    } catch (e) {
      if (e instanceof DriveError && /access|connect/i.test(e.message)) return { moved, failed, fatal: e.message };
      failed.push({ id: c.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  revalidatePath("/settings/storage");
  return { moved, failed };
}

/** Step 1 of connecting Drive: the admin's Google OAuth client. */
export async function saveGoogleClient(_: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const clientId = String(form.get("client_id") ?? "").trim();
  const clientSecret = String(form.get("client_secret") ?? "").trim();
  if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId)) return { error: "The client ID ends in .apps.googleusercontent.com. Copy it from Google Cloud, Credentials." };
  if (clientSecret.length < 10) return { error: "Paste the client secret too." };
  const { error } = await (await createClient()).rpc("set_api_key", { p_provider: "google_client_secret", p_value: clientSecret });
  if (error) return { error: error.message };
  await saveDriveSettings({ client_id: clientId });
  revalidatePath("/settings/storage");
  return { ok: "Saved. Now connect the Google account that should keep the recordings." };
}

/** Forget the Google account (recordings already in Drive stay there). */
export async function disconnectDrive(): Promise<{ error?: string }> {
  await requireAdmin();
  const { data: refresh } = await createAdminClient().rpc("get_api_key", { p_provider: "google_refresh_token" });
  if (refresh) await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refresh as string)}`, { method: "POST" }).catch(() => {});
  const { error } = await (await createClient()).rpc("delete_api_key", { p_provider: "google_refresh_token" });
  if (error) return { error: error.message };
  const { client_id } = await driveSettings();
  await saveDriveSettings(null);
  if (client_id) await saveDriveSettings({ client_id });
  revalidatePath("/settings/storage");
  return {};
}
