"use client";
import { useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertDialog, Badge, Button, Callout, Dialog, Flex, IconButton, Table, Text, TextArea, TextField, Tooltip,
} from "@radix-ui/themes";
import {
  ArrowClockwise, CheckCircle, FileArrowUp, FilePdf, FileDoc, FileText, MagnifyingGlass, PencilSimple, Plus, Trash, WarningCircle,
} from "@phosphor-icons/react";
import { createBrowserSupabase } from "@/lib/supabase/browser";
import { fmtBytes, fmtWhen } from "@/lib/format";
import {
  askProject, createProject, deleteDocument, deleteProject, prepareDocument, registerDocument, updateProject, type AskResult,
} from "./actions";

function ErrorNote({ text }: { text?: string }) {
  if (!text) return null;
  return <Callout.Root color="red" size="1"><Callout.Icon><WarningCircle /></Callout.Icon><Callout.Text>{text}</Callout.Text></Callout.Root>;
}

/* ------------------------------------------------------------------ create / edit / delete */

export function NewProject() {
  const [round, setRound] = useState(0);
  return (
    <Dialog.Root onOpenChange={(o) => { if (o) setRound((r) => r + 1); }}>
      <Dialog.Trigger><Button><Plus size={16} /> New project</Button></Dialog.Trigger>
      <Dialog.Content maxWidth="480px"><ProjectForm key={round} /></Dialog.Content>
    </Dialog.Root>
  );
}

function ProjectForm({ project }: { project?: { id: string; name: string; description: string } }) {
  const [state, action, pending] = useActionState(project ? updateProject : createProject, null);
  return (
    <>
      <Dialog.Title>{project ? "Edit project" : "New project"}</Dialog.Title>
      <Dialog.Description size="2" color="gray" mb="4">
        A project is one product or offer, for example a course or a housing scheme. Leads linked to it get answers from its documents.
      </Dialog.Description>
      <form action={action}>
        <Flex direction="column" gap="4">
          <ErrorNote text={state?.error} />
          {state?.ok && <Callout.Root color="jade" size="1"><Callout.Icon><CheckCircle /></Callout.Icon><Callout.Text>{state.ok}</Callout.Text></Callout.Root>}
          {project && <input type="hidden" name="id" value={project.id} />}
          <div className="field">
            <label htmlFor="p-name">Name</label>
            <TextField.Root id="p-name" name="name" required maxLength={80} defaultValue={project?.name} />
          </div>
          <div className="field">
            <label htmlFor="p-desc">What it is</label>
            <TextArea id="p-desc" name="description" rows={3} maxLength={600} defaultValue={project?.description}
              placeholder="One or two lines reps can read before a call" />
          </div>
          <Flex justify="end" gap="2">
            <Dialog.Close><Button variant="soft" color="gray" type="button">{state?.ok ? "Close" : "Cancel"}</Button></Dialog.Close>
            <Button type="submit" loading={pending}>{project ? "Save" : "Create project"}</Button>
          </Flex>
        </Flex>
      </form>
    </>
  );
}

export function EditProject({ project }: { project: { id: string; name: string; description: string } }) {
  const [round, setRound] = useState(0);
  return (
    <Dialog.Root onOpenChange={(o) => { if (o) setRound((r) => r + 1); }}>
      <Dialog.Trigger><Button variant="soft" color="gray"><PencilSimple size={16} /> Edit</Button></Dialog.Trigger>
      <Dialog.Content maxWidth="480px"><ProjectForm key={round} project={project} /></Dialog.Content>
    </Dialog.Root>
  );
}

export function DeleteProject({ id, name, docs }: { id: string; name: string; docs: number }) {
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger><Button variant="soft" color="red"><Trash size={16} /> Delete</Button></AlertDialog.Trigger>
      <AlertDialog.Content maxWidth="440px">
        <AlertDialog.Title>Delete {name}?</AlertDialog.Title>
        <AlertDialog.Description size="2">
          {docs ? `Its ${docs} document${docs === 1 ? "" : "s"} and everything read from them are deleted. ` : ""}
          Leads stay, but are no longer linked to a project. This can&apos;t be undone.
        </AlertDialog.Description>
        {error && <Text as="p" size="2" color="red" mt="2">{error}</Text>}
        <Flex gap="2" mt="4" justify="end">
          <AlertDialog.Cancel><Button variant="soft" color="gray">Cancel</Button></AlertDialog.Cancel>
          <Button color="red" loading={pending} onClick={() => start(async () => { const r = await deleteProject(id); if (r?.error) setError(r.error); })}>Delete project</Button>
        </Flex>
      </AlertDialog.Content>
    </AlertDialog.Root>
  );
}

