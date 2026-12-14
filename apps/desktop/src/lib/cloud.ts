/** DialTap cloud: Supabase sign-in (session kept in this app's storage, refreshed automatically). */
import { createClient } from "@supabase/supabase-js";

export const PORTAL = (import.meta.env.VITE_PORTAL_URL as string | undefined)?.replace(/\/+$/, "") ?? "";

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL as string,
  import.meta.env.VITE_SUPABASE_ANON_KEY as string,
  { auth: { persistSession: true, autoRefreshToken: true, storageKey: "dialtap.auth" } },
);

/** A valid access token for the portal API, or null when signed out. */
export async function accessToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}
