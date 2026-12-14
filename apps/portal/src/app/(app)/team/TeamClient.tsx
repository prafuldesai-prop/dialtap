"use client";
import { useActionState, useState, useTransition } from "react";
import {
  AlertDialog, Avatar, Badge, Button, Callout, Code, Dialog, DropdownMenu, Flex, IconButton, Select, Table, Text, TextField,
} from "@radix-ui/themes";
import { DotsThree, UserPlus, WarningCircle, CheckCircle, Copy } from "@phosphor-icons/react";
import type { FormState } from "@/lib/form";
import { createMember, resetPassword, setActive, setRole } from "./actions";

export interface Member { id: string; email: string; full_name: string; role: "admin" | "rep"; active: boolean; must_change_password: boolean; created_at: string }

function OneTimePassword({ email, secret }: { email?: string; secret: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Callout.Root color="jade" size="1">
      <Callout.Icon><CheckCircle /></Callout.Icon>
      <Callout.Text>
        Temporary password{email ? ` for ${email}` : ""}: <Code size="3" variant="ghost" weight="bold">{secret}</Code>{" "}
        <IconButton size="1" variant="ghost" aria-label="Copy password" onClick={() => { navigator.clipboard.writeText(secret); setCopied(true); }}>
          {copied ? <CheckCircle /> : <Copy />}
        </IconButton>
        <br />Share it with them directly. It is shown only once, and they choose their own at first sign-in.
      </Callout.Text>
    </Callout.Root>
  );
}

export function AddMember() {
  const [open, setOpen] = useState(false);
  const [round, setRound] = useState(0);
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { setOpen(o); if (o) setRound((r) => r + 1); }}>
      <Dialog.Trigger><Button><UserPlus size={16} /> Add person</Button></Dialog.Trigger>
      <Dialog.Content maxWidth="460px">
        <AddMemberForm key={round} />
      </Dialog.Content>
    </Dialog.Root>
  );
}

function AddMemberForm() {
  const [state, action, pending] = useActionState(createMember, null);
  const [email, setEmail] = useState("");
  return (
      <>
        <Dialog.Title>Add a person</Dialog.Title>
        <Dialog.Description size="2" color="gray" mb="4">They sign in to the portal and the DialTap desktop app with this email.</Dialog.Description>
        {state?.secret ? (
          <Flex direction="column" gap="4">
            <OneTimePassword email={email} secret={state.secret} />
            <Flex justify="end"><Dialog.Close><Button>Done</Button></Dialog.Close></Flex>
          </Flex>
        ) : (
          <form action={action}>
            <Flex direction="column" gap="4">
              {state?.error && <Callout.Root color="red" size="1"><Callout.Icon><WarningCircle /></Callout.Icon><Callout.Text>{state.error}</Callout.Text></Callout.Root>}
              <div className="field"><label htmlFor="m-name">Full name</label><TextField.Root id="m-name" name="full_name" required /></div>
              <div className="field"><label htmlFor="m-email">Work email</label><TextField.Root id="m-email" name="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
              <div className="field">
                <label htmlFor="m-role">Role</label>
                <Select.Root name="role" defaultValue="rep">
                  <Select.Trigger id="m-role" />
                  <Select.Content>
                    <Select.Item value="rep">Sales rep</Select.Item>
                    <Select.Item value="admin">Admin</Select.Item>
                  </Select.Content>
                </Select.Root>
              </div>
              <Flex justify="end" gap="2">
                <Dialog.Close><Button variant="soft" color="gray" type="button">Cancel</Button></Dialog.Close>
                <Button type="submit" loading={pending}>Create account</Button>
              </Flex>
            </Flex>
          </form>
        )}
      </>
  );
}

