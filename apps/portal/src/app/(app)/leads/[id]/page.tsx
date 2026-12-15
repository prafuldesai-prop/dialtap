import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, DataList, Flex, Text } from "@radix-ui/themes";
import { ArrowBendDownRight, ArrowLeft, Books, Buildings, CalendarCheck, ClockCounterClockwise, EnvelopeSimple, Flag, MapPin, NotePencil, PhoneCall, Clock, PhoneIncoming, PhoneX, UserCircle } from "@phosphor-icons/react/dist/ssr";
import { Person } from "@/components/Person";
import { Topbar } from "@/components/Topbar";
import { displayName, requireMe } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { fmtWhen, LEAD_STATUS, OUTCOME, OUTCOME_COLOR } from "@/lib/format";
import { NO_APP_REASONS } from "@/lib/crm";
import { getHours } from "@/lib/hours";
import { CallButton, TheirTime } from "@/components/LeadTime";
import { EditLead, FollowupList, LogCall, AddFollowup } from "./LeadClient";

export const metadata = { title: "Lead" };

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireMe();
  const id = Number((await params).id);
  if (!Number.isFinite(id)) notFound();
  const db = await createClient();
  const [{ data: lead }, { data: calls }, { data: followups }, reps, { data: projects }, hours] = await Promise.all([
    db.from("leads").select("*, owner:profiles(id, full_name, email), project:projects(name)").eq("id", id).maybeSingle(),
    db.from("calls").select("id, outcome, connected, interest, summary, next_step, mode, no_app_reason, duration_s, call_at, rep:profiles(full_name, email)").eq("lead_id", id).order("call_at", { ascending: false }).limit(50),
    db.from("followups").select("id, due_at, note, source, status, reschedules").eq("lead_id", id).order("due_at", { ascending: false }).limit(30),
    me.role === "admin" ? db.from("profiles").select("id, full_name, email").eq("active", true).order("full_name") : Promise.resolve({ data: [] }),
    db.from("projects").select("id, name").order("name"),
    getHours(),
  ]);
  if (!lead) notFound();
  const one = <T,>(x: T | T[] | null) => (Array.isArray(x) ? x[0] : x) ?? null;
  const owner = one(lead.owner as unknown as { id: string; full_name: string; email: string } | null);
  const status = LEAD_STATUS[lead.status] ?? { label: lead.status, color: "gray" as const };
  const isOwner = owner?.id === me.id;
  const project = one(lead.project as unknown as { name: string } | null);
  const extra = Object.entries((lead.extra as Record<string, string>) ?? {});
  const open = (followups ?? []).filter((f) => f.status === "open");

  const now = new Date().toISOString();
  const nextUp = [...open].sort((a, b) => a.due_at.localeCompare(b.due_at))[0] ?? null;
  const lastCall = calls?.[0] ?? null;
  const initials = lead.name.split(/\s+/).filter(Boolean).slice(0, 2).map((p: string) => p[0]).join("").toUpperCase();

  return (
    <>
      <Topbar crumb={`${me.role === "admin" ? "Leads" : "My leads"} / ${lead.name}`} />
      <div className="content">
        <Link href="/leads" className="back-link"><ArrowLeft size={14} /> All leads</Link>
        <header className="record-head">
          <div className="record-id">
            <span className="record-tile" aria-hidden>{initials || "?"}</span>
            <div style={{ minWidth: 0 }}>
              <h1 className="record-title">
                {lead.name}
                {lead.flagged && <Flag size={18} weight="fill" color="var(--amber-10)" aria-label="Flagged as a real chance" />}
                <Badge color={status.color} variant="soft">{status.label}</Badge>
                {lead.temperature && <Badge color={lead.temperature === "hot" ? "red" : lead.temperature === "warm" ? "amber" : "blue"} variant="soft">{lead.temperature[0].toUpperCase() + lead.temperature.slice(1)}</Badge>}
              </h1>
              <div className="record-meta">
                {lead.company && <span><Buildings size={15} />{lead.company}</span>}
                {(lead.city || lead.country) && <span><MapPin size={15} />{[lead.city, lead.country].filter(Boolean).join(", ")}</span>}
                {lead.email && <a href={`mailto:${lead.email}`}><EnvelopeSimple size={15} />{lead.email}</a>}
                {project && lead.project_id && <Link href={`/projects/${lead.project_id}`}><Books size={15} />{project.name}</Link>}
              </div>
            </div>
          </div>
          {lead.phone && (
            <div className="record-actions">
              <CallButton phone={lead.phone} lead={lead} hours={hours} />
            </div>
          )}
        </header>

        <section className="panel facts" aria-label="At a glance">
          <div className="fact">
            <div className="fact-label"><UserCircle size={14} /> Owner</div>
            <div className="fact-value">{owner ? <Person name={displayName(owner)} /> : <span className="muted">Unassigned</span>}</div>
          </div>
          <div className="fact">
            <div className="fact-label"><Clock size={14} /> Their time</div>
            <TheirTime lead={lead} hours={hours} />
          </div>
          <div className="fact">
            <div className="fact-label"><ClockCounterClockwise size={14} /> Last call</div>
            <div className={`fact-value${lastCall ? "" : " muted"}`}>{lastCall ? `${fmtWhen(lastCall.call_at)}, ${(OUTCOME[lastCall.outcome] ?? lastCall.outcome).toLowerCase()}` : "Not called yet"}</div>
          </div>
          <div className="fact">
            <div className="fact-label"><CalendarCheck size={14} /> Next follow-up</div>
            <div className={`fact-value${!nextUp ? " muted" : nextUp.due_at < now ? " red" : ""}`}>{nextUp ? `${fmtWhen(nextUp.due_at)}${nextUp.due_at < now ? ", overdue" : ""}` : "None planned"}</div>
          </div>
        </section>

        <div className="grid-main">
          <div className="col">
            {isOwner && <LogCall leadId={id} />}
            <section className="panel">
              <div className="panel-head"><span className="panel-title">Activity</span><Text size="1" color="gray" className="tabular">{calls?.length ?? 0} {calls?.length === 1 ? "call" : "calls"}</Text></div>
              {!calls?.length ? (
                <div className="empty">
                  <PhoneCall size={26} />
                  <Text size="2">No calls yet.{isOwner ? " Calls taken in the DialTap desktop app appear here with their transcript." : ""}</Text>
                </div>
              ) : (
                <ol className="activity">
                  {calls.map((c) => {
                    const rep = one(c.rep as unknown as { full_name: string; email: string } | null);
                    const tone = OUTCOME_COLOR[c.outcome] === "red" ? "bad" : c.connected ? "good" : "";
                    return (
                      <li key={c.id}>
                        <span className={`act-icon ${tone}`} aria-hidden>
                          {c.mode === "manual" ? <NotePencil size={16} /> : c.connected ? <PhoneIncoming size={16} /> : <PhoneX size={16} />}
                        </span>
                        <Link href={`/calls/${c.id}`} className="act-body">
                          <div className="act-top">
                            <Flex gap="2" align="center" wrap="wrap">
                              <Badge variant="soft" color={OUTCOME_COLOR[c.outcome] ?? "gray"}>{OUTCOME[c.outcome] ?? c.outcome}</Badge>
                              {c.interest && <Badge variant="outline" color={c.interest === "hot" ? "red" : c.interest === "warm" ? "amber" : "blue"}>{c.interest[0].toUpperCase() + c.interest.slice(1)}</Badge>}
                              {c.mode === "manual" && <Text size="1" color="gray">Logged by hand</Text>}
                            </Flex>
                            <span className="act-when tabular">{fmtWhen(c.call_at)}{rep ? `, ${displayName(rep)}` : ""}{c.duration_s ? `, ${Math.max(1, Math.round(c.duration_s / 60))} min` : ""}</span>
                          </div>
                          {c.summary && <p className="act-text">{c.summary}</p>}
                          {c.next_step && <div className="act-next"><ArrowBendDownRight size={14} /><span>{c.next_step}</span></div>}
                          {c.no_app_reason && <Text as="p" size="1" color="gray" mt="2">Not in DialTap: {NO_APP_REASONS[c.no_app_reason] ?? c.no_app_reason}</Text>}
                        </Link>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          </div>

          <div className="col">
            <section className="panel">
              <div className="panel-head"><span className="panel-title">Follow-ups</span>{open.length > 0 && <Badge variant="soft" color={nextUp && nextUp.due_at < now ? "red" : "jade"}>{open.length} open</Badge>}</div>
              <FollowupList items={followups ?? []} />
              <div style={{ padding: "0 18px 16px" }}><AddFollowup leadId={id} /></div>
            </section>
            <section className="panel">
              <div className="panel-head"><span className="panel-title">Details</span></div>
              <div className="panel-body">
                <EditLead lead={lead} isAdmin={me.role === "admin"} ownerId={owner?.id ?? null}
                  reps={(reps.data ?? []).map((r) => ({ id: r.id, name: displayName(r) }))}
                  projectId={lead.project_id ?? null} projects={projects ?? []} />
              </div>
            </section>
            {(extra.length > 0 || lead.source) && (
              <section className="panel">
                <div className="panel-head"><span className="panel-title">From the import</span></div>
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
