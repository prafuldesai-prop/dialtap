"use server";
import { redirect } from "next/navigation";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import type { FormState } from "@/lib/form";

/** Creates the very first admin. Refused once any admin exists. */
export async function createFirstAdmin(_: FormState, form: FormData): Promise<FormState> {
  const admin = createAdminClient();
  const { count } = await admin.from("profiles").select("id", { count: "exact", head: true }).eq("role", "admin");
  if (count) return { error: "An admin already exists. Sign in instead." };
  const full_name = String(form.get("full_name") ?? "").trim();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  if (!full_name || !email) return { error: "Enter your name and email." };
  if (password.length < 10) return { error: "Use a password of at least 10 characters." };
  if (password !== String(form.get("confirm") ?? "")) return { error: "The two passwords don't match." };
  const { error } = await admin.auth.admin.createUser({
    email, password, email_confirm: true,
    user_metadata: { full_name },
    app_metadata: { role: "admin" },
  });
  if (error) return { error: error.message };
  const supabase = await createClient();
  await supabase.auth.signInWithPassword({ email, password });
  redirect("/dashboard");
}