export function MemberTable({ members, meId }: { members: Member[]; meId: string }) {
  const [result, setResult] = useState<(FormState & { email?: string }) | null>(null);
  const [pending, start] = useTransition();
  const [confirmOff, setConfirmOff] = useState<Member | null>(null);
  const run = (email: string, fn: () => Promise<FormState>) => start(async () => setResult({ ...(await fn()), email }));

  return (
    <>
      {result?.error && <Callout.Root color="red" size="1" mb="3"><Callout.Icon><WarningCircle /></Callout.Icon><Callout.Text>{result.error}</Callout.Text></Callout.Root>}
      {result?.secret && <div style={{ marginBottom: 12 }}><OneTimePassword email={result.email} secret={result.secret} /></div>}
      <section className="panel" aria-busy={pending}>
        <Table.Root size="2">
          <Table.Header>
            <Table.Row>
              <Table.ColumnHeaderCell>Person</Table.ColumnHeaderCell>
              <Table.ColumnHeaderCell>Role</Table.ColumnHeaderCell>
              <Table.ColumnHeaderCell>Status</Table.ColumnHeaderCell>
              <Table.ColumnHeaderCell width="48px"><span className="sr-only">Actions</span></Table.ColumnHeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {members.map((m) => (
              <Table.Row key={m.id} align="center">
                <Table.RowHeaderCell>
                  <Flex align="center" gap="3">
                    <Avatar size="2" radius="full" variant="soft" color={m.role === "admin" ? "gray" : "jade"} fallback={(m.full_name || m.email).slice(0, 2).toUpperCase()} />
                    <div><Text as="div" size="2" weight="medium">{m.full_name || m.email}{m.id === meId && <Text color="gray"> (you)</Text>}</Text><Text as="div" size="1" color="gray">{m.email}</Text></div>
                  </Flex>
                </Table.RowHeaderCell>
                <Table.Cell>{m.role === "admin" ? "Admin" : "Sales rep"}</Table.Cell>
                <Table.Cell>
                  {!m.active ? <Badge color="gray" variant="soft">Switched off</Badge>
                    : m.must_change_password ? <Badge color="amber" variant="soft">Not signed in yet</Badge>
                    : <Badge color="jade" variant="soft">Active</Badge>}
                </Table.Cell>
                <Table.Cell>
                  {m.id !== meId && (
                    <DropdownMenu.Root>
                      <DropdownMenu.Trigger><IconButton variant="ghost" color="gray" aria-label={`Actions for ${m.full_name || m.email}`}><DotsThree size={20} weight="bold" /></IconButton></DropdownMenu.Trigger>
                      <DropdownMenu.Content align="end">
                        <DropdownMenu.Item onSelect={() => run(m.email, () => resetPassword(m.id))}>Reset password</DropdownMenu.Item>
                        <DropdownMenu.Item onSelect={() => run(m.email, () => setRole(m.id, m.role === "admin" ? "rep" : "admin"))}>
                          Make {m.role === "admin" ? "sales rep" : "admin"}
                        </DropdownMenu.Item>
                        <DropdownMenu.Separator />
                        {m.active
                          ? <DropdownMenu.Item color="red" onSelect={() => setConfirmOff(m)}>Switch off account</DropdownMenu.Item>
                          : <DropdownMenu.Item onSelect={() => run(m.email, () => setActive(m.id, true))}>Switch on account</DropdownMenu.Item>}
                      </DropdownMenu.Content>
                    </DropdownMenu.Root>
                  )}
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Root>
      </section>
      <AlertDialog.Root open={!!confirmOff} onOpenChange={(o) => !o && setConfirmOff(null)}>
        <AlertDialog.Content maxWidth="420px">
          <AlertDialog.Title>Switch off {confirmOff?.full_name || confirmOff?.email}?</AlertDialog.Title>
          <AlertDialog.Description size="2">They are signed out and can&apos;t sign in until you switch the account on again. Their leads and calls stay.</AlertDialog.Description>
          <Flex gap="2" mt="4" justify="end">
            <AlertDialog.Cancel><Button variant="soft" color="gray">Cancel</Button></AlertDialog.Cancel>
            <AlertDialog.Action><Button color="red" onClick={() => confirmOff && run(confirmOff.email, () => setActive(confirmOff.id, false))}>Switch off</Button></AlertDialog.Action>
          </Flex>
        </AlertDialog.Content>
      </AlertDialog.Root>
    </>
  );
}
