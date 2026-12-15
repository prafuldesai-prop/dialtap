/** DialTap cloud: Supabase sign-in (session kept in this app's storage, refreshed automatically). */
import { createClient, isAuthRetryableFetchError } from "@supabase/supabase-js";

export const PORTAL = (import.meta.env.VITE_PORTAL_URL as string | undefined)?.replace(/\/+$/, "") ?? "";

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL as string,
  import.meta.env.VITE_SUPABASE_ANON_KEY as string,
  { auth: { persistSession: true, autoRefreshToken: true, storageKey: "dialtap.auth" } },
);

/** Supabase could not be reached: the rep is still signed in, just offline for now. */
export class OfflineError extends Error {}

/** A valid access token for the portal API, or null when signed out. Throws OfflineError when offline. */
export async function accessToken(): Promise<string | null> {
  const { data, error } = await supabase.auth.getSession();
  if (!data.session && error && isAuthRetryableFetchError(error)) throw new OfflineError(error.message);
  return data.session?.access_token ?? null;
}

/** After a 401, one fresh token before deciding the rep is signed out. Throws OfflineError when offline. */
export async function refreshedToken(): Promise<string | null> {
  const { data, error } = await supabase.auth.refreshSession();
  if (!data.session && error && isAuthRetryableFetchError(error)) throw new OfflineError(error.message);
  return data.session?.access_token ?? null;
}
