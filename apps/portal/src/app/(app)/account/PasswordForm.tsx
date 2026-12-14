"use client";
import { useActionState } from "react";
import { Button, Callout, Flex, TextField } from "@radix-ui/themes";
import { CheckCircle, WarningCircle } from "@phosphor-icons/react";
import { changePassword } from "./actions";

export function PasswordForm() {
  const [state, action, pending] = useActionState(changePassword, null);
  return (
    <form action={action}>
      <Flex direction="column" gap="4" style={{ maxWidth: 380 }}>
        {state?.error && <Callout.Root color="red" size="1"><Callout.Icon><WarningCircle /></Callout.Icon><Callout.Text>{state.error}</Callout.Text></Callout.Root>}
        {state?.ok && <Callout.Root color="jade" size="1"><Callout.Icon><CheckCircle /></Callout.Icon><Callout.Text>{state.ok}</Callout.Text></Callout.Root>}
        <div className="field"><label htmlFor="pw">New password</label><TextField.Root id="pw" name="password" type="password" autoComplete="new-password" minLength={10} required /></div>
        <div className="field"><label htmlFor="pw2">Repeat new password</label><TextField.Root id="pw2" name="confirm" type="password" autoComplete="new-password" minLength={10} required /></div>
        <div><Button type="submit" loading={pending}>Save password</Button></div>
      </Flex>
    </form>
  );
}