/* ------------------------------------------------------------------ documents */

export interface Doc {
  id: string; name: string; size_bytes: number; status: "pending" | "processing" | "ready" | "failed";
  error: string | null; chunk_count: number; created_at: string;
}

const STATUS: Record<Doc["status"], { label: string; color: "gray" | "amber" | "jade" | "red" }> = {
  pending: { label: "Waiting", color: "gray" },
  processing: { label: "Reading", color: "amber" },
  ready: { label: "Ready", color: "jade" },
  failed: { label: "Failed", color: "red" },
};

const fileIcon = (name: string) => {
  const ext = name.toLowerCase().split(".").pop();
  if (ext === "pdf") return <FilePdf size={18} />;
  if (ext === "docx") return <FileDoc size={18} />;
  return <FileText size={18} />;
};

async function startProcessing(id: string): Promise<string | undefined> {
  const r = await fetch(`/api/projects/documents/${id}/process`, { method: "POST" });
  if (r.ok) return undefined;
  const body = (await r.json().catch(() => ({}))) as { error?: string };
  return body.error ?? `The server answered ${r.status}.`;
}

export function UploadDocuments({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [progress, setProgress] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = Array.from(files);
    const problems: string[] = [];
    const supabase = createBrowserSupabase();
    for (const [i, f] of list.entries()) {
      setProgress(`Uploading ${f.name} (${i + 1} of ${list.length})`);
      const prep = await prepareDocument(projectId, f.name, f.size);
      if (prep.error || !prep.path || !prep.token) { problems.push(prep.error ?? `${f.name}: upload refused.`); continue; }
      const up = await supabase.storage.from("documents").uploadToSignedUrl(prep.path, prep.token, f, { contentType: f.type || "application/octet-stream" });
      if (up.error) { problems.push(`${f.name}: ${up.error.message}`); continue; }
      const reg = await registerDocument({ projectId, path: prep.path, name: f.name, size: f.size, mime: f.type });
      if (reg.error || !reg.id) { problems.push(`${f.name}: ${reg.error}`); continue; }
      const err = await startProcessing(reg.id);
      if (err) problems.push(`${f.name}: ${err}`);
    }
    setProgress(null);
    setErrors(problems);
    router.refresh();
  };

  return (
    <Flex direction="column" gap="3">
      {errors.map((e) => <ErrorNote key={e} text={e} />)}
      <label className="dropzone dropzone-sm" aria-busy={!!progress}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); if (!progress) void upload(e.dataTransfer.files); }}>
        <FileArrowUp size={24} />
        <Text size="2" weight="medium">{progress ?? "Drop files here or choose them"}</Text>
        <Text size="1" color="gray">PDF, Word (.docx), .txt or .md, up to 20 MB each</Text>
        <input type="file" multiple accept=".pdf,.docx,.txt,.md" hidden disabled={!!progress}
          onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
      </label>
    </Flex>
  );
}

export function DocumentTable({ docs }: { docs: Doc[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  const working = docs.some((d) => d.status === "pending" || d.status === "processing");

  // While anything is being read, check again every few seconds.
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(t);
  }, [working, router]);

  if (!docs.length) {
    return <div className="empty"><FileText size={26} /><Text size="2">No documents yet. Upload brochures, price lists, FAQs or scripts for this project.</Text></div>;
  }
  return (
    <>
      {error && <div style={{ padding: "12px 18px 0" }}><ErrorNote text={error} /></div>}
      <Table.Root size="2" aria-busy={pending}>
        <Table.Header>
          <Table.Row>
            <Table.ColumnHeaderCell>Document</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell>Status</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell>Passages</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell>Added</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell width="88px"><span className="sr-only">Actions</span></Table.ColumnHeaderCell>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {docs.map((d) => {
            const s = STATUS[d.status];
            return (
              <Table.Row key={d.id} align="center">
                <Table.Cell>
                  <Flex align="center" gap="2" style={{ color: "var(--gray-11)" }}>
                    {fileIcon(d.name)}
                    <div style={{ minWidth: 0 }}>
                      <Text as="div" size="2" weight="medium" truncate style={{ color: "var(--gray-12)", maxWidth: 360 }}>{d.name}</Text>
                      <Text as="div" size="1" color="gray">{fmtBytes(d.size_bytes)}</Text>
                    </div>
                  </Flex>
                </Table.Cell>
                <Table.Cell>
                  <Badge color={s.color} variant="soft">{s.label}</Badge>
                  {d.status === "failed" && d.error && <Text as="div" size="1" color="red" mt="1" style={{ maxWidth: 320 }}>{d.error}</Text>}
                </Table.Cell>
                <Table.Cell><Text size="2" className="tabular">{d.status === "ready" ? d.chunk_count : "-"}</Text></Table.Cell>
                <Table.Cell><Text size="2" color="gray">{fmtWhen(d.created_at)}</Text></Table.Cell>
                <Table.Cell>
                  <Flex gap="1" justify="end">
                    {(d.status === "failed" || d.status === "ready") && (
                      <Tooltip content="Read again">
                        <IconButton variant="ghost" color="gray" aria-label={`Read ${d.name} again`} disabled={pending}
                          onClick={() => start(async () => { setError(await startProcessing(d.id)); router.refresh(); })}>
                          <ArrowClockwise size={16} />
                        </IconButton>
                      </Tooltip>
                    )}
                    <RemoveDocument doc={d} onError={setError} />
                  </Flex>
                </Table.Cell>
              </Table.Row>
            );
          })}
        </Table.Body>
      </Table.Root>
    </>
  );
}

