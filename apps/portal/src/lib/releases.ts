import "server-only";
import { createAdminClient, createClient } from "@/lib/supabase/server";

export interface Release {
  id: number; version: string; notes: string | null; installer_path: string; installer_bytes: number | null;
  signature: string | null; published_at: string;
}

export async function latestRelease(): Promise<Release | null> {
  const { data } = await (await createClient()).from("app_releases").select("*").order("published_at", { ascending: false }).limit(1).maybeSingle();
  return (data as Release | null) ?? null;
}

/** A one-hour link that downloads the installer under its own file name. */
export async function downloadUrl(r: Release): Promise<string | null> {
  const name = r.installer_path.split("/").pop()!;
  const { data } = await createAdminClient().storage.from("releases").createSignedUrl(r.installer_path, 3600, { download: name });
  return data?.signedUrl ?? null;
}

export function fmtBytes(n: number | null | undefined) {
  if (!n) return "-";
  return n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}
