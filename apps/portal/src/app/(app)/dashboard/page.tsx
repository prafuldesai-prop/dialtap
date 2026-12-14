import Link from "next/link";
import { Badge, Button, Flex, Table, Text } from "@radix-ui/themes";
import { CheckCircle, Circle, PhoneCall, CalendarCheck, ArrowRight } from "@phosphor-icons/react/dist/ssr";
import { PageHeader } from "@/components/PageHeader";
import { Topbar } from "@/components/Topbar";
import { Stat } from "@/components/Stat";
import { displayName, requireMe, type Me } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { fmtWhen, OUTCOME, startOfTodayIso } from "@/lib/format";

export const metadata = { title: "Dashboard" };

export default async function Dashboard() {
  const me = await requireMe();
  return me.role === "admin" ? <AdminDashboard me={me} /> : <RepDashboard me={me} />;
}

function greeting() {
  const h = Number(new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", hourCycle: "h23" }).format(new Date()));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

async function AdminDashboard({ me }: { me: Me }) {
  const db = await createClient();
  const today = startOfTodayIso();
  const now = new Date().toISOString();
  const [reps, callsToday, overdue, leads, keys, projects] = await Promise.all([
    db.from("profiles").select("id, full_name, email, active").eq("role", "rep").order("full_name"),
    db.from("calls").select("rep_id, connected, call_at").gte("call_at", today),
    db.from("followups").select("id", { count: "exact", head: true }).eq("status", "open").lt("due_at", now),
    db.from("leads").select("id", { count: "exact", head: true }),
    db.from("api_keys").select("provider"),
    db.from("projects").select("id", { count: "exact", head: true }),
  ]);
  const calls = callsToday.data ?? [];
  const activeReps = (reps.data ?? []).filter((r) => r.active);
  const byRep = new Map<string, { calls: number; connected: number; last: string | null }>();
  for (const c of calls) {
    const r = byRep.get(c.rep_id) ?? { calls: 0, connected: 0, last: null };
    r.calls += 1; if (c.connected) r.connected += 1;
    if (!r.last || c.call_at > r.last) r.last = c.call_at;
    byRep.set(c.rep_id, r);
  }
  const keySet = new Set((keys.data ?? []).map((k) => k.provider));
  const setup = [
    { done: keySet.has("deepgram") && keySet.has("anthropic"), label: "Add the Deepgram and Anthropic API keys", href: "/settings/api-keys" },
    { done: activeReps.length > 0, label: "Create accounts for your sales reps", href: "/team" },
    { done: (leads.count ?? 0) > 0, label: "Import leads and assign them to reps", href: "/leads" },
    { done: false, label: "Check the follow-up rules suit your team", href: "/settings/followup-rules" },
    { done: (projects.count ?? 0) > 0, label: "Create a project pool and upload its documents", href: null },
  ];
  const setupLeft = setup.filter((s) => !s.done).length;

  return (
    <>
      <Topbar crumb="Dashboard" />
      <div className="content">
        <PageHeader title={`${greeting()}, ${displayName(me).split(" ")[0]}`} sub="How the team is doing today." />
        <div className="panel stats" style={{ marginBottom: 20 }}>
          <Stat label="Calls today" value={calls.length} />
          <Stat label="Connected" value={calls.filter((c) => c.connected).length} note={calls.length ? `${Math.round((calls.filter((c) => c.connected).length / calls.length) * 100)}% of calls` : undefined} />
          <Stat label="Overdue follow-ups" value={overdue.count ?? 0} tone={(overdue.count ?? 0) > 0 ? "red" : undefined} />
          <Stat label="Active reps" value={activeReps.length} />
        </div>
        <div className="grid-2">
          <section className="panel">
            <div className="panel-head"><Text weight="medium">Team today</Text></div>
            {activeReps.length === 0 ? (
              <div className="empty">
                <PhoneCall size={26} />
                <Text size="2">No sales reps yet. Create their accounts to see their calls here.</Text>
                <Button asChild size="2" variant="soft"><Link href="/team">Add reps</Link></Button>
              </div>
            ) : (
              <Table.Root size="2">
                <Table.Header>
                  <Table.Row>
                    <Table.ColumnHeaderCell>Rep</Table.ColumnHeaderCell>
                    <Table.ColumnHeaderCell justify="end">Calls</Table.ColumnHeaderCell>
                    <Table.ColumnHeaderCell justify="end">Connected</Table.ColumnHeaderCell>
                    <Table.ColumnHeaderCell>Last call</Table.ColumnHeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {activeReps.map((r) => {
                    const s = byRep.get(r.id);
                    return (
                      <Table.Row key={r.id}>
                        <Table.RowHeaderCell>{displayName(r)}</Table.RowHeaderCell>
                        <Table.Cell justify="end" className="tabular">{s?.calls ?? 0}</Table.Cell>
                        <Table.Cell justify="end" className="tabular">{s?.connected ?? 0}</Table.Cell>
                        <Table.Cell><Text color="gray">{s?.last ? fmtWhen(s.last) : "No calls yet"}</Text></Table.Cell>
                      </Table.Row>
                    );
                  })}
                </Table.Body>
              </Table.Root>
            )}
          </section>
          <section className="panel">
            <div className="panel-head">
              <Text weight="medium">Setup</Text>
              <Badge color={setupLeft ? "amber" : "jade"} variant="soft">{setupLeft ? `${setupLeft} to do` : "Complete"}</Badge>
            </div>
            <Flex direction="column" gap="1" p="2">
              {setup.map((s) => (
                <Flex key={s.label} align="center" gap="3" p="2">
                  {s.done ? <CheckCircle size={20} weight="fill" color="var(--jade-10)" /> : <Circle size={20} color="var(--gray-8)" />}
                  <Text size="2" color={s.done ? "gray" : undefined} style={{ flex: 1, textDecoration: s.done ? "line-through" : undefined }}>{s.label}</Text>
                  {!s.done && s.href && <Link href={s.href} aria-label={s.label}><ArrowRight size={16} color="var(--jade-11)" /></Link>}
                  {!s.done && !s.href && <Text size="1" color="gray">Coming next</Text>}
                </Flex>
              ))}
            </Flex>
          </section>
        </div>
      </div>
    </>
  );
}

async function RepDashboard({ me }: { me: Me }) {
  const db = await createClient();
  const today = startOfTodayIso();
  const now = new Date().toISOString();
  const endOfToday = new Date(new Date(today).getTime() + 86_400_000).toISOString();
  const [calls, due, myLeads, recent] = await Promise.all([
    db.from("calls").select("connected").eq("rep_id", me.id).gte("call_at", today),
    db.from("followups").select("id, due_at, note, leads(name, company)").eq("rep_id", me.id).eq("status", "open").lt("due_at", endOfToday).order("due_at").limit(8),
    db.from("leads").select("id", { count: "exact", head: true }).eq("owner_id", me.id).not("status", "in", "(won,lost,invalid,dnc)"),
    db.from("calls").select("id, outcome, call_at, leads(name)").eq("rep_id", me.id).order("call_at", { ascending: false }).limit(6),
  ]);
  const c = calls.data ?? [];
  const dueRows = due.data ?? [];
  const overdue = dueRows.filter((f) => f.due_at < now).length;
  type LeadRef = { name: string; company?: string | null } | null;
  const lead = (l: unknown) => (Array.isArray(l) ? l[0] : l) as LeadRef;

  return (
    <>
      <Topbar crumb="Dashboard" />
      <div className="content">
        <PageHeader title={`${greeting()}, ${displayName(me).split(" ")[0]}`} sub="Your calls and follow-ups for today." />
        <div className="panel stats" style={{ marginBottom: 20 }}>
          <Stat label="My calls today" value={c.length} />
          <Stat label="Connected" value={c.filter((x) => x.connected).length} />
          <Stat label="Follow-ups due today" value={dueRows.length} />
          <Stat label="Overdue" value={overdue} tone={overdue ? "red" : undefined} />
        </div>
        <div className="grid-2">
          <section className="panel">
            <div className="panel-head"><Text weight="medium">Follow-ups due</Text><Text size="1" color="gray">{myLeads.count ?? 0} open leads</Text></div>
            {dueRows.length === 0 ? (
              <div className="empty"><CalendarCheck size={26} /><Text size="2">Nothing due today. New leads are in My leads.</Text></div>
            ) : (
              <Table.Root size="2">
                <Table.Body>
                  {dueRows.map((f) => (
                    <Table.Row key={f.id}>
                      <Table.RowHeaderCell>
                        <Text weight="medium">{lead(f.leads)?.name}</Text>
                        {lead(f.leads)?.company && <Text color="gray"> {lead(f.leads)?.company}</Text>}
                        {f.note && <Text as="div" size="1" color="gray">{f.note}</Text>}
                      </Table.RowHeaderCell>
                      <Table.Cell justify="end">
                        <Badge color={f.due_at < now ? "red" : "gray"} variant="soft">{fmtWhen(f.due_at)}</Badge>
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Root>
            )}
          </section>
          <section className="panel">
            <div className="panel-head"><Text weight="medium">Recent calls</Text></div>
            {(recent.data ?? []).length === 0 ? (
              <div className="empty"><PhoneCall size={26} /><Text size="2">Calls you take in the DialTap desktop app show up here.</Text></div>
            ) : (
              <Flex direction="column" p="2">
                {(recent.data ?? []).map((r) => (
                  <Flex key={r.id} justify="between" align="center" p="2" gap="3">
                    <Text size="2" truncate>{lead(r.leads)?.name}</Text>
                    <Text size="1" color="gray" style={{ whiteSpace: "nowrap" }}>{OUTCOME[r.outcome] ?? r.outcome}, {fmtWhen(r.call_at)}</Text>
                  </Flex>
                ))}
              </Flex>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
