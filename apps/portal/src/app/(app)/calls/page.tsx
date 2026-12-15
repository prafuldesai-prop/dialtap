import Link from "next/link";
import { Badge, Button, Flex, Select, Table, Text } from "@radix-ui/themes";
import { NotePencil, PhoneCall } from "@phosphor-icons/react/dist/ssr";
import { PageHeader } from "@/components/PageHeader";
import { Topbar } from "@/components/Topbar";
import { displayName, requireMe } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { fmtWhen, OUTCOME, OUTCOME_COLOR } from "@/lib/format";
import { Person } from "@/components/Person";
import { CallsFilter } from "./CallsFilter";

export const metadata = { title: "Calls" };

export default async function CallsPage({ searchParams }: { searchParams: Promise<{ rep?: string; days?: string }> }) {
  const me = await requireMe();
  const sp = await searchParams;
  const days = [1, 7, 30].includes(Number(sp.days)) ? Number(sp.days) : 7;
  const db = await createClient();
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  let q = db.from("calls").select("id, outcome, connected, interest, summary, mode, duration_s, call_at, lead:leads(id, name, company), rep:profiles(id, full_name, email)")
    .gte("call_at", since).order("call_at", { ascending: false }).limit(300);
  if (me.role === "admin" && sp.rep) q = q.eq("rep_id", sp.rep);
  const [{ data }, reps] = await Promise.all([
    q,
    me.role === "admin" ? db.from("profiles").select("id, full_name, email").eq("role", "rep").order("full_name") : Promise.resolve({ data: [] }),
  ]);
  const rows = data ?? [];
  const one = <T,>(x: unknown) => (Array.isArray(x) ? x[0] : x) as T | null;
  const connected = rows.filter((r) => r.connected).length;

  return (
    <>
      <Topbar crumb={me.role === "admin" ? "Calls" : "My calls"} />
      <div className="content">
        <PageHeader title={me.role === "admin" ? "Calls" : "My calls"} sub={`${rows.length} calls, ${connected} connected, in the last ${days === 1 ? "day" : `${days} days`}.`} actions={<Button asChild variant="soft"><Link href="/calls/log"><NotePencil size={16} /> Log an unrecorded call</Link></Button>} />
        <CallsFilter days={days} rep={sp.rep ?? null} reps={(reps.data ?? []).map((r) => ({ id: r.id, name: displayName(r) }))} />
        <section className="panel">
          {!rows.length ? (
            <div className="empty"><PhoneCall size={26} /><Text size="2">No calls in this period.</Text></div>
          ) : (
            <Table.Root size="2">
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeaderCell>When</Table.ColumnHeaderCell>
                  <Table.ColumnHeaderCell>Lead</Table.ColumnHeaderCell>
                  <Table.ColumnHeaderCell>Outcome</Table.ColumnHeaderCell>
                  {me.role === "admin" && <Table.ColumnHeaderCell>Rep</Table.ColumnHeaderCell>}
                  <Table.ColumnHeaderCell justify="end">Length</Table.ColumnHeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {rows.map((c) => {
                  const lead = one<{ id: number; name: string; company: string | null }>(c.lead);
                  const rep = one<{ full_name: string; email: string }>(c.rep);
                  return (
                    <Table.Row key={c.id}>
                      <Table.Cell><Text style={{ whiteSpace: "nowrap" }}>{fmtWhen(c.call_at)}</Text></Table.Cell>
                      <Table.RowHeaderCell>
                        {lead && <Link href={`/calls/${c.id}`} className="row-link"><Text weight="medium">{lead.name}</Text>{c.summary && <Text as="div" size="1" color="gray" truncate style={{ maxWidth: 420 }}>{c.summary}</Text>}</Link>}
                      </Table.RowHeaderCell>
                      <Table.Cell>
                        <Flex gap="2" align="center">
                          <Badge variant="soft" color={OUTCOME_COLOR[c.outcome] ?? "gray"}>{OUTCOME[c.outcome] ?? c.outcome}</Badge>
                          {c.mode === "manual" && <Badge size="1" variant="outline" color="gray">By hand</Badge>}
                        </Flex>
                      </Table.Cell>
                      {me.role === "admin" && <Table.Cell>{rep ? <Person name={displayName(rep)} /> : "-"}</Table.Cell>}
                      <Table.Cell justify="end" className="tabular">{c.duration_s ? `${Math.round(c.duration_s / 60)} min` : "-"}</Table.Cell>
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
