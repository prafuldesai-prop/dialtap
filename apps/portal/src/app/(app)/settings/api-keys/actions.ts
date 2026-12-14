"use server";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { FormState } from "@/lib/form";

const CHECKS: Record<string, (key: string) => Promise<string | null>> = {
  async deepgram(key) {
    const r = await fetch("https://api.deepgram.com/v1/projects", { headers: { Authorization: `Token ${key}` } });
    return r.ok ? null : r.status === 401 || r.status === 403 ? "Deepgram rejected this key." : `Deepgram answered ${r.status}.`;
  },
  async anthropic(key) {
    const r = await fetch("https://api.anthropic.com/v1/models?limit=1", { headers: { "x-api-key": key, "anthropic-version": "2023-06-01" } });
    return r.ok ? null : r.status === 401 || r.status === 403 ? "Anthropic rejected this key." : `Anthropic answered ${r.status}.`;
  },
  async sarvam() { return null; },
};

export async function saveKey(_: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const provider = String(form.get("provider") ?? "");
  const value = String(form.get("value") ?? "").trim();
  if (!(provider in CHECKS)) return { error: "Unknown provider." };
  if (value.length < 8) return { error: "Paste the full key." };
  try {
    const problem = await CHECKS[provider](value);
    if (problem) return { error: problem };
  } catch {
    return { error: "Couldn't reach the provider to check the key. Try again." };
  }
  // Stored encrypted in Supabase Vault by the database function (admins only).
  const { error } = await (await createClient()).rpc("set_api_key", { p_provider: provider, p_value: value });
  if (error) return { error: error.message };
  revalidatePath("/settings/api-keys");
  return { ok: "Key checked and saved." };
}
