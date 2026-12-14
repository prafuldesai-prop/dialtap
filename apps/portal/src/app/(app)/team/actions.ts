"use server";
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import type { FormState } from "@/lib/form";

/** Readable one-time password, e.g. "Kp7m-Qx3t-Wn9d". The person must change it at first sign-in. */
function tempPassword() {
  const abc = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  const b = randomBytes(12);
  const s = Array.from(b, (x) => abc[x % abc.length]).join("");
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}

export async function createMember(_: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const full_name = String(form.get("full_name") ?? "").trim();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const role = form.get("role") === "admin" ? "admin" : "rep";
  if (!full_name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "Enter a name and a valid email." };
  const password = tempPassword();
  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.createUser({
    email, password, email_confirm: true,
    user_metadata: { full_name },
    app_metadata: { role, must_change_password: true },
  });
  if (error || !data.user) return { error: error?.message.includes("already") ? "Someone already has that email." : error?.message ?? "Could not create the account." };
  // Supabase adds app_metadata after the insert trigger runs, so set role and first-sign-in flag here.
  const { error: pErr } = await admin.from("profiles").update({ role, full_name, must_change_password: true }).eq("id", data.user.id);
  if (pErr) return { error: pErr.message };
  revalidatePath("/team");
  return { ok: `${full_name} can now sign in with ${email}.`, secret: password };
}

export async function resetPassword(userId: string): Promise<FormState> {
  await requireAdmin();
  const admin = createAdminClient();
  const password = tempPassword();
  const { error } = await admin.auth.admin.updateUserById(userId, { password });
  if (error) return { error: error.message };
  await admin.from("profiles").update({ must_change_password: true }).eq("id", userId);
  return { ok: "Password reset.", secret: password };
}

export async function setActive(userId: string, active: boolean): Promise<FormState> {
  const me = await requireAdmin();
  if (userId === me.id) return { error: "You can't switch off your own account." };
  const admin = createAdminClient();
  await admin.from("profiles").update({ active }).eq("id", userId);
  // Switched-off people are signed out everywhere.
  await admin.auth.admin.updateUserById(userId, { ban_duration: active ? "none" : "876000h" });
  revalidatePath("/team");
  return { ok: active ? "Account switched on." : "Account switched off." };
}

export async function setRole(userId: string, role: "admin" | "rep"): Promise<FormState> {
  const me = await requireAdmin();
  if (userId === me.id) return { error: "You can't change your own role." };
  await createAdminClient().from("profiles").update({ role }).eq("id", userId);
  revalidatePath("/team");
  return { ok: "Role changed." };
}
