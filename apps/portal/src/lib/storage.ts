import "server-only";
import { createAdminClient, createClient } from "./supabase/server";

export const BUCKETS: Record<string, string> = { recordings: "Call recordings", documents: "Project documents", releases: "Desktop app installers" };
/** About 32 kbps stereo Opus: what one hour of calls takes. */
export const BYTES_PER_HOUR = 14.4 * 1_000_000;

export interface Usage {
  quota: number;
  alertPercent: number;
  used: number;
  percent: number;
  buckets: { bucket: string; label: string; files: number; bytes: number }[];
}

/** Storage used per bucket against the plan's quota. Admin session only (the database checks). */
export async function getUsage(): Promise<Usage | null> {
  const db = await createClient();
  const [{ data: rows, error }, { data: setting }] = await Promise.all([
    db.rpc("storage_usage"),
    db.from("app_settings").select("value").eq("key", "storage").maybeSingle(),
  ]);
  if (error || !rows) return null;
  const cfg = (setting?.value ?? {}) as { quota_bytes?: number; alert_percent?: number };
  const quota = cfg.quota_bytes ?? 1024 ** 3;
  const buckets = (rows as { bucket: string; files: number; bytes: number }[]).map((r) => ({
    bucket: r.bucket, label: BUCKETS[r.bucket] ?? r.bucket, files: Number(r.files), bytes: Number(r.bytes),
  }));
  const used = buckets.reduce((s, b) => s + b.bytes, 0);
  return { quota, alertPercent: cfg.alert_percent ?? 95, used, percent: Math.round((used / quota) * 1000) / 10, buckets };
}

export const fmtBytes = (n: number) =>
  n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`;

/** "2026-12" for a call, in India time (where the team works). */
export const monthOf = (iso: string) => new Date(new Date(iso).getTime() + 5.5 * 3600_000).toISOString().slice(0, 7);

/** A readable, safe file name for a call's recording. */
export function recordingName(c: { id: number; call_at: string; lead?: string | null; rep?: string | null }) {
  const ist = new Date(new Date(c.call_at).getTime() + 5.5 * 3600_000).toISOString();
  const when = `${ist.slice(0, 10)} ${ist.slice(11, 13)}${ist.slice(14, 16)}`;
  const who = [c.lead, c.rep].filter(Boolean).join(" - ");
  return `${when} ${who} (call ${c.id}).ogg`.replace(/[\\/:*?"<>|]+/g, "_").replace(/\s+/g, " ").trim();
}

// ---- Google Drive ----------------------------------------------------------------------------
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const ROOT_FOLDER = "DialTap recordings";

export interface DriveSettings { client_id?: string; email?: string; connected_at?: string; root_folder_id?: string }

export async function driveSettings(): Promise<DriveSettings> {
  const { data } = await createAdminClient().from("app_settings").select("value").eq("key", "google_drive").maybeSingle();
  return (data?.value ?? {}) as DriveSettings;
}

export async function saveDriveSettings(patch: Partial<DriveSettings> | null) {
  const admin = createAdminClient();
  const value = patch === null ? {} : { ...(await driveSettings()), ...patch };
  const { error } = await admin.from("app_settings").upsert({ key: "google_drive", value, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
}

async function secret(provider: string): Promise<string | null> {
  const { data } = await createAdminClient().rpc("get_api_key", { p_provider: provider });
  return (data as string | null) ?? null;
}

export class DriveError extends Error {}

/** A fresh Drive access token from the stored refresh token. */
export async function driveToken(): Promise<string> {
  const s = await driveSettings();
  const [clientSecret, refresh] = await Promise.all([secret("google_client_secret"), secret("google_refresh_token")]);
  if (!s.client_id || !clientSecret || !refresh) throw new DriveError("Google Drive is not connected.");
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: s.client_id, client_secret: clientSecret, refresh_token: refresh, grant_type: "refresh_token" }),
  });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; error?: string };
  if (!r.ok || !j.access_token) {
    throw new DriveError(j.error === "invalid_grant" ? "Google Drive access was withdrawn. Connect it again." : `Google refused the Drive sign-in (${j.error ?? r.status}).`);
  }
  return j.access_token;
}

async function drive<T>(token: string, url: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
  if (!r.ok) {
    const j = (await r.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new DriveError(`Google Drive: ${j.error?.message ?? r.status}`);
  }
  return r.json() as Promise<T>;
}

/** Finds or creates a folder (by name, under a parent) among the files this app made. */
export async function driveFolder(token: string, name: string, parent?: string): Promise<string> {
  const q = [`name = '${name.replace(/'/g, "\\'")}'`, "mimeType = 'application/vnd.google-apps.folder'", "trashed = false", parent ? `'${parent}' in parents` : null]
    .filter(Boolean).join(" and ");
  const found = await drive<{ files: { id: string }[] }>(token, `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=1`);
  if (found.files[0]) return found.files[0].id;
  const made = await drive<{ id: string }>(token, "https://www.googleapis.com/drive/v3/files?fields=id", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, mimeType: "application/vnd.google-apps.folder", ...(parent ? { parents: [parent] } : {}) }),
  });
  return made.id;
}

/** Uploads one file into a folder; returns its id and a link to open it in Drive. */
export async function driveUpload(token: string, folderId: string, name: string, data: Blob, mime: string) {
  const boundary = `dialtap${crypto.randomUUID().replace(/-/g, "")}`;
  const meta = JSON.stringify({ name, parents: [folderId], mimeType: mime });
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n`,
    `--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`, data, `\r\n--${boundary}--`,
  ]);
  return drive<{ id: string; webViewLink: string; size?: string }>(token,
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink,size", {
      method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body,
    });
}
