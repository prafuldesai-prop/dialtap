import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, DataList, Flex, Text } from "@radix-ui/themes";
import { ArrowLeft, Flag, Phone } from "@phosphor-icons/react/dist/ssr";
import { Topbar } from "@/components/Topbar";
import { displayName, requireMe } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { fmtWhen, LEAD_STATUS, OUTCOME } from "@/lib/format";
import { NO_APP_REASONS } from "@/lib/crm";
import { EditLead, FollowupList, LogCall, AddFollowup } from "./LeadClient";

export const metadata = { title: "Lead" };

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireMe();
  const id = Number((await params).id);
  if (!Number.isFinite(id)) notFound();
  const db = await createClient();
  const [{ data: lead }, { data: calls }, { data: followups }, reps, { data: projects }] = await Promise.all([
    db.from("leads").select("*, owner:profiles(id, full_name, email), project:projects(name)").eq("id", id).maybeSingle(),
    db.from("calls").select("id, outcome, connected, interest, summary, next_step, mode, no_app_reason, duration_s, call_at, rep:profiles(full_name, email)").eq("lead_id", id).order("call_at", { ascending: false }).limit(50),
    db.from("followups").select("id, due_at, note, source, status, reschedules").eq("lead_id", id).order("due_at", { ascending: false }).limit(30),
    me.role === "admin" ? db.from("profiles").select("id, full_name, email").eq("active", true).order("full_name") : Promise.resolve({ data: [] }),
    db.from("projects").select("id, name").order("name"),
  ]);
  if (!lead) notFound();
  const one = <T,>(x: T | T[] | null) => (Array.isArray(x) ? x[0] : x) ?? null;
  const owner = one(lead.owner as unknown as { id: string; full_name: string; email: string } | null);
  const status = LEAD_STATUS[lead.status] ?? { label: lead.status, color: "gray" as const };
  const isOwner = owner?.id === me.id;
  const project = one(lead.project as unknown as { name: string } | null);
  const extra = Object.entries((lead.extra as Record<string, string>) ?? {});
  const open = (followups ?? []).filter((f) => f.status === "open");

  return (
    <>
      <Topbar crumb={me.role === "admin" ? "Leads" : "My leads"} />
      <div className="content">
        <Link href="/leads" className="back-link"><ArrowLeft size={14} /> All leads</Link>
        <Flex justify="between" align="start" gap="4" wrap="wrap" mt="2" mb="5">
          <div>
            <Flex align="center" gap="2">
              <h1 className="lead-title">{lead.name}</h1>
              {lead.flagged && <Flag size={18} weight="fill" color="var(--amber-10)" aria-label="Flagged" />}
            </Flex>
            <Flex gap="2" align="center" mt="1" wrap="wrap">
              <Badge color={status.color} variant="soft">{status.label}</Badge>
              {lead.temperature && <Badge color={lead.temperature === "hot" ? "red" : lead.temperature === "warm" ? "amber" : "blue"} variant="soft">{lead.temperature[0].toUpperCase() + lead.temperature.slice(1)}</Badge>}
              <Text size="2" color="gray">{[lead.company, lead.city].filter(Boolean).join(", ")}</Text>
              {project && lead.project_id && <Link href={`/projects/${lead.project_id}`} className="head-link">{project.name}</Link>}
            </Flex>
          </div>
          {lead.phone && (
            <a className="phone-chip tabular" href={`tel:${lead.phone.replace(/[^\d+]/g, "")}`}><Phone size={16} weight="fill" /> {lead.phone}</a>
          )}
        </Flex>

        <div className="grid-2">
          <div style={{ display: "grid", gap: 20, alignContent: "start" }}>
            {isOwner && <LogCall leadId={id} />}
            <section className="panel">
              <div className="panel-head"><Text weight="medium">Calls</Text><Text size="1" color="gray" className="tabular">{calls?.length ?? 0}</Text></div>
              {!calls?.length ? (
                <div className="empty"><Text size="2">No calls yet.{isOwner ? " Calls taken in the DialTap desktop app appear here with their transcript." : ""}</Text></div>
              ) : (
                <ol className="timeline">
                  {calls.map((c) => {
                    const rep = one(c.rep as unknown as { full_name: string; email: string } | null);
                    return (
                      <li key={c.id}>
                        <Link href={`/calls/${c.id}`} className="row-link">
                        <Flex justify="between" gap="3" wrap="wrap">
                          <Flex gap="2" align="center">
                            <Text size="2" weight="medium">{OUTCOME[c.outcome] ?? c.outcome}</Text>
                            {c.interest && <Badge size="1" variant="soft" color={c.interest === "hot" ? "red" : c.interest === "warm" ? "amber" : "blue"}>{c.interest}</Badge>}
                            {c.mode === "manual" && <Badge size="1" variant="outline" color="gray">Logged by hand</Badge>}
                          </Flex>
                          <Text size="1" color="gray">{fmtWhen(c.call_at)}{rep ? `, ${displayName(rep)}` : ""}{c.duration_s ? `, ${Math.round(c.duration_s / 60)} min` : ""}</Text>
                        </Flex>
                        {c.summary && <Text as="p" size="2" mt="1">{c.summary}</Text>}
                        {c.next_step && <Text as="p" size="1" color="gray" mt="1">Next: {c.next_step}</Text>}
                        {c.no_app_reason && <Text as="p" size="1" color="gray" mt="1">Not in DialTap: {NO_APP_REASONS[c.no_app_reason] ?? c.no_app_reason}</Text>}
                        </Link>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          </div>

          <div style={{ display: "grid", gap: 20, alignContent: "start" }}>
            <section className="panel">
              <div className="panel-head"><Text weight="medium">Follow-ups</Text>{open.length > 0 && <Badge variant="soft">{open.length} open</Badge>}</div>
              <FollowupList items={followups ?? []} />
              <div style={{ padding: "0 18px 16px" }}><AddFollowup leadId={id} /></div>
            </section>
            <section className="panel">
              <div className="panel-head"><Text weight="medium">Details</Text></div>
              <div className="panel-body">
                <EditLead lead={lead} isAdmin={me.role === "admin"} ownerId={owner?.id ?? null}
                  reps={(reps.data ?? []).map((r) => ({ id: r.id, name: displayName(r) }))}
                  projectId={lead.project_id ?? null} projects={projects ?? []} />
              </div>
            </section>
            {(extra.length > 0 || lead.source) && (
              <section className="panel">
                <div className="panel-head"><Text weight="medium">From the import</Text></div>
                <div className="panel-body">
                  <DataList.Root size="2">
                    {lead.source && <DataList.Item><DataList.Label>Source</DataList.Label><DataList.Value>{lead.source}</DataList.Value></DataList.Item>}
                    {extra.map(([k, v]) => <DataList.Item key={k}><DataList.Label>{k}</DataList.Label><DataList.Value>{String(v)}</DataList.Value></DataList.Item>)}
                  </DataList.Root>
                </div>
              </section>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
