"use client";
import { submitKeeping } from "@/lib/form";
import { useActionState, startTransition } from "react";
import { Button, Callout, CheckboxCards, Flex, Grid, Text, TextField } from "@radix-ui/themes";
import { CheckCircle, WarningCircle } from "@phosphor-icons/react";
import type { FollowupRules } from "@/lib/crm";
import { saveRules } from "./actions";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function Num({ name, label, value, hint, min, max }: { name: string; label: string; value: number; hint: string; min: number; max: number }) {
  return (
    <div className="field">
      <label htmlFor={`r-${name}`}>{label}</label>
      <TextField.Root id={`r-${name}`} name={name} type="number" min={min} max={max} defaultValue={value} style={{ maxWidth: 120 }} />
      <Text size="1" color="gray">{hint}</Text>
    </div>
  );
}

export function RulesForm({ rules }: { rules: FollowupRules }) {
  const [state, action, pending] = useActionState(saveRules, null);
  return (
    <form onSubmit={submitKeeping(action, startTransition)}>
      <Flex direction="column" gap="5">
        {state?.error && <Callout.Root color="red" size="1"><Callout.Icon><WarningCircle /></Callout.Icon><Callout.Text>{state.error}</Callout.Text></Callout.Root>}
        {state?.ok && <Callout.Root color="jade" size="1"><Callout.Icon><CheckCircle /></Callout.Icon><Callout.Text>{state.ok}</Callout.Text></Callout.Root>}
        <div>
          <Text as="p" weight="medium" mb="3">When nobody answers</Text>
          <Grid columns={{ initial: "1", sm: "2" }} gap="4">
            <Num name="retry_after_hours" label="Try again after (hours)" value={rules.retry_after_hours} min={1} max={48} hint="No answer, busy or switched off." />
            <Num name="max_retries" label="Tries in a row" value={rules.max_retries} min={0} max={10} hint="After this, no automatic retry is set." />
          </Grid>
        </div>
        <div>
          <Text as="p" weight="medium" mb="3">When the lead shows interest</Text>
          <Num name="followup_hour" label="Follow up next working day at (hour)" value={rules.followup_hour} min={0} max={23} hint="For hot, warm, flagged, interested, call back and meeting calls without a date." />
        </div>
        <div>
          <Text as="p" weight="medium" mb="3">Working hours (India time)</Text>
          <Grid columns={{ initial: "1", sm: "2" }} gap="4" mb="4">
            <Num name="work_start_hour" label="Day starts at (hour)" value={rules.work_start_hour} min={0} max={23} hint="Retries that fall outside the day move to the next morning." />
            <Num name="work_end_hour" label="Day ends at (hour)" value={rules.work_end_hour} min={1} max={24} hint="24-hour clock, e.g. 19 = 7 pm." />
          </Grid>
          <CheckboxCards.Root name="working_days" defaultValue={rules.working_days.map(String)} columns={{ initial: "4", sm: "7" }} size="1" aria-label="Working days">
            {DAYS.map((d, i) => <CheckboxCards.Item key={d} value={String(i + 1)}>{d}</CheckboxCards.Item>)}
          </CheckboxCards.Root>
        </div>
        <Text size="2" color="gray">Always: logging a call closes the lead&apos;s open follow-ups, and won, not interested, wrong number and do-not-call close the lead.</Text>
        <Flex><Button type="submit" loading={pending}>Save rules</Button></Flex>
      </Flex>
    </form>
  );
}
