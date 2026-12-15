import Link from "next/link";
import { Flex, Text } from "@radix-ui/themes";
import { PageHeader } from "@/components/PageHeader";
import { Topbar } from "@/components/Topbar";
import { displayName, requireMe } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { LeadsFilters, LeadsTable, type LeadRow, type ProjectOpt, type Rep } from "./LeadsClient";
import { ImportLeads } from "./ImportLeads";
import { AddLead } from "./AddLead";
import { getHours } from "@/lib/hours";
import { leadWindow, windowState } from "@/lib/callhours";

export const metadata = { title: "Leads" };
const PAGE = 50;

export default async function LeadsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const me = await requireMe();
  const sp = await searchParams;
  const isAdmin = me.role === "admin";
  const db = await createClient();
  // Calling hours: which (country, own zone) pairs are inside their window right now.
  const [hours, { data: pairs }] = await Promise.all([getHours(), db.from("leads").select("country, timezone").limit(20000)]);
  const now = Date.now();
  const seen = new Set<string>(), countries = new Set<string>(), openCountries: string[] = [], openZones: string[] = [];
  for (const p of pairs ?? []) {
    const key = `${p.country ?? ""}|${p.timezone ?? ""}`;
    if (p.country) countries.add(p.country);
    if (seen.has(key)) continue;
    seen.add(key);
    const w = leadWindow(p, hours);
    if (!w || !windowState(w, now).open) continue;
    if (p.timezone) openZones.push(p.timezone); else if (p.country) openCountries.push(p.country);
  }
  const page = Math.max(1, Number(sp.page) || 1);
  const q = (sp.q ?? "").replace(/[,()%*\\]/g, " ").trim();

  let query = db
    .from("leads")
    .select("id, name, company, phone, city, country, timezone, status, temperature, flagged, last_contact_at, owner_id", { count: "exact" })
    .order("updated_at", { ascending: false })
    .range((page - 1) * PAGE, page * PAGE - 1);
  if (q) query = query.or(`name.ilike.%${q}%,company.ilike.%${q}%,phone.ilike.%${q}%,city.ilike.%${q}%,country.ilike.%${q}%`);
  const inList = (xs: string[]) => `(${xs.map((x) => `"${x.replace(/"/g, "")}"`).join(",")})`;
  if (sp.when === "open") {
    const parts = [
      openCountries.length ? `and(timezone.is.null,country.in.${inList(openCountries)})` : null,
      openZones.length ? `timezone.in.${inList(openZones)}` : null,
    ].filter(Boolean);
    query = parts.length ? query.or(parts.join(",")) : query.eq("id", -1);
  }
  if (sp.country === "none") query = query.is("country", null);
  else if (sp.country) query = query.eq("country", sp.country);
  if (sp.status) query = query.eq("status", sp.status);
  if (sp.project === "none") query = query.is("project_id", null);
  else if (sp.project && /^[0-9a-f-]{36}$/i.test(sp.project)) query = query.eq("project_id", sp.project);
  if (isAdmin && sp.owner === "none") query = query.is("owner_id", null);
  else if (isAdmin && sp.owner) query = query.eq("owner_id", sp.owner);
  const [{ data: leads, count }, { data: reps }, { data: projects }] = await Promise.all([
    query,
    isAdmin ? db.from("profiles").select("id, full_name, email").eq("active", true).order("full_name") : Promise.resolve({ data: [] }),
    db.from("projects").select("id, name").order("name"),
  ]);
  const projectList: ProjectOpt[] = projects ?? [];
  const repList: Rep[] = (reps ?? []).map((r) => ({ id: r.id, name: displayName(r) }));
  const total = count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const link = (p: number) => {
    const u = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]);
    u.set("page", String(p));
    return `/leads?${u}`;
  };

  return (
    <>
      <Topbar crumb={isAdmin ? "Leads" : "My leads"} />
      <div className="content">
        <PageHeader
          title={isAdmin ? "Leads" : "My leads"}
          sub={isAdmin ? "Import, assign and track every lead." : "Leads assigned to you. Open one to log a call or set a follow-up."}
          actions={isAdmin ? <><ImportLeads reps={repList} projects={projectList} /><AddLead reps={repList} /></> : undefined}
        />
        <LeadsFilters isAdmin={isAdmin} reps={repList} projects={projectList} countries={[...countries].sort()} />
        <LeadsTable hours={hours} leads={(leads ?? []) as LeadRow[]} reps={repList} projects={projectList} isAdmin={isAdmin} filtered={!!(q || sp.status || sp.owner || sp.project || sp.when || sp.country)} />
        {total > PAGE && (
          <Flex justify="between" align="center" mt="3">
            <Text size="2" color="gray" className="tabular">{(page - 1) * PAGE + 1}-{Math.min(page * PAGE, total)} of {total}</Text>
            <Flex gap="3">
              {page > 1 && <Link href={link(page - 1)}>Previous</Link>}
              {page < pages && <Link href={link(page + 1)}>Next</Link>}
            </Flex>
          </Flex>
        )}
      </div>
    </>
  );
}
