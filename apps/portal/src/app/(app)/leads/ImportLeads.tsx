"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Callout, Checkbox, Dialog, Flex, Progress, Select, Table, Text, TextField } from "@radix-ui/themes";
import { CheckCircle, FileArrowUp, UploadSimple, WarningCircle } from "@phosphor-icons/react";
import { importLeads, type ImportRow, type LeadField } from "./actions";
import type { Rep } from "./LeadsClient";

const FIELDS: { key: LeadField; label: string; aliases: string[] }[] = [
  { key: "name", label: "Name", aliases: ["name", "full name", "lead name", "customer name", "contact name", "client name", "contact"] },
  { key: "phone", label: "Phone", aliases: ["phone", "mobile", "phone number", "mobile number", "contact number", "mobile no", "phone no", "whatsapp", "number", "cell"] },
  { key: "company", label: "Company", aliases: ["company", "company name", "organisation", "organization", "business", "firm", "school", "institute", "institution"] },
  { key: "email", label: "Email", aliases: ["email", "e-mail", "email id", "email address", "mail"] },
  { key: "country", label: "Country", aliases: ["country", "country name", "nation", "country/region"] },
  { key: "state", label: "State or region", aliases: ["state", "province", "region", "state/province", "county"] },
  { key: "timezone", label: "Time zone", aliases: ["time zone", "timezone", "tz", "zone"] },
  { key: "city", label: "City", aliases: ["city", "location", "town", "place", "district"] },
  { key: "source", label: "Source", aliases: ["source", "lead source", "campaign", "channel"] },
  { key: "notes", label: "Notes", aliases: ["notes", "note", "remarks", "remark", "comments", "comment", "description"] },
];
const CHUNK = 500;

function guess(headers: string[]): Record<LeadField, number | null> {
  const low = headers.map((h) => h.toLowerCase().replace(/[_.:]+/g, " ").replace(/\s+/g, " ").trim());
  const used = new Set<number>();
  const out = {} as Record<LeadField, number | null>;
  for (const f of FIELDS) {
    let i = low.findIndex((h, j) => !used.has(j) && f.aliases.includes(h));
    if (i < 0) i = low.findIndex((h, j) => !used.has(j) && f.aliases.slice(0, 3).some((a) => h.includes(a)));
    out[f.key] = i >= 0 ? i : null;
    if (i >= 0) used.add(i);
  }
  return out;
}

async function readFile(file: File): Promise<string[][]> {
  const name = file.name.toLowerCase();
  let rows: string[][];
  if (name.endsWith(".xlsx") || name.endsWith(".xlsm")) {
    const { readSheet } = await import("read-excel-file/browser");
    const data = await readSheet(file);
    rows = data.map((r) => r.map((c) => (c == null ? "" : c instanceof Date ? c.toISOString().slice(0, 10) : String(c)).trim()));
  } else if (name.endsWith(".csv") || name.endsWith(".txt")) {
    const Papa = (await import("papaparse")).default;
    const res = Papa.parse<string[]>(await file.text(), { skipEmptyLines: "greedy" });
    rows = res.data.map((r) => r.map((c) => String(c ?? "").trim()));
  } else {
    throw new Error("Choose a .csv or .xlsx file.");
  }
  rows = rows.filter((r) => r.some(Boolean));
  if (rows.length < 2) throw new Error("The file has no rows under the header.");
  return rows;
}

