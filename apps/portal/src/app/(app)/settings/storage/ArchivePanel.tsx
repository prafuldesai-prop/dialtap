"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertDialog, Button, Callout, Checkbox, Flex, Progress, Table, Text } from "@radix-ui/themes";
import { Archive, CheckCircle, CloudArrowUp, DownloadSimple, WarningCircle } from "@phosphor-icons/react";
import { ZipWriter } from "@/lib/zip";
import { listForDrive, listForZip, moveToDrive, removeAfterZip } from "./actions";

export interface MonthRow { month: string; calls: number; bytes: number }

const monthLabel = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleString("en-IN", { month: "long", year: "numeric" });
const recs = (n: number) => `${n} ${n === 1 ? "recording" : "recordings"}`;
const mb = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : `${(n / 1024 ** 2).toFixed(1)} MB`);

type Busy = { kind: "zip" | "drive" | "remove"; done: number; total: number } | null;

export function ArchivePanel({ months, driveReady, archived }: { months: MonthRow[]; driveReady: boolean; archived: { drive: number; zip: number } }) {
  const router = useRouter();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<Busy>(null);
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  const [zipDone, setZipDone] = useState<{ ids: number[]; name: string } | null>(null);
  const [confirmDrive, setConfirmDrive] = useState(false);

  const chosen = useMemo(() => months.filter((m) => picked.has(m.month)), [months, picked]);
  const sel = { calls: chosen.reduce((s, m) => s + m.calls, 0), bytes: chosen.reduce((s, m) => s + m.bytes, 0) };
  const toggle = (m: string) => setPicked((p) => { const n = new Set(p); if (n.has(m)) n.delete(m); else n.add(m); return n; });
  const range = chosen.length ? (chosen.length === 1 ? chosen[0].month : `${chosen[0].month} to ${chosen[chosen.length - 1].month}`) : "";

  const downloadZip = async () => {
    setMsg(null);
    const list = await listForZip(chosen.map((m) => m.month));
    if (!list.files) { setMsg({ error: list.error }); return; }
    const zip = new ZipWriter();
    setBusy({ kind: "zip", done: 0, total: list.files.length });
    try {
      for (const [i, f] of list.files.entries()) {
        const r = await fetch(f.url);
        if (!r.ok) throw new Error(`Could not fetch ${f.name} (${r.status}).`);
        zip.add(f.name, new Uint8Array(await r.arrayBuffer()));
        setBusy({ kind: "zip", done: i + 1, total: list.files.length });
      }
      const name = `DialTap recordings ${range}.zip`;
      const url = URL.createObjectURL(zip.finish());
      const a = Object.assign(document.createElement("a"), { href: url, download: name });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setZipDone({ ids: list.files.map((f) => f.id), name });
    } catch (e) {
      setMsg({ error: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };

  const removeZipped = async () => {
    if (!zipDone) return;
    setBusy({ kind: "remove", done: 0, total: zipDone.ids.length });
    const r = await removeAfterZip(zipDone.ids);
    setBusy(null); setZipDone(null); setPicked(new Set());
    setMsg(r.error ? { error: r.error } : { ok: `Removed ${recs(r.removed ?? 0)} from DialTap. Keep ${zipDone.name} somewhere safe.` });
    router.refresh();
  };

  const moveAll = async () => {
    setConfirmDrive(false); setMsg(null);
    const list = await listForDrive(chosen.map((m) => m.month));
    if (!list.ids) { setMsg({ error: list.error }); return; }
    const ids = list.ids;
    let moved = 0;
    const failed: { id: number; error: string }[] = [];
    setBusy({ kind: "drive", done: 0, total: ids.length });
    for (let i = 0; i < ids.length; i += 5) {
      const r = await moveToDrive(ids.slice(i, i + 5));
      moved += r.moved; failed.push(...r.failed);
      setBusy({ kind: "drive", done: Math.min(ids.length, i + 5), total: ids.length });
      if (r.fatal) { failed.push({ id: -1, error: r.fatal }); break; }
    }
    setBusy(null); setPicked(new Set());
    const fatal = failed.find((f) => f.id === -1)?.error;
    const per = failed.filter((f) => f.id !== -1);
    setMsg(fatal || per.length
      ? { error: `${moved} moved to Google Drive. ${fatal ?? `${per.length} could not be moved and are still in DialTap (first problem: call ${per[0].id}, ${per[0].error}).`}` }
      : { ok: `${recs(moved)} moved to Google Drive. Each call page now links to its file.` });
    router.refresh();
  };

  return (
    <section className="panel" style={{ marginTop: 20 }} aria-labelledby="archive-title">
      <div className="panel-head">
        <Text weight="medium" id="archive-title">Archive recordings</Text>
        {(archived.drive > 0 || archived.zip > 0) && (
          <Text size="1" color="gray" className="tabular">
            Archived so far: {archived.drive} in Google Drive, {archived.zip} downloaded as ZIP
          </Text>
        )}
      </div>
      {!months.length ? (
        <div className="empty"><Archive size={26} /><Text size="2">No recordings are stored in DialTap right now.</Text></div>
      ) : (
        <>
          <Table.Root size="2">
            <Table.Header>
              <Table.Row>
                <Table.ColumnHeaderCell width="44px">
                  <Checkbox aria-label="Select all months" checked={picked.size === months.length ? true : picked.size ? "indeterminate" : false}
                    onCheckedChange={(v) => setPicked(v === true ? new Set(months.map((m) => m.month)) : new Set())} disabled={!!busy} />
                </Table.ColumnHeaderCell>
                <Table.ColumnHeaderCell>Month</Table.ColumnHeaderCell>
                <Table.ColumnHeaderCell justify="end">Recorded calls</Table.ColumnHeaderCell>
                <Table.ColumnHeaderCell justify="end">Size</Table.ColumnHeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {months.map((m) => (
                <Table.Row key={m.month} onClick={() => !busy && toggle(m.month)} style={{ cursor: busy ? "default" : "pointer" }}>
                  <Table.Cell><Checkbox aria-label={monthLabel(m.month)} checked={picked.has(m.month)} disabled={!!busy} onClick={(e) => e.stopPropagation()} onCheckedChange={() => toggle(m.month)} /></Table.Cell>
                  <Table.RowHeaderCell>{monthLabel(m.month)}</Table.RowHeaderCell>
                  <Table.Cell justify="end" className="tabular">{m.calls}</Table.Cell>
                  <Table.Cell justify="end" className="tabular">{mb(m.bytes)}</Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
          <div className="panel-body">
            {msg?.error && <Callout.Root color="red" size="1" mb="3"><Callout.Icon><WarningCircle /></Callout.Icon><Callout.Text>{msg.error}</Callout.Text></Callout.Root>}
            {msg?.ok && <Callout.Root color="jade" size="1" mb="3"><Callout.Icon><CheckCircle /></Callout.Icon><Callout.Text>{msg.ok}</Callout.Text></Callout.Root>}
            {busy && (
              <Flex direction="column" gap="2" mb="3" role="status">
                <Text size="2" className="tabular">
                  {busy.kind === "zip" ? "Adding to the ZIP" : busy.kind === "drive" ? "Moving to Google Drive" : "Removing"}: {busy.done} of {busy.total}
                </Text>
                <Progress value={busy.total ? (busy.done / busy.total) * 100 : 0} aria-label="Progress" />
              </Flex>
            )}
            <Flex justify="between" align="center" gap="3" wrap="wrap">
              <Text size="2" color="gray" className="tabular">
                {chosen.length ? `${recs(sel.calls)}, ${mb(sel.bytes)} selected` : "Choose the months to archive."}
              </Text>
              <Flex gap="2">
                <Button variant="soft" color="gray" disabled={!chosen.length || !!busy} onClick={downloadZip}><DownloadSimple size={16} /> Download ZIP</Button>
                <Button disabled={!chosen.length || !!busy || !driveReady} onClick={() => setConfirmDrive(true)}
                  title={driveReady ? undefined : "Connect Google Drive below first"}><CloudArrowUp size={16} /> Move to Google Drive</Button>
              </Flex>
            </Flex>
          </div>
        </>
      )}

      <AlertDialog.Root open={confirmDrive} onOpenChange={setConfirmDrive}>
        <AlertDialog.Content maxWidth="460px">
          <AlertDialog.Title>Move {recs(sel.calls)} to Google Drive?</AlertDialog.Title>
          <AlertDialog.Description size="2">
            Each recording is copied into the &ldquo;DialTap recordings&rdquo; folder, one folder per month. Only after a copy is safely in Drive is it removed from DialTap. Transcripts and Vani notes stay in DialTap; call pages link to the file in Drive.
          </AlertDialog.Description>
          <Flex gap="2" mt="4" justify="end">
            <AlertDialog.Cancel><Button variant="soft" color="gray">Cancel</Button></AlertDialog.Cancel>
            <AlertDialog.Action><Button onClick={moveAll}>Move {mb(sel.bytes)}</Button></AlertDialog.Action>
          </Flex>
        </AlertDialog.Content>
      </AlertDialog.Root>

      <AlertDialog.Root open={!!zipDone && !busy} onOpenChange={(o) => { if (!o) setZipDone(null); }}>
        <AlertDialog.Content maxWidth="460px">
          <AlertDialog.Title>Remove these recordings from DialTap?</AlertDialog.Title>
          <AlertDialog.Description size="2">
            {zipDone?.name} has been downloaded with {recs(zipDone?.ids.length ?? 0)}. Open it and check it plays before you remove anything: this can&apos;t be undone, and the call pages will no longer play these recordings. Transcripts and Vani notes stay.
          </AlertDialog.Description>
          <Flex gap="2" mt="4" justify="end">
            <AlertDialog.Cancel><Button variant="soft" color="gray">Keep them for now</Button></AlertDialog.Cancel>
            <AlertDialog.Action><Button color="red" onClick={removeZipped}>Remove {recs(zipDone?.ids.length ?? 0)}</Button></AlertDialog.Action>
          </Flex>
        </AlertDialog.Content>
      </AlertDialog.Root>
    </section>
  );
}
