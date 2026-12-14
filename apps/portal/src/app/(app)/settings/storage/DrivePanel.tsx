"use client";
import { useActionState, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertDialog, Badge, Button, Callout, Code, Flex, IconButton, Text, TextField } from "@radix-ui/themes";
import { Check, CheckCircle, Copy, GoogleDriveLogo, WarningCircle } from "@phosphor-icons/react";
import { disconnectDrive, saveGoogleClient } from "./actions";

export function DrivePanel({ redirectUri, clientId, hasSecret, email, connectedAt }: {
  redirectUri: string; clientId: string | null; hasSecret: boolean; email: string | null; connectedAt: string | null;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(!clientId || !hasSecret);
  const [copied, setCopied] = useState(false);
  const [state, action, pending] = useActionState(async (s: Awaited<ReturnType<typeof saveGoogleClient>>, f: FormData) => {
    const r = await saveGoogleClient(s, f);
    if (r?.ok) { setEditing(false); router.refresh(); }
    return r;
  }, null);
  const [dropErr, setDropErr] = useState<string | null>(null);
  const copy = async () => { await navigator.clipboard.writeText(redirectUri); setCopied(true); setTimeout(() => setCopied(false), 2000); };
  const ready = !!clientId && hasSecret;

  return (
    <section className="panel" style={{ marginTop: 20 }} aria-labelledby="drive-title">
      <div className="panel-head">
        <Flex align="center" gap="2"><GoogleDriveLogo size={18} /><Text weight="medium" id="drive-title">Google Drive</Text></Flex>
        {email ? <Badge color="jade" variant="soft">Connected</Badge> : <Badge color="gray" variant="soft">Not connected</Badge>}
      </div>
      <div className="panel-body">
        {email ? (
          <Flex justify="between" align="center" gap="4" wrap="wrap">
            <div>
              <Text as="p" size="2">Recordings go to <strong>{email}</strong>, folder &ldquo;DialTap recordings&rdquo;.</Text>
              <Text as="p" size="1" color="gray" mt="1">Connected {connectedAt}. DialTap can only see the files it put there.</Text>
            </div>
            <AlertDialog.Root>
              <AlertDialog.Trigger><Button variant="soft" color="gray">Disconnect</Button></AlertDialog.Trigger>
              <AlertDialog.Content maxWidth="420px">
                <AlertDialog.Title>Disconnect Google Drive?</AlertDialog.Title>
                <AlertDialog.Description size="2">Recordings already in Drive stay there and call pages keep their links. DialTap won&apos;t be able to move more until you connect again.</AlertDialog.Description>
                <Flex gap="2" mt="4" justify="end">
                  <AlertDialog.Cancel><Button variant="soft" color="gray">Cancel</Button></AlertDialog.Cancel>
                  <AlertDialog.Action>
                    <Button color="red" onClick={async () => { const r = await disconnectDrive(); setDropErr(r.error ?? null); router.refresh(); }}>Disconnect</Button>
                  </AlertDialog.Action>
                </Flex>
              </AlertDialog.Content>
            </AlertDialog.Root>
          </Flex>
        ) : (
          <>
            <Text as="p" size="2" color="gray" mb="3">
              Connect the Google account that should keep old recordings. This needs a Google Cloud OAuth client, set up once:
            </Text>
            <ol className="steps" style={{ padding: "0 0 4px 22px" }}>
              <li><Text size="2">In <a href="https://console.cloud.google.com/" target="_blank" rel="noreferrer">Google Cloud console</a>, create or pick a project, then turn on the <strong>Google Drive API</strong> (APIs and services, Library).</Text></li>
              <li><Text size="2">Set up the OAuth consent screen: app name DialTap. Use <strong>Internal</strong> if you have Google Workspace; otherwise External, and set the publishing status to <strong>In production</strong> (in testing, Google stops access after 7 days).</Text></li>
              <li>
                <Text size="2">Credentials, Create OAuth client ID, type <strong>Web application</strong>. Add this authorised redirect URI:</Text>
                <Flex align="center" gap="2" mt="2">
                  <Code size="2" variant="soft" style={{ wordBreak: "break-all" }}>{redirectUri}</Code>
                  <IconButton size="1" variant="ghost" color="gray" onClick={copy} aria-label="Copy redirect URI">{copied ? <Check /> : <Copy />}</IconButton>
                </Flex>
              </li>
              <li><Text size="2">Paste the client ID and client secret here, save, then connect.</Text></li>
            </ol>
          </>
        )}

        {!email && (editing ? (
          <form action={action} style={{ marginTop: 16 }}>
            <Flex direction="column" gap="3" style={{ maxWidth: 560 }}>
              <div className="field">
                <label htmlFor="g-client-id">Client ID</label>
                <TextField.Root id="g-client-id" name="client_id" defaultValue={clientId ?? ""} autoComplete="off" placeholder="1234-abc.apps.googleusercontent.com" />
              </div>
              <div className="field">
                <label htmlFor="g-client-secret">Client secret</label>
                <TextField.Root id="g-client-secret" name="client_secret" type="password" autoComplete="off" placeholder={hasSecret ? "Saved; paste again to replace" : "GOCSPX-..."} />
              </div>
              {state?.error && <Callout.Root color="red" size="1"><Callout.Icon><WarningCircle /></Callout.Icon><Callout.Text>{state.error}</Callout.Text></Callout.Root>}
              <Flex gap="2">
                <Button type="submit" loading={pending}>Save</Button>
                {ready && <Button type="button" variant="soft" color="gray" onClick={() => setEditing(false)}>Cancel</Button>}
              </Flex>
            </Flex>
          </form>
        ) : (
          <Flex align="center" gap="3" mt="4" wrap="wrap">
            <Button asChild><a href="/api/google/connect"><GoogleDriveLogo size={16} /> Connect Google Drive</a></Button>
            <Button variant="ghost" color="gray" onClick={() => setEditing(true)}>Change client</Button>
            {state?.ok && <Text size="2" color="jade" style={{ display: "flex", gap: 6, alignItems: "center" }}><CheckCircle size={16} /> {state.ok}</Text>}
          </Flex>
        ))}
        {dropErr && <Callout.Root color="red" size="1" mt="3"><Callout.Icon><WarningCircle /></Callout.Icon><Callout.Text>{dropErr}</Callout.Text></Callout.Root>}
      </div>
    </section>
  );
}
