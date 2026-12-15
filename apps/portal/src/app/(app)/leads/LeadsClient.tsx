"use client";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { AlertDialog, Badge, Button, Callout, Checkbox, Flex, Popover, Select, Table, Text, TextField } from "@radix-ui/themes";
import { AddressBook, Books, Flag, MagnifyingGlass, UserSwitch, WarningCircle } from "@phosphor-icons/react";
import { fmtWhen, LEAD_STATUS } from "@/lib/format";
import { leadWindow, windowState, zoneLabel, type CallingHours } from "@/lib/callhours";
import { assignLeads, deleteLeads, setLeadsProject } from "./actions";
import { Person } from "@/components/Person";

export interface Rep { id: string; name: string }
export interface ProjectOpt { id: string; name: string }
export interface LeadRow {
  id: number; name: string; company: string | null; phone: string | null; city: string | null; country: string | null; timezone: string | null; status: string;
  temperature: string | null; flagged: boolean; last_contact_at: string | null; owner_id: string | null;
}

export function LeadsFilters({ isAdmin, reps, projects, countries }: { isAdmin: boolean; reps: Rep[]; projects: ProjectOpt[]; countries: string[] }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const [q, setQ] = useState(sp.get("q") ?? "");
  const set = (k: string, v: string | null) => {
    const u = new URLSearchParams(sp);
    if (v) u.set(k, v); else u.delete(k);
    u.delete("page");
    router.replace(`${path}?${u}`);
  };
  useEffect(() => {
    const t = setTimeout(() => { if (q !== (sp.get("q") ?? "")) set("q", q.trim() || null); }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  return (
    <Flex gap="2" mb="3" wrap="wrap">
      <TextField.Root placeholder="Search name, company, phone, place" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1, minWidth: 240, maxWidth: 420 }} aria-label="Search leads">
        <TextField.Slot><MagnifyingGlass size={16} /></TextField.Slot>
      </TextField.Root>
      <Select.Root value={sp.get("status") ?? "all"} onValueChange={(v) => set("status", v === "all" ? null : v)}>
        <Select.Trigger aria-label="Status" />
        <Select.Content>
          <Select.Item value="all">Any status</Select.Item>
          {Object.entries(LEAD_STATUS).map(([k, v]) => <Select.Item key={k} value={k}>{v.label}</Select.Item>)}
        </Select.Content>
      </Select.Root>
      <Select.Root value={sp.get("when") ?? "all"} onValueChange={(v) => set("when", v === "all" ? null : v)}>
        <Select.Trigger aria-label="Calling hours" />
        <Select.Content>
          <Select.Item value="all">Any time</Select.Item>
          <Select.Item value="open">Callable now</Select.Item>
        </Select.Content>
      </Select.Root>
      {countries.length > 0 && (
        <Select.Root value={sp.get("country") ?? "all"} onValueChange={(v) => set("country", v === "all" ? null : v)}>
          <Select.Trigger aria-label="Country" />
          <Select.Content>
            <Select.Item value="all">Any country</Select.Item>
            <Select.Item value="none">No country</Select.Item>
            <Select.Separator />
            {countries.map((c) => <Select.Item key={c} value={c}>{c}</Select.Item>)}
          </Select.Content>
        </Select.Root>
      )}
      {projects.length > 0 && (
        <Select.Root value={sp.get("project") ?? "all"} onValueChange={(v) => set("project", v === "all" ? null : v)}>
          <Select.Trigger aria-label="Project" />
          <Select.Content>
            <Select.Item value="all">Any project</Select.Item>
            <Select.Item value="none">No project</Select.Item>
            <Select.Separator />
            {projects.map((p) => <Select.Item key={p.id} value={p.id}>{p.name}</Select.Item>)}
          </Select.Content>
        </Select.Root>
      )}
      {isAdmin && (
        <Select.Root value={sp.get("owner") ?? "all"} onValueChange={(v) => set("owner", v === "all" ? null : v)}>
          <Select.Trigger aria-label="Owner" />
          <Select.Content>
            <Select.Item value="all">Anyone</Select.Item>
            <Select.Item value="none">Unassigned</Select.Item>
            <Select.Separator />
            {reps.map((r) => <Select.Item key={r.id} value={r.id}>{r.name}</Select.Item>)}
          </Select.Content>
        </Select.Root>
      )}
    </Flex>
  );
}

function AssignPopover({ reps, onAssign, busy }: { reps: Rep[]; onAssign: (ids: string[]) => void; busy: boolean }) {
  const [picked, setPicked] = useState<string[]>([]);
  return (
    <Popover.Root>
      <Popover.Trigger><Button size="2" variant="soft"><UserSwitch size={16} /> Assign</Button></Popover.Trigger>
      <Popover.Content width="300px">
        <Text as="p" size="2" weight="medium" mb="1">Assign to</Text>
        <Text as="p" size="1" color="gray" mb="3">Pick one rep, or several to share the leads out in turn.</Text>
        <Flex direction="column" gap="2" mb="3" style={{ maxHeight: 220, overflowY: "auto" }}>
          {reps.map((r) => (
            <Text as="label" size="2" key={r.id}>
              <Flex gap="2" align="center">
                <Checkbox checked={picked.includes(r.id)} onCheckedChange={(c) => setPicked(c ? [...picked, r.id] : picked.filter((x) => x !== r.id))} />
                {r.name}
              </Flex>
            </Text>
          ))}
        </Flex>
        <Flex gap="2" justify="between">
          <Button size="1" variant="ghost" color="gray" onClick={() => onAssign([])} disabled={busy}>Unassign</Button>
          <Popover.Close><Button size="2" disabled={!picked.length} loading={busy} onClick={() => onAssign(picked)}>
            {picked.length > 1 ? `Share between ${picked.length}` : "Assign"}
          </Button></Popover.Close>
        </Flex>
      </Popover.Content>
    </Popover.Root>
  );
}

function ProjectPopover({ projects, onSet, busy }: { projects: ProjectOpt[]; onSet: (id: string | null) => void; busy: boolean }) {
  const [picked, setPicked] = useState<string>("");
  return (
    <Popover.Root>
      <Popover.Trigger><Button size="2" variant="soft"><Books size={16} /> Set project</Button></Popover.Trigger>
      <Popover.Content width="300px">
        <Text as="p" size="2" weight="medium" mb="1">Link to project</Text>
        <Text as="p" size="1" color="gray" mb="3">On calls with these leads, Vani answers from this project&apos;s documents.</Text>
        <Select.Root value={picked || undefined} onValueChange={setPicked}>
          <Select.Trigger placeholder="Choose a project" style={{ width: "100%" }} />
          <Select.Content position="popper">
            {projects.map((p) => <Select.Item key={p.id} value={p.id}>{p.name}</Select.Item>)}
          </Select.Content>
        </Select.Root>
        <Flex gap="2" justify="between" mt="3">
          <Popover.Close><Button size="1" variant="ghost" color="gray" onClick={() => onSet(null)} disabled={busy}>Remove project</Button></Popover.Close>
          <Popover.Close><Button size="2" disabled={!picked} loading={busy} onClick={() => onSet(picked)}>Link</Button></Popover.Close>
        </Flex>
      </Popover.Content>
    </Popover.Root>
  );
}

/** Their local time and whether the calling window is open. Rendered on the client clock. */
export function WindowBadge({ lead, hours, now }: { lead: { country: string | null; timezone: string | null }; hours: CallingHours; now: number }) {
  const w = leadWindow(lead, hours);
  if (!w) return <Text size="1" color="gray">No country</Text>;
  const s = windowState(w, now);
  return (
    <Flex direction="column" gap="1" align="start" suppressHydrationWarning>
      <Text size="2" className="tabular" suppressHydrationWarning>{s.localTime} <Text size="1" color="gray">{zoneLabel(w.tz, now)}</Text></Text>
      <Badge size="1" variant="soft" color={s.open ? "jade" : "gray"} suppressHydrationWarning>{s.label}</Badge>
    </Flex>
  );
}

function useNow(step = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), step); return () => clearInterval(t); }, [step]);
  return now;
}

