"use client";
import { useActionState, useState } from "react";
import { Button, Callout, Flex, IconButton, TextField } from "@radix-ui/themes";
import { Eye, EyeSlash, WarningCircle } from "@phosphor-icons/react";
import { signIn } from "./actions";

export function LoginForm() {
  const [state, action, pending] = useActionState(signIn, null);
  const [show, setShow] = useState(false);
  return (
    <form action={action}>
      <Flex direction="column" gap="4">
        {state?.error && (
          <Callout.Root color="red" size="1" role="alert">
            <Callout.Icon><WarningCircle /></Callout.Icon>
            <Callout.Text>{state.error}</Callout.Text>
          </Callout.Root>
        )}
        <div className="field">
          <label htmlFor="email">Work email</label>
          <TextField.Root id="email" name="email" type="email" autoComplete="email" size="3" required autoFocus placeholder="name@company.com" />
        </div>
        <div className="field">
          <label htmlFor="password">Password</label>
          <TextField.Root id="password" name="password" type={show ? "text" : "password"} autoComplete="current-password" size="3" required>
            <TextField.Slot side="right">
              <IconButton type="button" size="1" variant="ghost" color="gray" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"}>
                {show ? <EyeSlash size={16} /> : <Eye size={16} />}
              </IconButton>
            </TextField.Slot>
          </TextField.Root>
        </div>
        <Button size="3" type="submit" loading={pending} style={{ marginTop: 4 }}>Sign in</Button>
      </Flex>
    </form>
  );
}
