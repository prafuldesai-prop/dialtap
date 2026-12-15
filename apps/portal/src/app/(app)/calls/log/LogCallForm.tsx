"use client";
import Link from "next/link";
import { useActionState, useEffect, useMemo, useState, startTransition } from "react";
import { Button, Callout, Checkbox, CheckboxCards, Flex, Grid, RadioCards, Select, Text, TextArea, TextField } from "@radix-ui/themes";
import { CaretRight, MagnifyingGlass, PhoneIncoming, PhoneOutgoing, Warning, WarningCircle } from "@phosphor-icons/react";
import { NO_APP_REASONS, NOT_CONNECTED, OUTCOMES } from "@/lib/crm";
import { CHANNELS, DECISION_MAKER, MOODS, OBJECTIONS, SIGNALS, TIMELINES } from "@/lib/callnotes";
import { fmtLocal, leadWindow, nextDayAt, nextOpen, windowState, zoneLabel, type CallingHours } from "@/lib/callhours";
import { submitKeeping } from "@/lib/form";
import { logOutsideCall } from "./actions";

/** "2026-12-15T11:00" for <input type="datetime-local">, in India time (the reps' clock). */
function istInput(t: number) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(t).replace(" ", "T");
}
const fromIst = (v: string) => (v ? new Date(`${v}:00+05:30`).getTime() : NaN);

interface Lead { id: number; name: string; company: string | null; phone: string | null; country: string | null; timezone: string | null }

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="panel">
      <div className="panel-head"><span className="panel-title">{title}</span>{hint && <Text size="1" color="gray">{hint}</Text>}</div>
      <div className="panel-body"><Flex direction="column" gap="4">{children}</Flex></div>
    </section>
  );
}

