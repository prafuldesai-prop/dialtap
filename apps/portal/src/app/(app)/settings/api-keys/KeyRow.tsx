"use client";
import { useActionState, useState } from "react";
import { Badge, Button, Callout, Flex, Text, TextField } from "@radix-ui/themes";
import { WarningCircle } from "@phosphor-icons/react";
import { saveKey } from "./actions";

export function KeyRow({ provider, label, purpose, last4, updated, required }: {
  provider: string; label: string; purpose: string; last4: string | null; updated: string | null; required: boolean;
}) {
  const [editing, setEditing] = useState(!last4);
  const [state, action, pending] = useActionState(async (s: Awaited<ReturnType<typeof saveKey>>, f: FormData) => {
    const r = await saveKey(s, f);
    if (r?.ok) setEditing(false);
    return r;
  }, null);
  return (
    <div style={{ padding: "18px", borderTop: "1px solid var(--gray-a3)" }}>
      <Flex justify="between" align="start" gap="4" wrap="wrap">
        <div style={{ minWidth: 240, flex: 1 }}>
          <Flex align="center" gap="2">
            <Text weight="medium">{label}</Text>
            {last4 ? <Badge color="jade" variant="soft">Set</Badge> : required ? <Badge color="amber" variant="soft">Needed</Badge> : <Badge color="gray" variant="soft">Optional</Badge>}
          </Flex>
          <Text as="p" size="2" color="gray" mt="1">{purpose}</Text>
          {last4 && <Text as="p" size="1" color="gray" mt="1">Ends in <span className="tabular">{last4}</span>, updated {updated}</Text>}
        </div>
        {!editing && <Button variant="soft" color="gray" onClick={() => setEditing(true)}>Replace key</Button>}
      </Flex>
      {editing && (
        <form action={action} style={{ marginTop: 14 }}>
          <input type="hidden" name="provider" value={provider} />
          <Flex gap="2" wrap="wrap">
            <TextField.Root name="value" type="password" autoComplete="off" placeholder={`Paste the ${label} key`} style={{ flex: 1, minWidth: 260 }} aria-label={`${label} key`} />
            <Button type="submit" loading={pending}>Check and save</Button>
            {last4 && <Button type="button" variant="soft" color="gray" onClick={() => setEditing(false)}>Cancel</Button>}
          </Flex>
          {state?.error && <Callout.Root color="red" size="1" mt="2"><Callout.Icon><WarningCircle /></Callout.Icon><Callout.Text>{state.error}</Callout.Text></Callout.Root>}
        </form>
      )}
    </div>
  );
}
