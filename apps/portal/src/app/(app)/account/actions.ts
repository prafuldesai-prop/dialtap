"use server";
import { redirect } from "next/navigation";
import { requireMe } from "@/lib/auth";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import type { FormState } from "@/lib/form";

export async function changePassword(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireMe();
  const password = String(form.get("password") ?? "");
  if (password.length < 10) return { error: "Use at least 10 characters." };
  if (password !== String(form.get("confirm") ?? "")) return { error: "The two passwords don't match." };
  const { error } = await (await createClient()).auth.updateUser({ password });
  if (error) return { error: error.message.includes("different") ? "Choose a password different from the temporary one." : error.message };
  if (me.must_change_password) {
    await createAdminClient().from("profiles").update({ must_change_password: false }).eq("id", me.id);
    redirect("/dashboard");
  }
  return { ok: "Password changed." };
}