export function LogCallForm({ lead, hours }: { lead: Lead; hours: CallingHours }) {
  const [state, action, pending] = useActionState(logOutsideCall.bind(null, lead.id), null);
  const [outcome, setOutcome] = useState("");
  const [callAt, setCallAt] = useState("");
  const [followup, setFollowup] = useState("");
  useEffect(() => { setCallAt(istInput(Date.now())); }, []);
  const notConnected = (NOT_CONNECTED as readonly string[]).includes(outcome);
  const connected = !!outcome && OUTCOMES[outcome]?.connected;
  const win = useMemo(() => leadWindow(lead, hours), [lead, hours]);

  const fuTime = fromIst(followup);
  const fuState = win && Number.isFinite(fuTime) ? windowState(win, fuTime) : null;
  const suggest = () => {
    if (!win) return;
    const t = notConnected ? nextOpen(win, Date.now() + 3 * 3600_000) : nextDayAt(win, Date.now(), 11 * 60);
    setFollowup(istInput(t));
  };

  return (
    <form onSubmit={submitKeeping(action, startTransition)}>
      <Flex direction="column" gap="4">
        <Flex className="panel" align="center" justify="between" gap="3" p="3" pl="4" wrap="wrap">
          <div style={{ minWidth: 0 }}>
            <Text as="div" weight="medium">{lead.name}</Text>
            <Text as="div" size="1" color="gray">{[lead.company, lead.country, lead.phone].filter(Boolean).join(", ")}</Text>
          </div>
          {win && <Text size="1" color="gray" className="tabular" suppressHydrationWarning>Their time now: {fmtLocal(Date.now(), win.tz)} {zoneLabel(win.tz)}</Text>}
        </Flex>

        <Section title="The call">
          <Grid columns={{ initial: "1", sm: "3" }} gap="3">
            <div className="field">
              <label htmlFor="lg-at">When (India time)</label>
              <TextField.Root id="lg-at" name="call_at" type="datetime-local" value={callAt} onChange={(e) => setCallAt(e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="lg-dur">Length (minutes)</label>
              <TextField.Root id="lg-dur" name="duration_min" type="number" min="0" max="600" step="1" inputMode="numeric" />
            </div>
            <div className="field">
              <label htmlFor="lg-reason">Why it wasn&apos;t recorded</label>
              <Select.Root name="no_app_reason">
                <Select.Trigger id="lg-reason" placeholder={notConnected ? "Optional" : "Choose"} />
                <Select.Content>{Object.entries(NO_APP_REASONS).map(([k, v]) => <Select.Item key={k} value={k}>{v}</Select.Item>)}</Select.Content>
              </Select.Root>
            </div>
          </Grid>
          <div className="field">
            <span className="field-label" id="lg-dir">Who called</span>
            <RadioCards.Root name="direction" defaultValue="outgoing" columns={{ initial: "1", sm: "2" }} size="1" aria-labelledby="lg-dir">
              <RadioCards.Item value="outgoing"><Flex gap="2" align="center"><PhoneOutgoing size={16} /> I called them</Flex></RadioCards.Item>
              <RadioCards.Item value="incoming"><Flex gap="2" align="center"><PhoneIncoming size={16} /> They called me</Flex></RadioCards.Item>
            </RadioCards.Root>
          </div>
          <div className="field">
            <span className="field-label" id="lg-ch">How</span>
            <RadioCards.Root name="channel" defaultValue="sim" columns={{ initial: "2", sm: "5" }} size="1" aria-labelledby="lg-ch">
              {Object.entries(CHANNELS).map(([k, v]) => <RadioCards.Item key={k} value={k}>{v}</RadioCards.Item>)}
            </RadioCards.Root>
          </div>
          <div className="field">
            <label htmlFor="lg-outcome">What happened</label>
            <Select.Root name="outcome" value={outcome} onValueChange={setOutcome} required>
              <Select.Trigger id="lg-outcome" placeholder="Choose the outcome" />
              <Select.Content>{Object.entries(OUTCOMES).map(([k, v]) => <Select.Item key={k} value={k}>{v.label}</Select.Item>)}</Select.Content>
            </Select.Root>
          </div>
        </Section>

        {connected && (
          <Section title="The conversation" hint="Vani reads these answers">
            <Grid columns={{ initial: "1", sm: "2" }} gap="3">
              <div className="field"><label htmlFor="lg-who">Who you spoke to</label><TextField.Root id="lg-who" name="spoke_to" placeholder="Name" /></div>
              <div className="field"><label htmlFor="lg-role">Their role</label><TextField.Root id="lg-role" name="role" placeholder="For example, head of admissions" /></div>
            </Grid>
            <div className="field">
              <span className="field-label" id="lg-dm">Do they make the buying decision?</span>
              <RadioCards.Root name="decision_maker" columns="3" size="1" aria-labelledby="lg-dm">
                {Object.entries(DECISION_MAKER).map(([k, v]) => <RadioCards.Item key={k} value={k}>{v}</RadioCards.Item>)}
              </RadioCards.Root>
            </div>
            <div className="field">
              <label htmlFor="lg-summary">Summary</label>
              <TextArea id="lg-summary" name="summary" rows={4} required placeholder="What was discussed, in your own words." />
            </div>
            <div className="field">
              <label htmlFor="lg-need">Their main need or problem</label>
              <TextArea id="lg-need" name="need" rows={2} placeholder="What are they trying to fix or get?" />
            </div>
            <div className="field">
              <span className="field-label" id="lg-obj">Objections they raised</span>
              <CheckboxCards.Root name="objections" columns={{ initial: "1", sm: "2", md: "3" }} size="1" aria-labelledby="lg-obj">
                {Object.entries(OBJECTIONS).map(([k, v]) => <CheckboxCards.Item key={k} value={k}>{v}</CheckboxCards.Item>)}
              </CheckboxCards.Root>
              <TextField.Root name="objection_other" placeholder="Anything else they pushed back on" aria-label="Other objection" />
            </div>
            <div className="field">
              <span className="field-label" id="lg-sig">Buying signals</span>
              <CheckboxCards.Root name="signals" columns={{ initial: "1", sm: "2", md: "3" }} size="1" aria-labelledby="lg-sig">
                {Object.entries(SIGNALS).map(([k, v]) => <CheckboxCards.Item key={k} value={k}>{v}</CheckboxCards.Item>)}
              </CheckboxCards.Root>
              <TextField.Root name="signal_other" placeholder="Any other sign they want to buy" aria-label="Other buying signal" />
            </div>
            <Grid columns={{ initial: "1", sm: "2" }} gap="3">
              <div className="field"><label htmlFor="lg-comp">Other products they mentioned</label><TextField.Root id="lg-comp" name="competitors" /></div>
              <div className="field"><label htmlFor="lg-budget">Budget they mentioned</label><TextField.Root id="lg-budget" name="budget" /></div>
              <div className="field">
                <label htmlFor="lg-tl">When they expect to decide</label>
                <Select.Root name="timeline">
                  <Select.Trigger id="lg-tl" placeholder="Choose" />
                  <Select.Content>{Object.entries(TIMELINES).map(([k, v]) => <Select.Item key={k} value={k}>{v}</Select.Item>)}</Select.Content>
                </Select.Root>
              </div>
              <div className="field">
                <label htmlFor="lg-interest">Your read of their interest</label>
                <Select.Root name="interest">
                  <Select.Trigger id="lg-interest" placeholder="Not sure" />
                  <Select.Content><Select.Item value="hot">Hot</Select.Item><Select.Item value="warm">Warm</Select.Item><Select.Item value="cold">Cold</Select.Item></Select.Content>
                </Select.Root>
              </div>
            </Grid>
            <div className="field">
              <span className="field-label" id="lg-mood">Their mood on the call</span>
              <RadioCards.Root name="mood" columns={{ initial: "2", sm: "4" }} size="1" aria-labelledby="lg-mood">
                {Object.entries(MOODS).map(([k, v]) => <RadioCards.Item key={k} value={k}>{v}</RadioCards.Item>)}
              </RadioCards.Root>
            </div>
          </Section>
        )}

        {outcome && (
          <Section title="What happens next">
            {connected && (
              <Grid columns={{ initial: "1", sm: "2" }} gap="3">
                <div className="field"><label htmlFor="lg-next">Next step</label><TextField.Root id="lg-next" name="next_step" placeholder="For example, send the fee sheet" /></div>
                <div className="field"><label htmlFor="lg-prom">What you promised them</label><TextField.Root id="lg-prom" name="promised" /></div>
              </Grid>
            )}
            <div className="field">
              <label htmlFor="lg-fu">Next follow-up (India time)</label>
              <Flex gap="2" wrap="wrap" align="center">
                <TextField.Root id="lg-fu" name="followup_at" type="datetime-local" value={followup} onChange={(e) => setFollowup(e.target.value)} style={{ minWidth: 220 }} />
                {win && <Button type="button" variant="soft" color="gray" onClick={suggest}>Next slot in their calling hours</Button>}
              </Flex>
              {win && fuState && (
                fuState.open
                  ? <Text size="1" color="gray" className="tabular">{fmtLocal(fuTime, win.tz)} {zoneLabel(win.tz, fuTime)} their time, inside calling hours.</Text>
                  : <Flex gap="1" align="center"><Warning size={14} color="var(--amber-11)" /><Text size="1" color="amber" className="tabular">{fmtLocal(fuTime, win.tz)} their time is outside calling hours. They open {fmtLocal(nextOpen(win, fuTime), win.tz)}.</Text></Flex>
              )}
              {!followup && <Text size="1" color="gray">Leave it empty and DialTap sets one with the follow-up rules, inside the lead&apos;s calling hours.</Text>}
            </div>
            {connected && <Text as="label" size="2"><Flex gap="2" align="center"><Checkbox name="flagged" /> Flag as a real chance</Flex></Text>}
          </Section>
        )}

        {state?.error && <Callout.Root color="red" size="1"><Callout.Icon><WarningCircle /></Callout.Icon><Callout.Text>{state.error}</Callout.Text></Callout.Root>}
        <Flex justify="end" gap="2">
          <Button asChild variant="soft" color="gray"><Link href={`/leads/${lead.id}`}>Cancel</Link></Button>
          <Button type="submit" loading={pending} disabled={!outcome}>Save call</Button>
        </Flex>
      </Flex>
    </form>
  );
}

/** Choose which of your leads the call was with. */
export function LeadPicker({ leads, notYours }: { leads: { id: number; name: string; company: string | null; phone: string | null; country: string | null }[]; notYours: boolean }) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    const digits = t.replace(/\D/g, "");
    return leads.filter((l) => !t || l.name.toLowerCase().includes(t) || (l.company ?? "").toLowerCase().includes(t)
      || (digits.length >= 3 && (l.phone ?? "").replace(/\D/g, "").includes(digits))).slice(0, 50);
  }, [q, leads]);
  return (
    <section className="panel">
      <div className="panel-head"><span className="panel-title">Which lead was it?</span></div>
      <div className="panel-body">
        <Flex direction="column" gap="3">
          {notYours && <Callout.Root color="amber" size="1"><Callout.Icon><WarningCircle /></Callout.Icon><Callout.Text>That lead belongs to another rep. Only the lead&apos;s owner can log calls on it.</Callout.Text></Callout.Root>}
          <TextField.Root placeholder="Search name, company or phone" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search your leads" autoFocus>
            <TextField.Slot><MagnifyingGlass size={16} /></TextField.Slot>
          </TextField.Root>
          {!leads.length ? (
            <Text size="2" color="gray">You have no leads assigned yet.</Text>
          ) : !shown.length ? (
            <Text size="2" color="gray">No lead matches. Ask your admin to add it first.</Text>
          ) : (
            <ul className="pick-list">
              {shown.map((l) => (
                <li key={l.id}>
                  <Link href={`/calls/log?lead=${l.id}`}>
                    <div style={{ minWidth: 0 }}>
                      <Text as="div" size="2" weight="medium" truncate>{l.name}</Text>
                      <Text as="div" size="1" color="gray" truncate>{[l.company, l.country, l.phone].filter(Boolean).join(", ")}</Text>
                    </div>
                    <CaretRight size={16} aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Flex>
      </div>
    </section>
  );
}