export function ImportLeads({ reps, projects }: { reps: Rep[]; projects: { id: string; name: string }[] }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<string | null>(null);
  const [headers, setHeaders] = useState<string[]>([]);
  const [body, setBody] = useState<string[][]>([]);
  const [map, setMap] = useState<Record<LeadField, number | null> | null>(null);
  const [source, setSource] = useState("");
  const [assign, setAssign] = useState<string[]>([]);
  const [project, setProject] = useState("none");
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [done, setDone] = useState<{ added: number; duplicates: number; skipped: number } | null>(null);

  const reset = () => { setFile(null); setHeaders([]); setBody([]); setMap(null); setSource(""); setAssign([]); setProject("none"); setError(null); setProgress(null); setDone(null); };

  const pick = async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    try {
      const rows = await readFile(f);
      const h = rows[0].map((x, i) => x || `Column ${i + 1}`);
      setHeaders(h);
      setBody(rows.slice(1).map((r) => [...r, ...Array(Math.max(0, h.length - r.length)).fill("")]));
      setMap(guess(h));
      setFile(f.name);
      setSource(f.name.replace(/\.[^.]+$/, ""));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read that file.");
    }
  };

  const run = async () => {
    if (!map) return;
    const mapped = new Set(Object.values(map).filter((v): v is number => v != null));
    const rows: ImportRow[] = body.map((r) => {
      const fields: ImportRow["fields"] = {};
      for (const f of FIELDS) if (map[f.key] != null) fields[f.key] = r[map[f.key]!];
      const extra: Record<string, string> = {};
      headers.forEach((h, i) => { if (!mapped.has(i) && r[i]) extra[h] = r[i]; });
      return { fields, extra };
    });
    const total = { added: 0, duplicates: 0, skipped: 0 };
    setProgress(0);
    for (let i = 0; i < rows.length; i += CHUNK) {
      const res = await importLeads(rows.slice(i, i + CHUNK), { source: source.trim() || null, assignTo: assign, offset: total.added, projectId: project === "none" ? null : project });
      if (res.error) { setError(`Stopped after ${total.added} leads: ${res.error}`); setProgress(null); setDone(total); return; }
      total.added += res.added; total.duplicates += res.duplicates; total.skipped += res.skipped;
      setProgress(Math.min(100, Math.round(((i + CHUNK) / rows.length) * 100)));
    }
    setProgress(null);
    setDone(total);
    router.refresh();
  };

  const canImport = !!map && (map.name != null || map.phone != null);

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
      <Dialog.Trigger><Button variant="soft"><UploadSimple size={16} /> Import</Button></Dialog.Trigger>
      <Dialog.Content maxWidth="760px">
        <Dialog.Title>Import leads</Dialog.Title>
        <Dialog.Description size="2" color="gray" mb="4">
          A CSV or Excel file with one lead per row and column names in the first row. Numbers already in DialTap are skipped.
        </Dialog.Description>

        {error && <Callout.Root color="red" size="1" mb="3"><Callout.Icon><WarningCircle /></Callout.Icon><Callout.Text>{error}</Callout.Text></Callout.Root>}

        {done ? (
          <Flex direction="column" gap="4">
            <Callout.Root color="jade"><Callout.Icon><CheckCircle /></Callout.Icon>
              <Callout.Text>
                <strong className="tabular">{done.added}</strong> {done.added === 1 ? "lead" : "leads"} added.
                {done.duplicates > 0 && <> <span className="tabular">{done.duplicates}</span> already in DialTap, skipped.</>}
                {done.skipped > 0 && <> <span className="tabular">{done.skipped}</span> {done.skipped === 1 ? "row" : "rows"} without a name or phone ignored.</>}
              </Callout.Text>
            </Callout.Root>
            <Flex justify="end"><Dialog.Close><Button>Done</Button></Dialog.Close></Flex>
          </Flex>
        ) : !map ? (
          <button type="button" className="dropzone" onClick={() => input.current?.click()}
            onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void pick(e.dataTransfer.files[0]); }}>
            <FileArrowUp size={30} />
            <Text size="2" weight="medium">Drop a file here, or click to choose</Text>
            <Text size="1" color="gray">.csv or .xlsx</Text>
            <input ref={input} type="file" accept=".csv,.xlsx,.xlsm,.txt" hidden onChange={(e) => void pick(e.target.files?.[0])} />
          </button>
        ) : (
          <Flex direction="column" gap="4">
            <Text size="2"><strong>{file}</strong> <Text color="gray" className="tabular">{body.length} rows</Text></Text>
            <div>
              <Text as="p" size="2" weight="medium" mb="2">Match columns</Text>
              <div className="map-grid">
                {FIELDS.map((f) => (
                  <Flex key={f.key} align="center" gap="2">
                    <Text size="2" style={{ width: 72 }}>{f.label}</Text>
                    <Select.Root value={map[f.key] == null ? "none" : String(map[f.key])} onValueChange={(v) => setMap({ ...map, [f.key]: v === "none" ? null : Number(v) })}>
                      <Select.Trigger style={{ flex: 1 }} aria-label={`${f.label} column`} />
                      <Select.Content>
                        <Select.Item value="none">Not in this file</Select.Item>
                        {headers.map((h, i) => <Select.Item key={i} value={String(i)}>{h}</Select.Item>)}
                      </Select.Content>
                    </Select.Root>
                  </Flex>
                ))}
              </div>
              <Text as="p" size="1" color="gray" mt="2">Other columns are kept on each lead as extra details.</Text>
            </div>
            <div style={{ overflowX: "auto" }}>
              <Table.Root size="1" variant="surface">
                <Table.Header><Table.Row>{FIELDS.filter((f) => map[f.key] != null).map((f) => <Table.ColumnHeaderCell key={f.key}>{f.label}</Table.ColumnHeaderCell>)}</Table.Row></Table.Header>
                <Table.Body>
                  {body.slice(0, 4).map((r, i) => (
                    <Table.Row key={i}>{FIELDS.filter((f) => map[f.key] != null).map((f) => <Table.Cell key={f.key}>{r[map[f.key]!] || <Text color="gray">-</Text>}</Table.Cell>)}</Table.Row>
                  ))}
                </Table.Body>
              </Table.Root>
            </div>
            <Flex gap="4" wrap="wrap">
              <div className="field" style={{ flex: 1, minWidth: 220 }}>
                <label htmlFor="imp-source">Source label</label>
                <TextField.Root id="imp-source" value={source} onChange={(e) => setSource(e.target.value)} />
              </div>
              {projects.length > 0 && (
                <div className="field" style={{ flex: 1, minWidth: 200 }}>
                  <label htmlFor="imp-project">Project</label>
                  <Select.Root value={project} onValueChange={setProject}>
                    <Select.Trigger id="imp-project" />
                    <Select.Content position="popper">
                      <Select.Item value="none">No project</Select.Item>
                      {projects.map((p) => <Select.Item key={p.id} value={p.id}>{p.name}</Select.Item>)}
                    </Select.Content>
                  </Select.Root>
                </div>
              )}
              <div className="field" style={{ flex: 1.4, minWidth: 260 }}>
                <label>Give these leads to</label>
                <Flex gap="2" wrap="wrap" pt="1">
                  {reps.map((r) => (
                    <Text as="label" size="2" key={r.id}>
                      <Flex gap="1" align="center"><Checkbox checked={assign.includes(r.id)} onCheckedChange={(c) => setAssign(c ? [...assign, r.id] : assign.filter((x) => x !== r.id))} />{r.name}</Flex>
                    </Text>
                  ))}
                </Flex>
                <Text size="1" color="gray">{assign.length === 0 ? "Nobody yet: assign later." : assign.length === 1 ? "All to one person." : <>Shared out in turn <Badge size="1" variant="soft">{assign.length} people</Badge></>}</Text>
              </div>
            </Flex>
            {progress != null && <Progress value={progress} aria-label="Import progress" />}
            <Flex justify="between" gap="2">
              <Button variant="ghost" color="gray" onClick={reset} disabled={progress != null}>Choose another file</Button>
              <Button onClick={run} disabled={!canImport} loading={progress != null}>Import {body.length} rows</Button>
            </Flex>
            {!canImport && <Text size="1" color="red">Match at least the Name or the Phone column.</Text>}
          </Flex>
        )}
      </Dialog.Content>
    </Dialog.Root>
  );
}
