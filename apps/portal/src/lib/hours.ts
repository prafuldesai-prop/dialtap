import "server-only";
import { createClient } from "./supabase/server";
import { readHours, type CallingHours } from "./callhours";

/** The team's calling hours (Settings, Calling hours), with defaults filled in. */
export async function getHours(): Promise<CallingHours> {
  const { data } = await (await createClient()).from("app_settings").select("value").eq("key", "calling_hours").maybeSingle();
  return readHours(data?.value);
}
