import { NextResponse, type NextRequest } from "next/server";
import { getMe } from "@/lib/auth";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { DriveError, ROOT_FOLDER, driveFolder, driveSettings, saveDriveSettings } from "@/lib/storage";

/** Google sends the admin back here with a one-time code: swap it for a refresh token and keep it in Vault. */
export async function GET(req: NextRequest) {
  const origin = req.nextUrl.origin;
  const back = (q: string) => {
    const res = NextResponse.redirect(`${origin}/settings/storage?${q}`);
    res.cookies.delete({ name: "g_oauth_state", path: "/api/google" });
    return res;
  };
  const fail = (msg: string) => back(`drive_error=${encodeURIComponent(msg)}`);

  const me = await getMe();
  if (!me || me.role !== "admin" || !me.active) return NextResponse.redirect(`${origin}/login`);
  const p = req.nextUrl.searchParams;
  if (p.get("error")) return fail(p.get("error") === "access_denied" ? "Google Drive access was not allowed." : `Google said: ${p.get("error")}`);
  const state = req.cookies.get("g_oauth_state")?.value;
  if (!state || state !== p.get("state")) return fail("The Google sign-in expired or did not match. Try Connect again.");
  const code = p.get("code");
  if (!code) return fail("Google did not send a sign-in code.");

  const { client_id } = await driveSettings();
  const { data: clientSecret } = await createAdminClient().rpc("get_api_key", { p_provider: "google_client_secret" });
  if (!client_id || !clientSecret) return fail("Save the Google client ID and secret first.");

  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id, client_secret: clientSecret as string, redirect_uri: `${origin}/api/google/callback`, grant_type: "authorization_code" }),
  });
  const tok = (await r.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; scope?: string; error?: string; error_description?: string };
  if (!r.ok || !tok.access_token) return fail(`Google refused the sign-in: ${tok.error_description ?? tok.error ?? r.status}.`);
  if (!tok.refresh_token) return fail("Google did not give lasting access. Remove DialTap from your Google account's third-party access, then Connect again.");
  if (!tok.scope?.includes("drive.file")) return fail("Drive access was not ticked on Google's screen. Connect again and allow it.");

  try {
    const about = await fetch("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)", { headers: { Authorization: `Bearer ${tok.access_token}` } });
    const email = ((await about.json().catch(() => ({}))) as { user?: { emailAddress?: string } }).user?.emailAddress ?? null;
    const root = await driveFolder(tok.access_token, ROOT_FOLDER);
    // Stored encrypted by the database (admin session), like the other keys.
    const { error } = await (await createClient()).rpc("set_api_key", { p_provider: "google_refresh_token", p_value: tok.refresh_token });
    if (error) return fail(error.message);
    await saveDriveSettings({ email: email ?? undefined, connected_at: new Date().toISOString(), root_folder_id: root });
  } catch (e) {
    return fail(e instanceof DriveError ? e.message : "Could not finish connecting Google Drive.");
  }
  return back("drive=connected");
}