export function LeadsTable({ leads: rows, reps, projects, isAdmin, filtered, hours }: { leads: LeadRow[]; reps: Rep[]; projects: ProjectOpt[]; isAdmin: boolean; filtered: boolean; hours: CallingHours }) {
  const now = useNow();
  // Leads that can be called right now come first; the rest keep their order.
  const leads = [...rows].map((l, i) => {
    const w = leadWindow(l, hours);
    return { l, i, rank: !w ? 1 : windowState(w, now).open ? 0 : 2 };
  }).sort((a, b) => a.rank - b.rank || a.i - b.i).map((x) => x.l);
  const [sel, setSel] = useState<number[]>([]);
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  const [busy, start] = useTransition();
  const repName = new Map(reps.map((r) => [r.id, r.name]));
  const all = leads.length > 0 && sel.length === leads.length;
  const run = (fn: () => Promise<{ ok?: string; error?: string } | null>) => start(async () => { const r = await fn(); setMsg(r); if (!r?.error) setSel([]); });

  if (!leads.length) {
    return (
      <section className="panel"><div className="empty">
        <AddressBook size={26} />
        <Text size="2">{filtered ? "No leads match these filters." : isAdmin ? "No leads yet. Import a CSV or Excel file, or add one by hand." : "No leads assigned to you yet."}</Text>
      </div></section>
    );
  }
  return (
    <>
      {msg?.error && <Callout.Root color="red" size="1" mb="3"><Callout.Icon><WarningCircle /></Callout.Icon><Callout.Text>{msg.error}</Callout.Text></Callout.Root>}
      {msg?.ok && !sel.length && <Callout.Root color="jade" size="1" mb="3"><Callout.Text>{msg.ok}</Callout.Text></Callout.Root>}
      {isAdmin && sel.length > 0 && (
        <Flex className="panel" align="center" gap="3" p="2" pl="4" mb="3">
          <Text size="2" weight="medium" className="tabular" style={{ flex: 1 }}>{sel.length} selected</Text>
          <AssignPopover reps={reps} busy={busy} onAssign={(ids) => run(() => assignLeads(sel, ids))} />
          {projects.length > 0 && <ProjectPopover projects={projects} busy={busy} onSet={(id) => run(() => setLeadsProject(sel, id))} />}
          <AlertDialog.Root>
            <AlertDialog.Trigger><Button size="2" variant="soft" color="red">Delete</Button></AlertDialog.Trigger>
            <AlertDialog.Content maxWidth="420px">
              <AlertDialog.Title>Delete {sel.length} lead{sel.length === 1 ? "" : "s"}?</AlertDialog.Title>
              <AlertDialog.Description size="2">Their calls, transcripts and follow-ups are deleted too. This can&apos;t be undone.</AlertDialog.Description>
              <Flex gap="2" mt="4" justify="end">
                <AlertDialog.Cancel><Button variant="soft" color="gray">Cancel</Button></AlertDialog.Cancel>
                <AlertDialog.Action><Button color="red" onClick={() => run(() => deleteLeads(sel))}>Delete</Button></AlertDialog.Action>
              </Flex>
            </AlertDialog.Content>
          </AlertDialog.Root>
          <Button size="2" variant="ghost" color="gray" onClick={() => setSel([])}>Clear</Button>
        </Flex>
      )}
      <section className="panel" aria-busy={busy}>
        <Table.Root size="2" className="leads-table">
          <Table.Header>
            <Table.Row>
              {isAdmin && <Table.ColumnHeaderCell width="40px"><Checkbox aria-label="Select all on this page" checked={all} onCheckedChange={(c) => setSel(c ? leads.map((l) => l.id) : [])} /></Table.ColumnHeaderCell>}
              <Table.ColumnHeaderCell>Lead</Table.ColumnHeaderCell>
              <Table.ColumnHeaderCell>Phone</Table.ColumnHeaderCell>
              <Table.ColumnHeaderCell>Their time</Table.ColumnHeaderCell>
              <Table.ColumnHeaderCell>Status</Table.ColumnHeaderCell>
              {isAdmin && <Table.ColumnHeaderCell>Owner</Table.ColumnHeaderCell>}
              <Table.ColumnHeaderCell>Last contact</Table.ColumnHeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {leads.map((l) => {
              const s = LEAD_STATUS[l.status] ?? { label: l.status, color: "gray" as const };
              return (
                <Table.Row key={l.id} align="center">
                  {isAdmin && <Table.Cell><Checkbox aria-label={`Select ${l.name}`} checked={sel.includes(l.id)} onCheckedChange={(c) => setSel(c ? [...sel, l.id] : sel.filter((x) => x !== l.id))} /></Table.Cell>}
                  <Table.RowHeaderCell>
                    <Link href={`/leads/${l.id}`} className="row-link">
                      <Flex align="center" gap="2">
                        <Text weight="medium">{l.name}</Text>
                        {l.flagged && <Flag size={14} weight="fill" color="var(--amber-10)" aria-label="Flagged" />}
                        {l.temperature === "hot" && <Badge color="red" variant="soft" size="1">Hot</Badge>}
                      </Flex>
                      {(l.company || l.city || l.country) && <Text as="div" size="1" color="gray">{[l.company, l.city, l.country].filter(Boolean).join(", ")}</Text>}
                    </Link>
                  </Table.RowHeaderCell>
                  <Table.Cell><Text className="tabular" style={{ whiteSpace: "nowrap" }}>{l.phone ?? "-"}</Text></Table.Cell>
                  <Table.Cell><WindowBadge lead={l} hours={hours} now={now} /></Table.Cell>
                  <Table.Cell><Badge color={s.color} variant="soft">{s.label}</Badge></Table.Cell>
                  {isAdmin && <Table.Cell>{l.owner_id ? <Person name={repName.get(l.owner_id) ?? "Switched-off user"} /> : <Text color="gray">Unassigned</Text>}</Table.Cell>}
                  <Table.Cell><Text color="gray">{fmtWhen(l.last_contact_at)}</Text></Table.Cell>
                </Table.Row>
              );
            })}
          </Table.Body>
        </Table.Root>
      </section>
    </>
  );
}
