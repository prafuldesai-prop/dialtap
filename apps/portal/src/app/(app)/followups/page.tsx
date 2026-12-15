import Link from "next/link";
import { Badge, Flex, TabNav, Table, Text } from "@radix-ui/themes";
import { CalendarCheck } from "@phosphor-icons/react/dist/ssr";
import { PageHeader } from "@/components/PageHeader";
import { Topbar } from "@/components/Topbar";
import { displayName, requireMe } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { fmtWhen, startOfTodayIso } from "@/lib/format";
import { FollowupActions } from "./FollowupActions";
import { getHours } from "@/lib/hours";
import { fmtLocal, leadWindow, zoneLabel } from "@/lib/callhours";
import { WindowNow } from "@/components/LeadTime";

export const metadata = { title: "Follow-ups" };
const VIEWS = { due: "Due now", upcoming: "Upcoming", done: "Done" } as const;
const SOURCE: Record<string, string> = { rep: "From the call", flag: "Flagged", ai: "Vani", retry: "Auto retry", admin: "Admin" };

export default async function FollowupsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const me = await requireMe();
  const view = ((await searchParams).view ?? "due") as keyof typeof VIEWS;
  const db = await createClient();
  const endToday = new Date(new Date(startOfTodayIso()).getTime() + 86_400_000).toISOString();
  const now = new Date().toISOString();
  let q = db.from("followups").select("id, due_at, note, source, status, reschedules, done_at, lead:leads(id, name, company, phone, country, timezone), rep:profiles(full_name, email)").limit(200);
  if (view === "done") q = q.eq("status", "done").order("done_at", { ascending: false });
  else if (view === "upcoming") q = q.eq("status", "open").gte("due_at", endToday).order("due_at");
  else q = q.eq("status", "open").lt("due_at", endToday).order("due_at");
  const [{ data }, hours] = await Promise.all([q, getHours()]);
  const one = <T,>(x: unknown) => (Array.isArray(x) ? x[0] : x) as T | null;
  const rows = data ?? [];

  return (
    <>
      <Topbar crumb="Follow-ups" />
      <div className="content">
        <PageHeader title="Follow-ups" sub={me.role === "admin" ? "Every rep's follow-ups. Overdue ones are in red." : "Calls you promised to make. Overdue ones are in red."} />
        <TabNav.Root mb="3" aria-label="Follow-up view">
          {Object.entries(VIEWS).map(([k, v]) => (
            <TabNav.Link key={k} asChild active={view === k}><Link href={`/followups?view=${k}`}>{v}</Link></TabNav.Link>
          ))}
        </TabNav.Root>
        <section className="panel">
          {!rows.length ? (
            <div className="empty"><CalendarCheck size={26} /><Text size="2">{view === "due" ? "Nothing due. Good work." : view === "upcoming" ? "No follow-ups planned after today." : "No finished follow-ups yet."}</Text></div>
          ) : (
            <Table.Root size="2">
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeaderCell>When</Table.ColumnHeaderCell>
                  <Table.ColumnHeaderCell>Lead</Table.ColumnHeaderCell>
                  <Table.ColumnHeaderCell>Note</Table.ColumnHeaderCell>
                  {me.role === "admin" && <Table.ColumnHeaderCell>Rep</Table.ColumnHeaderCell>}
                  {view !== "done" && <Table.ColumnHeaderCell width="90px"><span className="sr-only">Actions</span></Table.ColumnHeaderCell>}
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {rows.map((f) => {
                  const lead = one<{ id: number; name: string; company: string | null; phone: string | null; country: string | null; timezone: string | null }>(f.lead);
                  const win = lead ? leadWindow(lead, hours) : null;
                  const at = new Date(view === "done" ? f.done_at : f.due_at).getTime();
                  const rep = one<{ full_name: string; email: string }>(f.rep);
                  const overdue = f.status === "open" && f.due_at < now;
                  return (
                    <Table.Row key={f.id} align="center">
                      <Table.Cell>
                        <Text weight="medium" color={overdue ? "red" : undefined} style={{ whiteSpace: "nowrap" }}>{fmtWhen(view === "done" ? f.done_at : f.due_at)}</Text>
                        {win && view !== "done" && <Text as="div" size="1" color="gray" className="tabular">{fmtLocal(at, win.tz)} {zoneLabel(win.tz, at)} their time</Text>}
                        {f.reschedules > 0 && <Text as="div" size="1" color="gray">moved {f.reschedules}x</Text>}
                      </Table.Cell>
                      <Table.RowHeaderCell>
                        {lead && <Link href={`/leads/${lead.id}`} className="row-link"><Text weight="medium">{lead.name}</Text>{lead.company && <Text as="div" size="1" color="gray">{lead.company}</Text>}</Link>}
                        {lead && view !== "done" && <div style={{ marginTop: 4 }}><WindowNow lead={lead} hours={hours} /></div>}
                      </Table.RowHeaderCell>
                      <Table.Cell>
                        <Flex direction="column" gap="1">
                          {f.note && <Text size="2">{f.note}</Text>}
                          <Badge size="1" variant="soft" color={f.source === "retry" ? "gray" : f.source === "ai" ? "jade" : "blue"} style={{ width: "fit-content" }}>{SOURCE[f.source] ?? f.source}</Badge>
                        </Flex>
                      </Table.Cell>
                      {me.role === "admin" && <Table.Cell>{rep ? displayName(rep) : "-"}</Table.Cell>}
                      {view !== "done" && <Table.Cell><FollowupActions id={f.id} /></Table.Cell>}
                    </Table.Row>
                  );
                })}
              </Table.Body>
            </Table.Root>
          )}
        </section>
      </div>
    </>
  );
}
