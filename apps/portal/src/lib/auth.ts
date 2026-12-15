import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { createClient } from "./supabase/server";

export type Role = "admin" | "rep";
export interface Me {
  id: string;
  email: string;
  full_name: string;
  role: Role;
  active: boolean;
  must_change_password: boolean;
}

/** The signed-in person's profile, or null. Cached per request. */
export const getMe = cache(async (): Promise<Me | null> => {
  const supabase = await createClient();
  const { data: auth, error } = await supabase.auth.getUser();
  // Supabase unreachable: show an error the person can retry, never the sign-in page.
  if (error && isAuthRetryableFetchError(error)) throw new Error("Could not reach the sign-in service. Try again in a moment.");
  if (!auth.user) return null;
  const { data } = await supabase
    .from("profiles")
    .select("id, email, full_name, role, active, must_change_password")
    .eq("id", auth.user.id)
    .single();
  return (data as Me) ?? null;
});

export async function requireMe(): Promise<Me> {
  const me = await getMe();
  if (!me || !me.active) redirect("/login");
  return me;
}

export async function requireAdmin(): Promise<Me> {
  const me = await requireMe();
  if (me.role !== "admin") redirect("/dashboard");
  return me;
}

export function displayName(p: { full_name: string; email: string }) {
  return p.full_name?.trim() || p.email.split("@")[0];
}

export function initials(p: { full_name: string; email: string }) {
  const parts = displayName(p).split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}
