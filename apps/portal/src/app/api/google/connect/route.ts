import { NextResponse, type NextRequest } from "next/server";
import { getMe } from "@/lib/auth";
import { DRIVE_SCOPE, driveSettings } from "@/lib/storage";

/** Admin clicks "Connect Google Drive": send them to Google's consent screen. */
export async function GET(req: NextRequest) {
  const origin = req.nextUrl.origin;
  const me = await getMe();
  if (!me || me.role !== "admin" || !me.active) return NextResponse.redirect(`${origin}/login`);
  const { client_id } = await driveSettings();
  if (!client_id) return NextResponse.redirect(`${origin}/settings/storage?drive_error=${encodeURIComponent("Save the Google client ID and secret first.")}`);
  const state = crypto.randomUUID();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id, redirect_uri: `${origin}/api/google/callback`, response_type: "code", scope: DRIVE_SCOPE,
    access_type: "offline", prompt: "consent", include_granted_scopes: "true", state,
  }).toString();
  const res = NextResponse.redirect(url.toString());
  res.cookies.set("g_oauth_state", state, { httpOnly: true, secure: origin.startsWith("https"), sameSite: "lax", maxAge: 600, path: "/api/google" });
  return res;
}