function RemoveDocument({ doc, onError }: { doc: Doc; onError: (e?: string) => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <AlertDialog.Root>
      <Tooltip content="Delete">
        <AlertDialog.Trigger><IconButton variant="ghost" color="gray" aria-label={`Delete ${doc.name}`}><Trash size={16} /></IconButton></AlertDialog.Trigger>
      </Tooltip>
      <AlertDialog.Content maxWidth="420px">
        <AlertDialog.Title>Delete {doc.name}?</AlertDialog.Title>
        <AlertDialog.Description size="2">Vani stops using it for answers. This can&apos;t be undone.</AlertDialog.Description>
        <Flex gap="2" mt="4" justify="end">
          <AlertDialog.Cancel><Button variant="soft" color="gray">Cancel</Button></AlertDialog.Cancel>
          <AlertDialog.Action>
            <Button color="red" loading={pending} onClick={() => start(async () => { const r = await deleteDocument(doc.id); onError(r.error); router.refresh(); })}>Delete</Button>
          </AlertDialog.Action>
        </Flex>
      </AlertDialog.Content>
    </AlertDialog.Root>
  );
}

/* ------------------------------------------------------------------ ask */

/** Turns "[2]" citations in the answer into small superscript markers. */
function Cited({ text }: { text: string }) {
  const parts = text.split(/(\[\d+\])/g);
  return <>{parts.map((p, i) => (/^\[\d+\]$/.test(p) ? <sup key={i} className="cite">{p.slice(1, -1)}</sup> : p))}</>;
}

export function AskProject({ projectId, ready }: { projectId: string; ready: boolean }) {
  const [q, setQ] = useState("");
  const [asked, setAsked] = useState("");
  const [res, setRes] = useState<AskResult | null>(null);
  const [pending, start] = useTransition();

  const ask = (e: React.FormEvent) => {
    e.preventDefault();
    const question = q.trim();
    if (!question) return;
    setAsked(question);
    start(async () => setRes(await askProject(projectId, question)));
  };

  return (
    <Flex direction="column" gap="3">
      <form onSubmit={ask}>
        <Flex gap="2">
          <TextField.Root style={{ flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} maxLength={500} disabled={!ready}
            placeholder={ready ? "What is the fee, and can it be paid monthly?" : "Ask once a document is ready"} aria-label="Question">
            <TextField.Slot><MagnifyingGlass size={16} /></TextField.Slot>
          </TextField.Root>
          <Button type="submit" loading={pending} disabled={!ready || !q.trim()}>Ask</Button>
        </Flex>
      </form>
      {pending && <Text size="2" color="gray">Searching the documents for &ldquo;{asked}&rdquo;</Text>}
      {!pending && res && (
        <Flex direction="column" gap="3">
          <ErrorNote text={res.error} />
          {res.answer && <div className="answer"><Text size="2"><Cited text={res.answer} /></Text></div>}
          {res.note && <Callout.Root color="gray" size="1"><Callout.Text>{res.note}</Callout.Text></Callout.Root>}
          {!!res.passages?.length && (
            <ol className="sources">
              {res.passages.map((p) => (
                <li key={p.id}>
                  <Flex justify="between" gap="3" mb="1">
                    <Text size="1" weight="medium">{p.document_name}</Text>
                    <Text size="1" color="gray" className="tabular">{Math.round(p.similarity * 100)}% match</Text>
                  </Flex>
                  <Text as="p" size="1" color="gray" className="clamp-3">{p.content}</Text>
                </li>
              ))}
            </ol>
          )}
        </Flex>
      )}
    </Flex>
  );
}
