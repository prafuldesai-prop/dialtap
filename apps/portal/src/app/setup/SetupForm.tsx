"use client";
import { useActionState } from "react";
import { Button, Callout, Flex, TextField } from "@radix-ui/themes";
import { WarningCircle } from "@phosphor-icons/react";
import { createFirstAdmin } from "./actions";

export function SetupForm() {
  const [state, action, pending] = useActionState(createFirstAdmin, null);
  return (
    <form action={action}>
      <Flex direction="column" gap="4">
        {state?.error && (
          <Callout.Root color="red" size="1">
            <Callout.Icon><WarningCircle /></Callout.Icon>
            <Callout.Text>{state.error}</Callout.Text>
          </Callout.Root>
        )}
        <div className="field">
          <label htmlFor="full_name">Your name</label>
          <TextField.Root id="full_name" name="full_name" autoComplete="name" size="3" required />
        </div>
        <div className="field">
          <label htmlFor="email">Work email</label>
          <TextField.Root id="email" name="email" type="email" autoComplete="email" size="3" required />
        </div>
        <div className="field">
          <label htmlFor="password">Password</label>
          <TextField.Root id="password" name="password" type="password" autoComplete="new-password" size="3" minLength={10} required />
        </div>
        <div className="field">
          <label htmlFor="confirm">Repeat password</label>
          <TextField.Root id="confirm" name="confirm" type="password" autoComplete="new-password" size="3" minLength={10} required />
        </div>
        <Button size="3" type="submit" loading={pending}>Create admin account</Button>
      </Flex>
    </form>
  );
}
