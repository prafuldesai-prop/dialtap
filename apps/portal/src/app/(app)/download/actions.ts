"use server";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient, createClient } from "@/lib/supabase/server";

const MAX = 50 * 1024 * 1024; // Supabase free plan: 50 MB per file
const SEMVER = /^\d+\.\d+\.\d+$/;

export async function prepareUpload(version: string, fileName: string, size: number): Promise<{ error?: string; path?: string; token?: string }> {
  await requireAdmin();
  version = version.trim();
  if (!SEMVER.test(version)) return { error: "Version must look like 1.2.3." };
  if (!/\.(exe|msi)$/i.test(fileName)) return { error: "Choose the Windows installer (.exe or .msi)." };
  if (size > MAX) return { error: "The installer is over 50 MB, the most Supabase allows per file." };
  const db = await createClient();
  const { count } = await db.from("app_releases").select("id", { count: "exact", head: true }).eq("version", version);
  if (count) return { error: `Version ${version} is already published. Raise the version number.` };
  const path = `windows/${version}/${fileName.replace(/[^\w.\-]+/g, "_")}`;
  const { data, error } = await createAdminClient().storage.from("releases").createSignedUploadUrl(path, { upsert: true });
  if (error || !data) return { error: error?.message ?? "Couldn't start the upload." };
  return { path, token: data.token };
}

export async function publishRelease(input: { version: string; notes: string; path: string; signature: string }): Promise<{ error?: string; ok?: string }> {
  const me = await requireAdmin();
  const version = input.version.trim();
  if (!SEMVER.test(version) || !input.path.startsWith(`windows/${version}/`)) return { error: "Upload details don't match the version." };
  const admin = createAdminClient();
  const dir = input.path.slice(0, input.path.lastIndexOf("/"));
  const name = input.path.slice(dir.length + 1);
  const { data: files } = await admin.storage.from("releases").list(dir);
  const file = files?.find((f) => f.name === name);
  if (!file) return { error: "The installer didn't finish uploading. Try again." };
  const { error } = await (await createClient()).from("app_releases").insert({
    version, notes: input.notes.trim() || null, installer_path: input.path,
    installer_bytes: (file.metadata as { size?: number } | null)?.size ?? null,
    signature: input.signature.trim() || null, published_by: me.id,
  });
  if (error) return { error: error.message };
  revalidatePath("/download");
  revalidatePath("/dashboard");
  return { ok: `Version ${version} is published. Reps can download it now.` };
}

export async function removeRelease(id: number): Promise<{ error?: string }> {
  await requireAdmin();
  const db = await createClient();
  const { data } = await db.from("app_releases").select("installer_path").eq("id", id).maybeSingle();
  if (!data) return { error: "Not found." };
  await createAdminClient().storage.from("releases").remove([data.installer_path]);
  const { error } = await db.from("app_releases").delete().eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/download");
  revalidatePath("/dashboard");
  return {};
}
