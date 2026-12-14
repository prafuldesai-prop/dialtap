"use client";
import { useActionState, useState, useTransition, startTransition } from "react";
import { Badge, Button, Callout, Checkbox, Flex, Grid, IconButton, Popover, Select, Text, TextArea, TextField } from "@radix-ui/themes";
import { CalendarPlus, Check, CheckCircle, ClockClockwise, WarningCircle, X } from "@phosphor-icons/react";
import { fmtWhen, LEAD_STATUS } from "@/lib/format";
import { NO_APP_REASONS, NOT_CONNECTED, OUTCOMES } from "@/lib/crm";
import { submitKeeping, type FormState } from "@/lib/form";
import { addFollowup, logManualCall, setFollowup, updateLead } from "../actions";

function Msg({ s }: { s: FormState }) {
  if (s?.error) return <Callout.Root color="red" size="1"><Callout.Icon><WarningCircle /></Callout.Icon><Callout.Text>{s.error}</Callout.Text></Callout.Root>;
  if (s?.ok) return <Callout.Root color="jade" size="1"><Callout.Icon><CheckCircle /></Callout.Icon><Callout.Text>{s.ok}</Callout.Text></Callout.Root>;
  return null;
}

/** "2026-12-15T11:00" for <input type="datetime-local">, in India time. */
function localInput(d: Date) {
  const p = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(d);
  return p.replace(" ", "T");
}

export function LogCall({ leadId }: { leadId: number }) {
  const [round, setRound] = useState(0);
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <Flex className="panel" p="3" pl="4" align="center" justify="between" gap="3">
        <Text size="2" color="gray">Took a call outside DialTap?</Text>
        <Button variant="soft" onClick={() => { setOpen(true); setRound((r) => r + 1); }}>Log a call</Button>
      </Flex>
    );
  }
  return <LogCallForm key={round} leadId={leadId} onClose={() => setOpen(false)} />;
}

function LogCallForm({ leadId, onClose }: { leadId: number; onClose: () => void }) {
  const [state, action, pending] = useActionState(logManualCall.bind(null, leadId), null);
  const [outcome, setOutcome] = useState("");
  const notConnected = (NOT_CONNECTED as readonly string[]).includes(outcome);
  if (state?.ok) {
    return (
      <section className="panel"><div className="panel-body"><Flex direction="column" gap="3">
        <Msg s={state} />
        <Flex justify="end"><Button variant="soft" onClick={onClose}>Close</Button></Flex>
      </Flex></div></section>
    );
  }
  return (
    <section className="panel">
      <div className="panel-head"><Text weight="medium">Log a call</Text><IconButton variant="ghost" color="gray" onClick={onClose} aria-label="Close"><X /></IconButton></div>
      <form onSubmit={submitKeeping(action, startTransition)} className="panel-body">
        <Flex direction="column" gap="3">
          <Msg s={state} />
          <Grid columns={{ initial: "1", sm: "2" }} gap="3">
            <div className="field">
              <label htmlFor="lc-outcome">What happened</label>
              <Select.Root name="outcome" value={outcome} onValueChange={setOutcome} required>
                <Select.Trigger id="lc-outcome" placeholder="Choose" />
                <Select.Content>{Object.entries(OUTCOMES).map(([k, v]) => <Select.Item key={k} value={k}>{v.label}</Select.Item>)}</Select.Content>
              </Select.Root>
            </div>
            <div className="field">
              <label htmlFor="lc-reason">Why not in DialTap</label>
              <Select.Root name="no_app_reason">
                <Select.Trigger id="lc-reason" placeholder={notConnected ? "Optional" : "Choose"} />
                <Select.Content>{Object.entries(NO_APP_REASONS).map(([k, v]) => <Select.Item key={k} value={k}>{v}</Select.Item>)}</Select.Content>
              </Select.Root>
            </div>
          </Grid>
          {!notConnected && (
            <>
              <div className="field"><label htmlFor="lc-summary">Summary</label><TextArea id="lc-summary" name="summary" rows={3} placeholder="What did they say? What do they need?" /></div>
              <Grid columns={{ initial: "1", sm: "2" }} gap="3">
                <div className="field"><label htmlFor="lc-next">Next step</label><TextField.Root id="lc-next" name="next_step" /></div>
                <div className="field">
                  <label htmlFor="lc-interest">Interest</label>
                  <Select.Root name="interest">
                    <Select.Trigger id="lc-interest" placeholder="Not sure" />
                    <Select.Content><Select.Item value="hot">Hot</Select.Item><Select.Item value="warm">Warm</Select.Item><Select.Item value="cold">Cold</Select.Item></Select.Content>
                  </Select.Root>
                </div>
              </Grid>
            </>
          )}
          <Grid columns={{ initial: "1", sm: "2" }} gap="3">
            <div className="field"><label htmlFor="lc-fu">Next follow-up</label><TextField.Root id="lc-fu" name="followup_at" type="datetime-local" /></div>
            <div className="field"><label htmlFor="lc-dur">Length (minutes)</label><TextField.Root id="lc-dur" name="duration_min" type="number" min="0" step="1" /></div>
          </Grid>
          <Text as="label" size="2"><Flex gap="2" align="center"><Checkbox name="flagged" /> Flag as a real chance</Flex></Text>
          <Text size="1" color="gray">Leave the follow-up empty and DialTap sets one using the team&apos;s follow-up rules.</Text>
          <Flex justify="end"><Button type="submit" loading={pending} disabled={!outcome}>Log call</Button></Flex>
        </Flex>
      </form>
    </section>
  );
}

