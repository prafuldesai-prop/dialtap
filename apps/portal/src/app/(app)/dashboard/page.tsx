import Link from "next/link";
import { Badge, Button, Flex, Table, Text } from "@radix-ui/themes";
import { CheckCircle, Circle, PhoneCall, CalendarCheck, ArrowRight, CaretRight, DownloadSimple } from "@phosphor-icons/react/dist/ssr";
import { PageHeader } from "@/components/PageHeader";
import { Topbar } from "@/components/Topbar";
import { Stat } from "@/components/Stat";
import { displayName, requireMe, type Me } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { fmtWhen, OUTCOME, startOfTodayIso } from "@/lib/format";
import { latestRelease } from "@/lib/releases";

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
  const [reps, callsToday, overdue, leads, keys, projects, release] = await Promise.all([
    db.from("profiles").select("id, full_name, email, active").eq("role", "rep").order("full_name"),
    db.from("calls").select("rep_id, connected, call_at").gte("call_at", today),
    db.from("followups").select("id", { count: "exact", head: true }).eq("status", "open").lt("due_at", now),
    db.from("leads").select("id", { count: "exact", head: true }),
    db.from("api_keys").select("provider"),
    db.from("projects").select("id", { count: "exact", head: true }),
    latestRelease(),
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
    { done: !!release, label: "Publish the desktop app for your reps", href: "/download" },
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
  const [calls, due, upcoming, myLeads, recent, release] = await Promise.all([
    db.from("calls").select("connected, duration_s").eq("rep_id", me.id).gte("call_at", today),
    db.from("followups").select("id, due_at, note, lead:leads(id, name, company)").eq("rep_id", me.id).eq("status", "open").lt("due_at", endOfToday).order("due_at").limit(10),
    db.from("followups").select("id", { count: "exact", head: true }).eq("rep_id", me.id).eq("status", "open").gte("due_at", endOfToday),
    db.from("leads").select("id", { count: "exact", head: true }).eq("owner_id", me.id).eq("status", "new"),
    db.from("calls").select("id, outcome, connected, call_at, lead:leads(name)").eq("rep_id", me.id).order("call_at", { ascending: false }).limit(6),
    latestRelease(),
  ]);
  const c = calls.data ?? [];
  const connected = c.filter((x) => x.connected).length;
  const talkMin = Math.round(c.reduce((sum, x) => sum + (x.duration_s ?? 0), 0) / 60);
  const dueRows = due.data ?? [];
  const overdue = dueRows.filter((f) => f.due_at < now).length;
  const newLeads = myLeads.count ?? 0;
  const lead = (l: unknown) => (Array.isArray(l) ? l[0] : l) as { id?: number; name: string; company?: string | null } | null;

  return (
    <>
      <Topbar crumb="Dashboard" />
      <div className="content">
        <PageHeader
          title={`${greeting()}, ${displayName(me).split(" ")[0]}`}
          sub={dueRows.length ? `You have ${dueRows.length} follow-up${dueRows.length === 1 ? "" : "s"} to make today.` : "No follow-ups due today."}
        />
        <div className="panel stats" style={{ marginBottom: 20 }}>
          <Stat label="Calls today" value={c.length} />
          <Stat label="Connected" value={connected} note={c.length ? `${Math.round((connected / c.length) * 100)}% of calls` : undefined} />
          <Stat label="Talk time" value={<>{talkMin}<span className="stat-unit"> min</span></>} />
          <Stat label="Follow-ups due" value={dueRows.length} tone={overdue ? "red" : undefined} note={overdue ? `${overdue} overdue` : undefined} />
        </div>
        <div className="grid-2">
          <section className="panel">
            <div className="panel-head">
              <Text weight="medium">Next up</Text>
              <Link href="/followups" className="head-link">All follow-ups</Link>
            </div>
            {dueRows.length === 0 ? (
              <div className="empty">
                <CalendarCheck size={26} />
                <Text size="2">Nothing due today{upcoming.count ? `. ${upcoming.count} planned for later.` : "."}</Text>
                {newLeads > 0 && <Button asChild size="2" variant="soft"><Link href="/leads?status=new">Call new leads ({newLeads})</Link></Button>}
              </div>
            ) : (
              <ul className="due-list">
                {dueRows.map((f) => {
                  const l = lead(f.lead);
                  const late = f.due_at < now;
                  return (
                    <li key={f.id}>
                      <Link href={l?.id ? `/leads/${l.id}` : "/followups"} className="due-row">
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <Text as="div" size="2" weight="medium" truncate>{l?.name}{l?.company && <Text color="gray" weight="regular">, {l.company}</Text>}</Text>
                          {f.note && <Text as="div" size="1" color="gray" truncate>{f.note}</Text>}
                        </div>
                        <Badge color={late ? "red" : "gray"} variant="soft">{late ? `Overdue, ${fmtWhen(f.due_at)}` : fmtWhen(f.due_at)}</Badge>
                        <CaretRight size={14} color="var(--gray-9)" />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <div style={{ display: "grid", gap: 20, alignContent: "start" }}>
            <section className="panel">
              <div className="panel-head"><Text weight="medium">Recent calls</Text><Link href="/calls" className="head-link">My calls</Link></div>
              {(recent.data ?? []).length === 0 ? (
                <div className="empty"><PhoneCall size={26} /><Text size="2">Calls you take in the DialTap desktop app show up here with their transcript.</Text></div>
              ) : (
                <ul className="due-list">
                  {(recent.data ?? []).map((r) => (
                    <li key={r.id}>
                      <Link href={`/calls/${r.id}`} className="due-row">
                        <Text size="2" truncate style={{ flex: 1 }}>{lead(r.lead)?.name}</Text>
                        <Text size="1" color={r.connected ? undefined : "gray"} style={{ whiteSpace: "nowrap" }}>{OUTCOME[r.outcome] ?? r.outcome}</Text>
                        <Text size="1" color="gray" style={{ whiteSpace: "nowrap" }}>{fmtWhen(r.call_at)}</Text>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="panel app-card">
              <Flex align="start" gap="3">
                <DownloadSimple size={22} color="var(--jade-10)" style={{ flexShrink: 0, marginTop: 2 }} />
                <div style={{ flex: 1 }}>
                  <Text as="div" size="2" weight="medium">DialTap for Windows{release ? ` ${release.version}` : ""}</Text>
                  <Text as="p" size="1" color="gray" mt="1">
                    {release ? "Take calls with Vani listening. Install once; it updates itself." : "Your admin hasn't published the desktop app yet."}
                  </Text>
                </div>
                {release && <Button asChild size="2" variant="soft"><Link href="/download">Get the app</Link></Button>}
              </Flex>
            </section>
          </div>
        </div>
      </div>
    </>
  );
}
