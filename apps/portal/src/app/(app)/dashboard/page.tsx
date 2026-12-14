import Link from "next/link";
import { Avatar, Badge, Button, Flex, Table, Text } from "@radix-ui/themes";
import { CheckCircle, Circle, PhoneCall, PhoneIncoming, PhoneX, CalendarCheck, CalendarX, CaretRight, DownloadSimple, UsersThree, Timer } from "@phosphor-icons/react/dist/ssr";
import { CallsChart, type DayCalls } from "@/components/CallsChart";
import { PageHeader } from "@/components/PageHeader";
import { Topbar } from "@/components/Topbar";
import { Stat } from "@/components/Stat";
import { displayName, initials, requireMe, type Me } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { fmtTime, fmtWhen, OUTCOME, startOfTodayIso, TZ } from "@/lib/format";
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

/** The last `n` India-time days, oldest first, with call counts. */
function lastDays(n: number, rows: { call_at: string; connected: boolean }[]): DayCalls[] {
  const key = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const today = new Date(startOfTodayIso());
  const out: DayCalls[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 86_400_000 + 12 * 3_600_000);
    out.push({
      day: key(d),
      label: new Intl.DateTimeFormat("en-IN", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" }).format(d),
      short: new Intl.DateTimeFormat("en-IN", i === n - 1 ? { timeZone: TZ, day: "numeric", month: "short" } : { timeZone: TZ, day: "numeric" }).format(d),
      calls: 0, connected: 0,
    });
  }
  const idx = new Map(out.map((d, i) => [d.day, i]));
  for (const r of rows) {
    const i = idx.get(key(new Date(r.call_at)));
    if (i == null) continue;
    out[i].calls += 1;
    if (r.connected) out[i].connected += 1;
  }
  return out;
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

async function AdminDashboard({ me }: { me: Me }) {
  const db = await createClient();
  const today = startOfTodayIso();
  const since = new Date(new Date(today).getTime() - 13 * 86_400_000).toISOString();
  const now = new Date().toISOString();
  const [reps, recentCalls, overdue, leads, keys, projects, release, feed] = await Promise.all([
    db.from("profiles").select("id, full_name, email, active").eq("role", "rep").order("full_name"),
    db.from("calls").select("rep_id, connected, call_at").gte("call_at", since).limit(10000),
    db.from("followups").select("id", { count: "exact", head: true }).eq("status", "open").lt("due_at", now),
    db.from("leads").select("id", { count: "exact", head: true }),
    db.from("api_keys").select("provider"),
    db.from("projects").select("id", { count: "exact", head: true }),
    latestRelease(),
    db.from("calls").select("id, outcome, connected, call_at, duration_s, lead:leads(name, company), rep:profiles(full_name, email)").order("call_at", { ascending: false }).limit(7),
  ]);
  const all = recentCalls.data ?? [];
  const days = lastDays(14, all);
  const t = days[days.length - 1], y = days[days.length - 2];
  const calls = all.filter((c) => c.call_at >= today);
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
    { done: (projects.count ?? 0) > 0, label: "Create a project and upload its documents", href: "/projects" },
  ];
  const setupDone = setup.filter((s) => s.done).length;
  const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v);
  const ranked = [...activeReps].sort((a, b) => (byRep.get(b.id)?.calls ?? 0) - (byRep.get(a.id)?.calls ?? 0));

  return (
    <>
      <Topbar crumb="Dashboard" />
      <div className="content">
        <PageHeader title={`${greeting()}, ${displayName(me).split(" ")[0]}`} sub="How the team is doing today."
          actions={<Button asChild variant="soft" color="gray"><Link href="/calls">All calls</Link></Button>} />
        <div className="panel stats" style={{ marginBottom: 20 }}>
          <Stat icon={<PhoneCall size={15} />} label="Calls today" value={t.calls} delta={t.calls - y.calls} deltaLabel="vs yesterday" />
          <Stat icon={<PhoneIncoming size={15} />} label="Connected" value={t.connected}
            note={t.calls ? `${pct(t.connected, t.calls)}% of calls` : "No calls yet"} />
          <Stat icon={<CalendarX size={15} />} label="Overdue follow-ups" value={overdue.count ?? 0} tone={(overdue.count ?? 0) > 0 ? "red" : undefined}
            note={(overdue.count ?? 0) > 0 ? "Past their due time" : "All on time"} />
          <Stat icon={<UsersThree size={15} />} label="Active reps" value={activeReps.length}
            note={`${[...byRep.keys()].length} called today`} />
        </div>

        <div className="grid-2" style={{ marginBottom: 20 }}>
          <CallsChart days={days} />
          {setupDone < setup.length ? (
            <section className="panel">
              <div className="panel-head">
                <span className="panel-title">Finish setting up</span>
                <Text size="1" color="gray" className="tabular">{setupDone} of {setup.length} done</Text>
              </div>
              <div style={{ padding: "14px 18px 4px" }}>
                <div className="progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={setup.length} aria-valuenow={setupDone} aria-label="Setup progress">
                  <div className="progress-fill" style={{ width: `${(setupDone / setup.length) * 100}%` }} />
                </div>
              </div>
              <ul className="check-list">
                {setup.map((s) => (
                  <li key={s.label}>
                    {s.done ? (
                      <div className="check-row done"><CheckCircle size={18} weight="fill" color="var(--jade-10)" aria-hidden /><span>{s.label}</span><span className="sr-only">(done)</span></div>
                    ) : (
                      <Link href={s.href} className="check-row">
                        <Circle size={18} color="var(--gray-8)" aria-hidden /><span style={{ flex: 1 }}>{s.label}</span><CaretRight size={14} color="var(--gray-9)" aria-hidden />
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            <RecentCalls feed={feed.data ?? []} one={one} />
          )}
        </div>

        <div className="grid-2">
          <section className="panel">
            <div className="panel-head"><span className="panel-title">Team today</span><Link href="/team" className="head-link">Manage team</Link></div>
            {activeReps.length === 0 ? (
              <div className="empty">
                <UsersThree size={26} />
                <Text size="2">No sales reps yet. Create their accounts to see their calls here.</Text>
                <Button asChild size="2" variant="soft"><Link href="/team">Add reps</Link></Button>
              </div>
            ) : (
              <Table.Root size="2">
                <Table.Header>
                  <Table.Row>
                    <Table.ColumnHeaderCell>Rep</Table.ColumnHeaderCell>
                    <Table.ColumnHeaderCell justify="end">Calls</Table.ColumnHeaderCell>
                    <Table.ColumnHeaderCell justify="end">Connect rate</Table.ColumnHeaderCell>
                    <Table.ColumnHeaderCell justify="end">Last call</Table.ColumnHeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {ranked.map((r) => {
                    const s = byRep.get(r.id);
                    const rate = pct(s?.connected ?? 0, s?.calls ?? 0);
                    return (
                      <Table.Row key={r.id} align="center">
                        <Table.RowHeaderCell>
                          <span className="person"><Avatar size="1" radius="medium" variant="soft" color="gray" fallback={initials(r)} /><Text weight="medium">{displayName(r)}</Text></span>
                        </Table.RowHeaderCell>
                        <Table.Cell justify="end" className="tabular">{s?.calls ?? 0}</Table.Cell>
                        <Table.Cell justify="end">
                          {s?.calls ? (
                            <span className="rate"><span className="rate-bar" aria-hidden><i style={{ width: `${rate}%` }} /></span><span className="tabular" style={{ minWidth: 34, textAlign: "right" }}>{rate}%</span></span>
                          ) : <Text color="gray">-</Text>}
                        </Table.Cell>
                        <Table.Cell justify="end"><Text color="gray">{s?.last ? fmtTime(s.last) : "No calls yet"}</Text></Table.Cell>
                      </Table.Row>
                    );
                  })}
                </Table.Body>
              </Table.Root>
            )}
          </section>
          {setupDone < setup.length ? <RecentCalls feed={feed.data ?? []} one={one} /> : (
            <section className="panel app-card">
              <Flex align="start" gap="3">
                <DownloadSimple size={22} color="var(--jade-10)" style={{ flexShrink: 0, marginTop: 2 }} />
                <div style={{ flex: 1 }}>
                  <Text as="div" size="2" weight="medium">DialTap for Windows{release ? ` ${release.version}` : ""}</Text>
                  <Text as="p" size="1" color="gray" mt="1">Reps install it once from Desktop app; it updates itself.</Text>
                </div>
                <Button asChild size="2" variant="soft"><Link href="/download">Open</Link></Button>
              </Flex>
            </section>
          )}
        </div>
      </div>
    </>
  );
}

type FeedRow = { id: number; outcome: string; connected: boolean; call_at: string; duration_s: number | null; lead: unknown; rep: unknown };
function RecentCalls({ feed, one }: { feed: FeedRow[]; one: <T>(v: T | T[] | null) => T | null }) {
  return (
    <section className="panel">
      <div className="panel-head"><span className="panel-title">Latest calls</span><Link href="/calls" className="head-link">View all</Link></div>
      {feed.length === 0 ? (
        <div className="empty"><PhoneCall size={26} /><Text size="2">Calls from the desktop app and logged calls appear here.</Text></div>
      ) : (
        <ul className="feed">
          {feed.map((c) => {
            const lead = one(c.lead as { name: string; company: string | null } | null);
            const rep = one(c.rep as { full_name: string; email: string } | null);
            return (
              <li key={c.id}>
                <Link href={`/calls/${c.id}`} className="feed-row">
                  <span className={`outcome-dot${c.connected ? " good" : ""}`} aria-hidden>{c.connected ? <PhoneIncoming size={15} /> : <PhoneX size={15} />}</span>
                  <span style={{ minWidth: 0 }}>
                    <Text as="div" size="2" weight="medium" truncate>{lead?.name ?? "Unknown lead"}</Text>
                    <Text as="div" size="1" color="gray" truncate>{OUTCOME[c.outcome] ?? c.outcome}{rep ? `, ${displayName(rep)}` : ""}</Text>
                  </span>
                  <Text size="1" color="gray" className="tabular" style={{ whiteSpace: "nowrap" }}>{fmtWhen(c.call_at)}</Text>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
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
          <Stat icon={<PhoneCall size={15} />} label="Calls today" value={c.length} />
          <Stat icon={<PhoneIncoming size={15} />} label="Connected" value={connected} note={c.length ? `${Math.round((connected / c.length) * 100)}% of calls` : undefined} />
          <Stat icon={<Timer size={15} />} label="Talk time" value={<>{talkMin}<span className="stat-unit"> min</span></>} />
          <Stat icon={<CalendarCheck size={15} />} label="Follow-ups due" value={dueRows.length} tone={overdue ? "red" : undefined} note={overdue ? `${overdue} overdue` : undefined} />
        </div>
        <div className="grid-2">
          <section className="panel">
            <div className="panel-head">
              <span className="panel-title">Next up</span>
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
              <div className="panel-head"><span className="panel-title">Recent calls</span><Link href="/calls" className="head-link">My calls</Link></div>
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