interface Followup { id: number; due_at: string; note: string | null; source: string; status: string; reschedules: number }

export function FollowupList({ items }: { items: Followup[] }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const now = new Date().toISOString();
  if (!items.length) return <div className="empty" style={{ paddingBottom: 12 }}><Text size="2">No follow-ups.</Text></div>;
  return (
    <ul className="fu-list" aria-busy={pending}>
      {err && <li><Text size="1" color="red">{err}</Text></li>}
      {items.map((f) => (
        <li key={f.id} className={f.status !== "open" ? "fu-closed" : undefined}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <Flex gap="2" align="center">
              <Text size="2" weight="medium" color={f.status === "open" && f.due_at < now ? "red" : undefined}>{fmtWhen(f.due_at)}</Text>
              {f.status !== "open" && <Badge size="1" variant="soft" color="gray">{f.status === "done" ? "Done" : "Cancelled"}</Badge>}
              {f.reschedules > 0 && <Text size="1" color="gray">moved {f.reschedules}x</Text>}
            </Flex>
            {f.note && <Text as="div" size="1" color="gray" truncate>{f.note}</Text>}
          </div>
          {f.status === "open" && (
            <Flex gap="1">
              <Reschedule onSave={(due, reason) => start(async () => { const r = await setFollowup(f.id, { due_at: due, reason }); setErr(r?.error ?? null); })} />
              <IconButton size="1" variant="soft" aria-label="Mark done" onClick={() => start(async () => { const r = await setFollowup(f.id, { status: "done" }); setErr(r?.error ?? null); })}><Check /></IconButton>
            </Flex>
          )}
        </li>
      ))}
    </ul>
  );
}

export function Reschedule({ onSave }: { onSave: (dueLocal: string, reason: string) => void }) {
  const [due, setDue] = useState(() => localInput(new Date(Date.now() + 86_400_000)));
  const [reason, setReason] = useState("");
  return (
    <Popover.Root>
      <Popover.Trigger><IconButton size="1" variant="soft" color="gray" aria-label="Reschedule"><ClockClockwise /></IconButton></Popover.Trigger>
      <Popover.Content width="280px">
        <Flex direction="column" gap="2">
          <div className="field"><label htmlFor="rs-due">Move to</label><TextField.Root id="rs-due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} /></div>
          <div className="field"><label htmlFor="rs-why">Why</label><TextField.Root id="rs-why" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Optional" /></div>
          <Popover.Close><Button size="2" onClick={() => onSave(due, reason)} disabled={!due}>Move</Button></Popover.Close>
        </Flex>
      </Popover.Content>
    </Popover.Root>
  );
}

