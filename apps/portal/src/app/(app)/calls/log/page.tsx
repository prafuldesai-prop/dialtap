import Link from "next/link";
import { ArrowLeft } from "@phosphor-icons/react/dist/ssr";
import { PageHeader } from "@/components/PageHeader";
import { Topbar } from "@/components/Topbar";
import { requireMe } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { getHours } from "@/lib/hours";
import { LeadPicker, LogCallForm } from "./LogCallForm";

export const metadata = { title: "Log an unrecorded call" };

export default async function LogCallPage({ searchParams }: { searchParams: Promise<{ lead?: string }> }) {
  const me = await requireMe();
  const leadId = Number((await searchParams).lead);
  const db = await createClient();
  const hours = await getHours();
  const { data: lead } = Number.isFinite(leadId) && leadId > 0
    ? await db.from("leads").select("id, name, company, phone, country, timezone, owner_id").eq("id", leadId).maybeSingle()
    : { data: null };
  const mine = lead && lead.owner_id === me.id;
  const { data: leads } = mine ? { data: [] } : await db.from("leads").select("id, name, company, phone, country")
    .eq("owner_id", me.id).order("last_contact_at", { ascending: false, nullsFirst: false }).limit(1000);

  return (
    <>
      <Topbar crumb={`${me.role === "admin" ? "Calls" : "My calls"} / Log an unrecorded call`} />
      <div className="content" style={{ maxWidth: 920 }}>
        <Link href={mine ? `/leads/${lead.id}` : "/calls"} className="back-link"><ArrowLeft size={14} /> {mine ? lead.name : "All calls"}</Link>
        <PageHeader title="Log an unrecorded call" sub="For calls taken outside DialTap. Your answers keep the lead's history complete, and Vani reads them like a recorded call." />
        {mine ? (
          <LogCallForm lead={lead} hours={hours} />
        ) : (
          <LeadPicker leads={leads ?? []} notYours={!!lead} />
        )}
      </div>
    </>
  );
}
