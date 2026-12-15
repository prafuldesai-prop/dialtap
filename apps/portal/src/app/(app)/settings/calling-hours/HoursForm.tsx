"use client";
import { useEffect, useState, useTransition } from "react";
import { Badge, Button, Callout, CheckboxCards, Flex, Select, Table, Text, TextField } from "@radix-ui/themes";
import { CheckCircle, GlobeHemisphereWest, WarningCircle } from "@phosphor-icons/react";
import { leadWindow, windowState, zoneLabel, type CallingHours, type CountryRule } from "@/lib/callhours";
import { saveHours } from "./actions";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const PRESETS: Record<string, { label: string; days: number[] | undefined }> = {
  default: { label: "Same as default", days: undefined },
  monfri: { label: "Mon to Fri", days: [1, 2, 3, 4, 5] },
  sunthu: { label: "Sun to Thu", days: [7, 1, 2, 3, 4] },
  monsat: { label: "Mon to Sat", days: [1, 2, 3, 4, 5, 6] },
  all: { label: "Every day", days: [1, 2, 3, 4, 5, 6, 7] },
};
const presetOf = (d?: number[]) => {
  if (!d) return "default";
  const k = [...d].sort().join();
  return Object.entries(PRESETS).find(([, p]) => p.days && [...p.days].sort().join() === k)?.[0] ?? "monfri";
};

interface CountryRow { name: string; leads: number; ownZone: number; defaultTz: string | null }