export function AddFollowup({ leadId }: { leadId: number }) {
  const [state, action, pending] = useActionState(addFollowup.bind(null, leadId), null);
  const [show, setShow] = useState(false);
  if (!show) return <Button size="1" variant="ghost" onClick={() => setShow(true)}><CalendarPlus size={14} /> Add follow-up</Button>;
  return (
    <form onSubmit={submitKeeping(action, startTransition)}>
      <Flex direction="column" gap="2">
        <Msg s={state} />
        <Flex gap="2" wrap="wrap">
          <TextField.Root name="due_at" type="datetime-local" required defaultValue={localInput(new Date(Date.now() + 86_400_000))} aria-label="When" />
          <TextField.Root name="note" placeholder="Note (optional)" style={{ flex: 1, minWidth: 140 }} aria-label="Note" />
          <Button type="submit" size="2" loading={pending}>Add</Button>
        </Flex>
      </Flex>
    </form>
  );
}

interface LeadFields { id: number; name: string; phone: string | null; company: string | null; email: string | null; city: string | null; notes: string | null; status: string; temperature: string | null }

export function EditLead({ lead, isAdmin, ownerId, reps, projectId, projects }: {
  lead: LeadFields; isAdmin: boolean; ownerId: string | null; reps: { id: string; name: string }[];
  projectId: string | null; projects: { id: string; name: string }[];
}) {
  const [state, action, pending] = useActionState(updateLead.bind(null, lead.id), null);
  return (
    <form onSubmit={submitKeeping(action, startTransition)}>
      <Flex direction="column" gap="3">
        <Msg s={state} />
        <Grid columns="2" gap="3">
          <div className="field">
            <label htmlFor="el-status">Status</label>
            <Select.Root name="status" defaultValue={lead.status}>
              <Select.Trigger id="el-status" />
              <Select.Content>{Object.entries(LEAD_STATUS).map(([k, v]) => <Select.Item key={k} value={k}>{v.label}</Select.Item>)}</Select.Content>
            </Select.Root>
          </div>
          <div className="field">
            <label htmlFor="el-temp">Interest</label>
            <Select.Root name="temperature" defaultValue={lead.temperature ?? "none"}>
              <Select.Trigger id="el-temp" />
              <Select.Content><Select.Item value="none">Not set</Select.Item><Select.Item value="hot">Hot</Select.Item><Select.Item value="warm">Warm</Select.Item><Select.Item value="cold">Cold</Select.Item></Select.Content>
            </Select.Root>
          </div>
        </Grid>
        {isAdmin && (
          <Grid columns="2" gap="3">
          <div className="field">
            <label htmlFor="el-owner">Owner</label>
            <Select.Root name="owner_id" defaultValue={ownerId ?? "none"}>
              <Select.Trigger id="el-owner" />
              <Select.Content>
                <Select.Item value="none">Unassigned</Select.Item>
                {reps.map((r) => <Select.Item key={r.id} value={r.id}>{r.name}</Select.Item>)}
              </Select.Content>
            </Select.Root>
          </div>
          <div className="field">
            <label htmlFor="el-project">Project</label>
            <Select.Root name="project_id" defaultValue={projectId ?? "none"}>
              <Select.Trigger id="el-project" />
              <Select.Content>
                <Select.Item value="none">No project</Select.Item>
                {projects.map((p) => <Select.Item key={p.id} value={p.id}>{p.name}</Select.Item>)}
              </Select.Content>
            </Select.Root>
          </div>
          </Grid>
        )}
        <div className="field"><label htmlFor="el-name">Name</label><TextField.Root id="el-name" name="name" defaultValue={lead.name} required /></div>
        <Grid columns="2" gap="3">
          <div className="field"><label htmlFor="el-phone">Phone</label><TextField.Root id="el-phone" name="phone" defaultValue={lead.phone ?? ""} /></div>
          <div className="field"><label htmlFor="el-city">City</label><TextField.Root id="el-city" name="city" defaultValue={lead.city ?? ""} /></div>
        </Grid>
        <div className="field"><label htmlFor="el-company">Company</label><TextField.Root id="el-company" name="company" defaultValue={lead.company ?? ""} /></div>
        <div className="field"><label htmlFor="el-email">Email</label><TextField.Root id="el-email" name="email" type="email" defaultValue={lead.email ?? ""} /></div>
        <div className="field"><label htmlFor="el-notes">Notes</label><TextArea id="el-notes" name="notes" rows={3} defaultValue={lead.notes ?? ""} /></div>
        <Flex justify="end"><Button type="submit" variant="soft" loading={pending}>Save details</Button></Flex>
      </Flex>
    </form>
  );
}
