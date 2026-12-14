"use server";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { FormState } from "@/lib/form";

const int = (v: FormDataEntryValue | null, min: number, max: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};

export async function saveRules(_: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const rules = {
    retry_after_hours: int(form.get("retry_after_hours"), 1, 48),
    max_retries: int(form.get("max_retries"), 0, 10),
    work_start_hour: int(form.get("work_start_hour"), 0, 23),
    work_end_hour: int(form.get("work_end_hour"), 1, 24),
    followup_hour: int(form.get("followup_hour"), 0, 23),
    working_days: form.getAll("working_days").map(Number).filter((d) => d >= 1 && d <= 7),
  };
  if (Object.values(rules).some((v) => v === null)) return { error: "Check the numbers: hours are 0-23, retries 0-10." };
  if (rules.work_end_hour! <= rules.work_start_hour!) return { error: "The working day must end after it starts." };
  if (!rules.working_days.length) return { error: "Pick at least one working day." };
  const { error } = await (await createClient()).from("app_settings").upsert({ key: "followup_rules", value: rules, updated_at: new Date().toISOString() });
  if (error) return { error: error.message };
  revalidatePath("/settings/followup-rules");
  return { ok: "Saved. New calls follow these rules." };
}
