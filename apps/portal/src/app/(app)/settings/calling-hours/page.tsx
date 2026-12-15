import { PageHeader } from "@/components/PageHeader";
import { Topbar } from "@/components/Topbar";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { getHours } from "@/lib/hours";
import { COUNTRY_TZ, normCountry } from "@/lib/callhours";
import { HoursForm } from "./HoursForm";

export const metadata = { title: "Calling hours" };

export default async function CallingHoursPage() {
  await requireAdmin();
  const db = await createClient();
  const [hours, { data: rows }] = await Promise.all([getHours(), db.from("leads").select("country, timezone").limit(20000)]);
  const counts = new Map<string, { leads: number; ownZone: number }>();
  let none = 0;
  for (const r of rows ?? []) {
    const c = normCountry(r.country);
    if (!c) { if (!r.timezone) none++; continue; }
    const e = counts.get(c) ?? { leads: 0, ownZone: 0 };
    e.leads++; if (r.timezone) e.ownZone++;
    counts.set(c, e);
  }
  for (const c of Object.keys(hours.countries)) if (!counts.has(c)) counts.set(c, { leads: 0, ownZone: 0 });
  const countries = [...counts.entries()].sort((a, b) => b[1].leads - a[1].leads || a[0].localeCompare(b[0]))
    .map(([name, n]) => ({ name, ...n, defaultTz: COUNTRY_TZ[name] ?? null }));
  const zones = Intl.supportedValuesOf("timeZone");
  return (
    <>
      <Topbar crumb="Administration / Calling hours" />
      <div className="content" style={{ maxWidth: 980 }}>
        <PageHeader title="Calling hours" sub="Leads are called only during these hours in their own country. Lead lists show who can be called now, and follow-ups land inside the window." />
        <HoursForm hours={hours} countries={countries} zones={zones} noCountry={none} />
      </div>
    </>
  );
}
