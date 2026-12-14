"use client";
import { useActionState } from "react";
import { Button, Callout, Flex, TextField } from "@radix-ui/themes";
import { WarningCircle } from "@phosphor-icons/react";
import { signIn } from "./actions";

export function LoginForm() {
  const [state, action, pending] = useActionState(signIn, null);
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
          <label htmlFor="email">Work email</label>
          <TextField.Root id="email" name="email" type="email" autoComplete="email" size="3" required />
        </div>
        <div className="field">
          <label htmlFor="password">Password</label>
          <TextField.Root id="password" name="password" type="password" autoComplete="current-password" size="3" required />
        </div>
        <Button size="3" type="submit" loading={pending}>Sign in</Button>
      </Flex>
    </form>
  );
}
