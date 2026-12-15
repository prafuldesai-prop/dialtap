"use client";
import { useMemo, useState } from "react";
import { Select, Text, TextField } from "@radix-ui/themes";
import { COUNTRY_TZ, normCountry } from "@/lib/callhours";

const COUNTRIES = Object.keys(COUNTRY_TZ).sort();

/** Country (with suggestions) and, optionally, the lead's own time zone when it differs from the country's main one. */
export function PlaceFields({ idPrefix, country, timezone, withZone = true }: { idPrefix: string; country?: string | null; timezone?: string | null; withZone?: boolean }) {
  const [c, setC] = useState(country ?? "");
  const [tz, setTz] = useState(timezone ?? "main");
  const zones = useMemo(() => Intl.supportedValuesOf("timeZone"), []);
  const main = COUNTRY_TZ[normCountry(c) ?? ""];
  return (
    <>
      <div className="field">
        <label htmlFor={`${idPrefix}-country`}>Country</label>
        <TextField.Root id={`${idPrefix}-country`} name="country" value={c} onChange={(e) => setC(e.target.value)} list={`${idPrefix}-countries`} autoComplete="off" />
        <datalist id={`${idPrefix}-countries`}>{COUNTRIES.map((x) => <option key={x} value={x} />)}</datalist>
      </div>
      {withZone && (
        <div className="field">
          <label htmlFor={`${idPrefix}-tz`}>Time zone</label>
          <input type="hidden" name="timezone" value={tz === "main" ? "" : tz} />
          <Select.Root value={tz} onValueChange={setTz}>
            <Select.Trigger id={`${idPrefix}-tz`} />
            <Select.Content position="popper" style={{ maxHeight: 320 }}>
              <Select.Item value="main">{main ? `Country's main zone (${main.replace(/_/g, " ")})` : "Country's main zone"}</Select.Item>
              <Select.Separator />
              {zones.map((z) => <Select.Item key={z} value={z}>{z.replace(/_/g, " ")}</Select.Item>)}
            </Select.Content>
          </Select.Root>
          <Text size="1" color="gray">Change it only when this lead is in another part of the country.</Text>
        </div>
      )}
    </>
  );
}
