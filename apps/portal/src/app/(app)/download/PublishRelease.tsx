"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertDialog, Button, Callout, Flex, IconButton, Progress, Text, TextArea, TextField } from "@radix-ui/themes";
import { CheckCircle, FileArrowUp, Trash, WarningCircle } from "@phosphor-icons/react";
import { createBrowserSupabase } from "@/lib/supabase/browser";
import { prepareUpload, publishRelease, removeRelease } from "./actions";

/** Reads "1.4.0" out of names like "DialTap_1.4.0_x64-setup.exe". */
const versionFrom = (name: string) => name.match(/(\d+\.\d+\.\d+)/)?.[1] ?? "";

/** Remounts the form after each publish so the file pickers clear too. */
export function PublishRelease() {
  const [done, setDone] = useState<{ round: number; msg?: string }>({ round: 0 });
  return <PublishForm key={done.round} okMsg={done.msg} onPublished={(msg) => setDone((d) => ({ round: d.round + 1, msg }))} />;
}

function PublishForm({ okMsg, onPublished }: { okMsg?: string; onPublished: (msg: string) => void }) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [version, setVersion] = useState("");
  const [notes, setNotes] = useState("");
  const [signature, setSignature] = useState("");
  const [busy, setBusy] = useState<"upload" | "publish" | null>(null);
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(okMsg ? { ok: okMsg } : null);

  const pickInstaller = (f: File | undefined) => {
    if (!f) return;
    setFile(f); setMsg(null);
    if (!version) setVersion(versionFrom(f.name));
  };

  const publish = async () => {
    if (!file) return;
    setMsg(null); setBusy("upload");
    const prep = await prepareUpload(version, file.name, file.size);
    if (prep.error || !prep.path || !prep.token) { setMsg({ error: prep.error }); setBusy(null); return; }
    const up = await createBrowserSupabase().storage.from("releases").uploadToSignedUrl(prep.path, prep.token, file, { contentType: "application/octet-stream" });
    if (up.error) { setMsg({ error: `Upload failed: ${up.error.message}` }); setBusy(null); return; }
    setBusy("publish");
    const res = await publishRelease({ version, notes, path: prep.path, signature });
    setBusy(null); setMsg(res);
    if (res.ok) { router.refresh(); onPublished(res.ok); }
  };

  return (
    <Flex direction="column" gap="3">
      {msg?.error && <Callout.Root color="red" size="1"><Callout.Icon><WarningCircle /></Callout.Icon><Callout.Text>{msg.error}</Callout.Text></Callout.Root>}
      {msg?.ok && <Callout.Root color="jade" size="1"><Callout.Icon><CheckCircle /></Callout.Icon><Callout.Text>{msg.ok}</Callout.Text></Callout.Root>}
      <label className="dropzone dropzone-sm">
        <FileArrowUp size={24} />
        <Text size="2" weight="medium">{file ? file.name : "Choose the installer"}</Text>
        <Text size="1" color="gray">{file ? `${(file.size / 1_048_576).toFixed(1)} MB` : ".exe or .msi, up to 50 MB"}</Text>
        <input type="file" accept=".exe,.msi" hidden onChange={(e) => pickInstaller(e.target.files?.[0])} />
      </label>
      <div className="field">
        <label htmlFor="rel-version">Version</label>
        <TextField.Root id="rel-version" value={version} onChange={(e) => setVersion(e.target.value)} placeholder="1.0.0" style={{ maxWidth: 160 }} />
      </div>
      <div className="field">
        <label htmlFor="rel-notes">What changed</label>
        <TextArea id="rel-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Shown to reps on the download page" />
      </div>
      <div className="field">
        <label htmlFor="rel-sig">Update signature file</label>
        <input id="rel-sig" type="file" accept=".sig" className="file-input"
          onChange={async (e) => { const f = e.target.files?.[0]; setSignature(f ? (await f.text()).trim() : ""); }} />
        <Text size="1" color="gray">The .sig file made next to the installer. Needed for automatic updates; optional for manual downloads.</Text>
      </div>
      <Flex justify="end">
        <Button onClick={publish} disabled={!file || !version} loading={busy !== null}>
          {busy === "upload" ? "Uploading" : busy === "publish" ? "Publishing" : "Publish version"}
        </Button>
      </Flex>
      {busy === "upload" && <Progress duration="20s" aria-label="Uploading" />}
    </Flex>
  );
}

export function RemoveRelease({ id, version }: { id: number; version: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger><IconButton size="1" variant="ghost" color="gray" aria-label={`Remove version ${version}`}><Trash /></IconButton></AlertDialog.Trigger>
      <AlertDialog.Content maxWidth="420px">
        <AlertDialog.Title>Remove version {version}?</AlertDialog.Title>
        <AlertDialog.Description size="2">The installer file is deleted. Laptops that already have it keep working.</AlertDialog.Description>
        <Flex gap="2" mt="4" justify="end">
          <AlertDialog.Cancel><Button variant="soft" color="gray">Cancel</Button></AlertDialog.Cancel>
          <AlertDialog.Action>
            <Button color="red" loading={busy} onClick={async () => { setBusy(true); await removeRelease(id); setBusy(false); router.refresh(); }}>Remove</Button>
          </AlertDialog.Action>
        </Flex>
      </AlertDialog.Content>
    </AlertDialog.Root>
  );
}
