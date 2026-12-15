"use server";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { validZone, type CallingHours, type CountryRule } from "@/lib/callhours";

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const okDays = (d: unknown) => Array.isArray(d) && d.length > 0 && d.every((x) => Number.isInteger(x) && x >= 1 && x <= 7);

export async function saveHours(input: CallingHours): Promise<{ ok?: string; error?: string }> {
  await requireAdmin();
  if (!HHMM.test(input.start) || !HHMM.test(input.end)) return { error: "Times look like 10:00 or 18:00." };
  if (input.end <= input.start) return { error: "The window must end after it starts." };
  if (!okDays(input.days)) return { error: "Pick at least one calling day." };
  const countries: Record<string, CountryRule> = {};
  for (const [name, r] of Object.entries(input.countries ?? {})) {
    const c = name.trim().slice(0, 80);
    if (!c) continue;
    if (r.tz && !validZone(r.tz)) return { error: `${c}: unknown time zone "${r.tz}".` };
    const start = r.start || undefined, end = r.end || undefined;
    if ((start && !HHMM.test(start)) || (end && !HHMM.test(end))) return { error: `${c}: times look like 10:00.` };
    if ((end ?? input.end) <= (start ?? input.start)) return { error: `${c}: the window must end after it starts.` };
    if (r.days && !okDays(r.days)) return { error: `${c}: pick at least one day.` };
    const rule: CountryRule = {};
    if (r.tz) rule.tz = r.tz;
    if (start) rule.start = start;
    if (end) rule.end = end;
    if (r.days) rule.days = r.days;
    if (Object.keys(rule).length) countries[c] = rule;
  }
  const value: CallingHours = { start: input.start, end: input.end, days: input.days, countries };
  const { error } = await (await createClient()).from("app_settings").upsert({ key: "calling_hours", value, updated_at: new Date().toISOString() });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return { ok: "Saved. Lead lists and new follow-ups use these hours." };
}