export function HoursForm({ hours, countries, zones, noCountry }: { hours: CallingHours; countries: CountryRow[]; zones: string[]; noCountry: number }) {
  const [start, setStart] = useState(hours.start);
  const [end, setEnd] = useState(hours.end);
  const [days, setDays] = useState(hours.days.map(String));
  const [rules, setRules] = useState<Record<string, CountryRule>>(hours.countries);
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  const [pending, start_] = useTransition();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);

  const set = (c: string, patch: Partial<CountryRule>) => setRules((r) => {
    const next = { ...(r[c] ?? {}), ...patch };
    for (const k of Object.keys(next) as (keyof CountryRule)[]) if (next[k] === undefined || next[k] === "") delete next[k];
    return { ...r, [c]: next };
  });
  const current: CallingHours = { start, end, days: days.map(Number), countries: rules };

  return (
    <Flex direction="column" gap="4">
      {msg?.error && <Callout.Root color="red" size="1"><Callout.Icon><WarningCircle /></Callout.Icon><Callout.Text>{msg.error}</Callout.Text></Callout.Root>}
      {msg?.ok && <Callout.Root color="jade" size="1"><Callout.Icon><CheckCircle /></Callout.Icon><Callout.Text>{msg.ok}</Callout.Text></Callout.Root>}

      <section className="panel">
        <div className="panel-head"><span className="panel-title">Default window</span><Text size="1" color="gray">In each lead&apos;s own local time</Text></div>
        <div className="panel-body">
          <Flex gap="4" wrap="wrap" align="end" mb="4">
            <div className="field"><label htmlFor="h-start">From</label><TextField.Root id="h-start" type="time" value={start} onChange={(e) => setStart(e.target.value)} style={{ width: 130 }} /></div>
            <div className="field"><label htmlFor="h-end">To</label><TextField.Root id="h-end" type="time" value={end} onChange={(e) => setEnd(e.target.value)} style={{ width: 130 }} /></div>
          </Flex>
          <CheckboxCards.Root value={days} onValueChange={setDays} columns={{ initial: "4", sm: "7" }} size="1" aria-label="Calling days">
            {DAYS.map((d, i) => <CheckboxCards.Item key={d} value={String(i + 1)}>{d}</CheckboxCards.Item>)}
          </CheckboxCards.Root>
        </div>
      </section>

      <section className="panel">
        <div className="panel-head"><span className="panel-title">By country</span><Text size="1" color="gray">Change a country only where it differs from the default</Text></div>
        {!countries.length ? (
          <div className="empty"><GlobeHemisphereWest size={26} /><Text size="2">No lead has a country yet. Import a lead list with a Country column.</Text></div>
        ) : (
          <div>
            <Table.Root size="2" className="hours-table">
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeaderCell>Country</Table.ColumnHeaderCell>
                  <Table.ColumnHeaderCell>Time zone</Table.ColumnHeaderCell>
                  <Table.ColumnHeaderCell>Hours</Table.ColumnHeaderCell>
                  <Table.ColumnHeaderCell>Days</Table.ColumnHeaderCell>
                  <Table.ColumnHeaderCell>Their time now</Table.ColumnHeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {countries.map((c) => {
                  const r = rules[c.name] ?? {};
                  const w = leadWindow({ country: c.name }, current);
                  const s = w ? windowState(w, now) : null;
                  return (
                    <Table.Row key={c.name} align="center">
                      <Table.RowHeaderCell>
                        <Text weight="medium">{c.name}</Text>
                        <Text as="div" size="1" color="gray" className="tabular">{c.leads} {c.leads === 1 ? "lead" : "leads"}{c.ownZone ? `, ${c.ownZone} with their own zone` : ""}</Text>
                      </Table.RowHeaderCell>
                      <Table.Cell>
                        <Select.Root value={r.tz ?? "default"} onValueChange={(v) => set(c.name, { tz: v === "default" ? undefined : v })}>
                          <Select.Trigger aria-label={`${c.name} time zone`} style={{ minWidth: 210, maxWidth: 240 }} placeholder="Choose a zone" />
                          <Select.Content position="popper" style={{ maxHeight: 320 }}>
                            <Select.Item value="default">{c.defaultTz ? `${c.defaultTz.replace(/_/g, " ")} (main)` : "Not set"}</Select.Item>
                            <Select.Separator />
                            {zones.map((z) => <Select.Item key={z} value={z}>{z.replace(/_/g, " ")}</Select.Item>)}
                          </Select.Content>
                        </Select.Root>
                        {!c.defaultTz && !r.tz && <Text as="div" size="1" color="red" mt="1">Pick a zone, or these leads have no window.</Text>}
                      </Table.Cell>
                      <Table.Cell>
                        <Flex gap="1" align="center">
                          <TextField.Root type="time" size="1" value={r.start ?? start} onChange={(e) => set(c.name, { start: e.target.value && e.target.value !== start ? e.target.value : undefined })} aria-label={`${c.name} from`} style={{ width: 104 }} />
                          <Text size="1" color="gray">to</Text>
                          <TextField.Root type="time" size="1" value={r.end ?? end} onChange={(e) => set(c.name, { end: e.target.value && e.target.value !== end ? e.target.value : undefined })} aria-label={`${c.name} to`} style={{ width: 104 }} />
                        </Flex>
                      </Table.Cell>
                      <Table.Cell>
                        <Select.Root size="1" value={presetOf(r.days)} onValueChange={(v) => set(c.name, { days: PRESETS[v].days })}>
                          <Select.Trigger aria-label={`${c.name} days`} style={{ minWidth: 140 }} />
                          <Select.Content>{Object.entries(PRESETS).map(([k, p]) => <Select.Item key={k} value={k}>{p.label}</Select.Item>)}</Select.Content>
                        </Select.Root>
                      </Table.Cell>
                      <Table.Cell>
                        {w && s ? (
                          <Flex direction="column" gap="1" align="start">
                            <Text className="tabular" size="2">{s.localTime} <Text color="gray" size="1">{zoneLabel(w.tz, now)}</Text></Text>
                            <Badge size="1" variant="soft" color={s.open ? "jade" : "gray"}>{s.label}</Badge>
                          </Flex>
                        ) : <Text size="1" color="gray">No window</Text>}
                      </Table.Cell>
                    </Table.Row>
                  );
                })}
              </Table.Body>
            </Table.Root>
          </div>
        )}
      </section>
      {noCountry > 0 && <Text size="2" color="gray">{noCountry} {noCountry === 1 ? "lead has" : "leads have"} no country, so {noCountry === 1 ? "it shows" : "they show"} no calling window. Add the country on the lead, or include a Country column when importing.</Text>}
      <Flex><Button loading={pending} onClick={() => start_(async () => setMsg(await saveHours(current)))}>Save calling hours</Button></Flex>
    </Flex>
  );
}
