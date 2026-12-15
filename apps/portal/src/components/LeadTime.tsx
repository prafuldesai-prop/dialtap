"use client";
import { useEffect, useState } from "react";
import { AlertDialog, Badge, Button, Flex, Text } from "@radix-ui/themes";
import { Phone, Warning } from "@phosphor-icons/react";
import { fmtLocal, leadWindow, windowState, zoneLabel, type CallingHours } from "@/lib/callhours";

type Place = { country: string | null; timezone: string | null };

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  return now;
}

/** "14:05 EST, open until 18:00" for the lead page's facts strip. */
export function TheirTime({ lead, hours }: { lead: Place; hours: CallingHours }) {
  const now = useNow();
  const w = leadWindow(lead, hours);
  if (!w) return <div className="fact-value muted">Add a country</div>;
  const s = windowState(w, now);
  return (
    <div className="fact-value" style={{ flexDirection: "column", alignItems: "flex-start", gap: 2 }} suppressHydrationWarning>
      <span className="tabular" suppressHydrationWarning>{s.localTime} {zoneLabel(w.tz, now)}</span>
      <Text size="1" weight="regular" color={s.open ? "jade" : "gray"} suppressHydrationWarning>
        {s.open ? `Calling hours, until ${fmtLocal(s.until, w.tz).slice(-5)}` : `Outside calling hours, opens ${fmtLocal(s.until, w.tz)}`}
      </Text>
    </div>
  );
}

/** The phone button. Outside the lead's calling hours it asks first, then still lets the rep call. */
export function CallButton({ phone, lead, hours }: { phone: string; lead: Place; hours: CallingHours }) {
  const now = useNow();
  const tel = `tel:${phone.replace(/[^\d+]/g, "")}`;
  const w = leadWindow(lead, hours);
  const s = w ? windowState(w, now) : null;
  if (!w || !s || s.open) return <a className="phone-chip tabular" href={tel}><Phone size={16} weight="fill" /> {phone}</a>;
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger>
        <button type="button" className="phone-chip tabular closed" suppressHydrationWarning><Phone size={16} weight="fill" /> {phone}</button>
      </AlertDialog.Trigger>
      <AlertDialog.Content maxWidth="420px">
        <AlertDialog.Title><Flex align="center" gap="2"><Warning size={20} color="var(--amber-10)" /> Outside their calling hours</Flex></AlertDialog.Title>
        <AlertDialog.Description size="2">
          It is {s.localTime} {zoneLabel(w.tz, now)} for this lead{w.country ? ` (${w.country})` : ""}. Calling hours open {fmtLocal(s.until, w.tz)} their time, {s.label.toLowerCase().replace("opens ", "")} from now.
        </AlertDialog.Description>
        <Flex gap="2" mt="4" justify="end">
          <AlertDialog.Cancel><Button variant="soft" color="gray">Not now</Button></AlertDialog.Cancel>
          <AlertDialog.Action><Button asChild color="amber"><a href={tel}>Call anyway</a></Button></AlertDialog.Action>
        </Flex>
      </AlertDialog.Content>
    </AlertDialog.Root>
  );
}

/** Compact "open / opens in" badge with a live clock, for tables rendered on the server. */
export function WindowNow({ lead, hours }: { lead: Place; hours: CallingHours }) {
  const now = useNow();
  const w = leadWindow(lead, hours);
  if (!w) return null;
  const s = windowState(w, now);
  return <Badge size="1" variant="soft" color={s.open ? "jade" : "gray"} style={{ width: "fit-content" }} suppressHydrationWarning>{s.open ? "Callable now" : s.label}</Badge>;
}
