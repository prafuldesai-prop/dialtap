import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Flex, Text } from "@radix-ui/themes";
import { AddressBook, Archive, ArrowBendDownRight, ArrowLeft, Buildings, CalendarBlank, ChatsCircle, Flag, GoogleDriveLogo, Lightbulb, NotePencil, ShieldWarning, Sparkle, Timer, TrendUp, UserCircle, Warning, Waveform } from "@phosphor-icons/react/dist/ssr";
import { Person } from "@/components/Person";
import { Topbar } from "@/components/Topbar";
import { displayName, requireMe } from "@/lib/auth";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { fmtWhen, OUTCOME, OUTCOME_COLOR } from "@/lib/format";
import { NO_APP_REASONS } from "@/lib/crm";
import { answerRows, type CallAnswers } from "@/lib/callnotes";
import { RefreshWhile } from "@/components/RefreshWhile";

export const metadata = { title: "Call" };

interface WrapUp { buying_signals?: string[]; objections?: string[]; chance?: boolean; followup_reason?: string | null }
/** Vani's read of a call logged by hand (calls.ai with source "notes"). */
interface NotesRead { source: "notes"; pending?: boolean; error?: string; customer_state?: string; deal_temperature?: string; buying_signals?: string[]; objections?: string[]; risks?: string[]; next_best_action?: string; missing?: string[]; chance?: boolean }
interface Read { customer_state?: string; deal_temperature?: string; next_best_line?: string; coaching?: string; risks?: string[] }

const TEMP_COLOR: Record<string, "red" | "amber" | "blue" | "gray"> = { hot: "red", warm: "amber", cool: "blue", cold: "gray" };

function clock(ms: number | null) {
  if (ms == null) return "";
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function Signals({ title, items, tone }: { title: string; items: string[]; tone: "good" | "warn" | "risk" }) {
  if (!items.length) return null;
  const Icon = tone === "good" ? TrendUp : tone === "warn" ? Warning : ShieldWarning;
  return (
    <div>
      <div className="section-label">{title}</div>
      <ul className={`signal-list sig-${tone}`}>{items.map((s) => <li key={s}><Icon size={15} weight="bold" aria-hidden /><span>{s}</span></li>)}</ul>
    </div>
  );
}

export default async function CallPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireMe();
  const id = Number((await params).id);
  if (!Number.isFinite(id)) notFound();
  const db = await createClient();
  const [{ data: call }, { data: lines }, { data: reads }] = await Promise.all([
    db.from("calls").select("*, lead:leads(id, name, company, phone), rep:profiles(id, full_name, email)").eq("id", id).maybeSingle(),
    db.from("transcript_lines").select("id, speaker, text, t_start_ms").eq("call_id", id).order("t_start_ms", { ascending: true, nullsFirst: false }).order("id").limit(2000),
    db.from("insights").select("data, created_at").eq("call_id", id).order("created_at", { ascending: false }).limit(1),
  ]);
  if (!call) notFound();
  const one = <T,>(x: unknown) => (Array.isArray(x) ? x[0] : x) as T | null;
  const lead = one<{ id: number; name: string; company: string | null; phone: string | null }>(call.lead);
  const rep = one<{ id: string; full_name: string; email: string }>(call.rep);
  const notes = (call.ai as NotesRead | null)?.source === "notes" ? (call.ai as NotesRead) : null;
  const wrap = (notes ? {} : call.ai ?? {}) as WrapUp;
  const answers = call.answers ? answerRows(call.answers as CallAnswers) : [];
  const read = (reads?.[0]?.data ?? null) as Read | null;
  let audio: string | null = null;
  if (call.recording_path && (me.role === "admin" || rep?.id === me.id)) {
    const { data } = await createAdminClient().storage.from("recordings").createSignedUrl(call.recording_path, 3600);
    audio = data?.signedUrl ?? null;
  }
  const talk = { rep: 0, customer: 0 };
  for (const l of lines ?? []) talk[l.speaker as "rep" | "customer"] += l.text.split(/\s+/).length;
  const words = talk.rep + talk.customer;

  const repShare = words > 0 ? Math.round((talk.rep / words) * 100) : null;
  const mins = call.duration_s ? Math.floor(call.duration_s / 60) : 0;
  const secs = call.duration_s ? call.duration_s % 60 : 0;
  const initials = (lead?.name ?? "Call").split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase();
  const repFirst = rep ? displayName(rep).split(" ")[0] : "Rep";

  return (
    <>
      <Topbar crumb={`${me.role === "admin" ? "Calls" : "My calls"} / ${lead?.name ?? "Call"}`} />
      <div className="content">
        <Link href="/calls" className="back-link"><ArrowLeft size={14} /> All calls</Link>
        <header className="record-head">
          <div className="record-id">
            <span className="record-tile" aria-hidden>{initials}</span>
            <div style={{ minWidth: 0 }}>
              <h1 className="record-title">
                {lead ? <Link href={`/leads/${lead.id}`} className="title-link">{lead.name}</Link> : "Call"}
                <Badge variant="soft" color={OUTCOME_COLOR[call.outcome] ?? "gray"}>{OUTCOME[call.outcome] ?? call.outcome}</Badge>
                {call.interest && <Badge variant="soft" color={TEMP_COLOR[call.interest] ?? "gray"}>{call.interest[0].toUpperCase() + call.interest.slice(1)}</Badge>}
                {(wrap.chance || notes?.chance) && <Badge variant="soft" color="amber"><Flag size={12} weight="fill" /> Real chance</Badge>}
              </h1>
              <div className="record-meta">
                <span><CalendarBlank size={15} />{fmtWhen(call.call_at)}</span>
                {lead?.company && <span><Buildings size={15} />{lead.company}</span>}
                {call.mode === "manual" && <span><NotePencil size={15} />Logged by hand</span>}
              </div>
            </div>
          </div>
          {lead && (
            <div className="record-actions">
              <Link className="ghost-chip" href={`/leads/${lead.id}`}><AddressBook size={16} /> Open lead</Link>
            </div>
          )}
        </header>

        <section className="panel facts" aria-label="Call at a glance">
          <div className="fact">
            <div className="fact-label"><UserCircle size={14} /> Rep</div>
            <div className="fact-value">{rep ? <Person name={displayName(rep)} /> : <span className="muted">Unknown</span>}</div>
          </div>
          <div className="fact">
            <div className="fact-label"><Timer size={14} /> Length</div>
            <div className={`fact-value tabular${call.duration_s ? "" : " muted"}`}>{call.duration_s ? `${mins}:${String(secs).padStart(2, "0")}` : "Not recorded"}</div>
          </div>
          <div className="fact">
            <div className="fact-label"><ChatsCircle size={14} /> Who talked</div>
            {repShare == null ? <div className="fact-value muted">No transcript</div> : (
              <>
                <div className="fact-value tabular" style={{ fontSize: 13.5 }}>{repFirst} {repShare}%, customer {100 - repShare}%</div>
                <div className="talk" role="img" aria-label={`${repFirst} spoke ${repShare}% of the words, the customer ${100 - repShare}%`}>
                  <span className="talk-rep" style={{ width: `${repShare}%` }} />
                  <span className="talk-cust" style={{ width: `${100 - repShare}%` }} />
                </div>
              </>
            )}
          </div>
          <div className="fact">
            <div className="fact-label"><Waveform size={14} /> Recording</div>
            <div className={`fact-value${audio ? "" : " muted"}`}>{audio ? "Saved" : call.archived_to === "drive" ? "In Google Drive" : call.archived_to === "zip" ? "Archived as ZIP" : "None"}</div>
          </div>
        </section>

        <RefreshWhile active={!!notes?.pending} />
        <div className="grid-main">
          {call.mode === "manual" ? (
          <section className="panel">
            <div className="panel-head">
              <span className="panel-title">Rep&apos;s notes</span>
              <Text size="1" color="gray">Not recorded{call.no_app_reason ? `: ${(NO_APP_REASONS[call.no_app_reason] ?? call.no_app_reason).toLowerCase()}` : ""}</Text>
            </div>
            <div className="panel-body">
              {answers.length ? (
                <dl className="answers">
                  {answers.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
                  {call.direction && <div><dt>Who called</dt><dd>{call.direction === "incoming" ? "The customer called" : `${repFirst} called`}</dd></div>}
                </dl>
              ) : (
                <Text size="2" color="gray">This call was logged by hand without the question form, so only the summary was saved.</Text>
              )}
            </div>
          </section>
          ) : (
          <section className="panel">
            <div className="panel-head">
              <span className="panel-title">Transcript</span>
              {lines?.length ? <Text size="1" color="gray" className="tabular">{lines.length} lines</Text> : null}
            </div>
            {audio && <div className="audio-row"><audio controls preload="none" src={audio} aria-label="Call recording" /></div>}
            {!audio && call.archived_to === "drive" && (
              <div className="audio-row archived">
                <GoogleDriveLogo size={16} /> Recording moved to Google Drive.
                {me.role === "admin" && call.drive_link ? <a href={call.drive_link} target="_blank" rel="noreferrer">Open in Drive</a> : " Ask your admin for it."}
              </div>
            )}
            {!audio && call.archived_to === "zip" && (
              <div className="audio-row archived"><Archive size={16} /> Recording archived {call.archived_at ? fmtWhen(call.archived_at) : ""} as a ZIP download{me.role === "admin" ? "." : "; ask your admin for it."}</div>
            )}
            {!lines?.length ? (
              <div className="empty">
                <ChatsCircle size={26} />
                <Text size="2">{call.mode === "manual" ? "This call was logged by hand, so there is no transcript." : "No transcript was saved for this call."}</Text>
                {call.no_app_reason && <Text size="1" color="gray">Not in DialTap: {NO_APP_REASONS[call.no_app_reason] ?? call.no_app_reason}</Text>}
              </div>
            ) : (
              <ol className="transcript">
                {lines.map((l) => (
                  <li key={l.id} className={l.speaker === "rep" ? "t-rep" : "t-customer"}>
                    <div className="t-who">{l.speaker === "rep" ? repFirst : (lead?.name.split(" ")[0] ?? "Customer")}<span>{clock(l.t_start_ms)}</span></div>
                    <Text as="p" size="2">{l.text}</Text>
                  </li>
                ))}
              </ol>
            )}
          </section>
          )}

          <div className="col">
            <section className="panel">
              <div className="panel-head"><span className="panel-title">Summary</span></div>
              <div className="panel-body">
                <Flex direction="column" gap="5">
                  {call.summary ? <Text as="p" size="2" style={{ lineHeight: 1.6 }}>{call.summary}</Text> : <Text size="2" color="gray">No summary for this call.</Text>}
                  {call.next_step && (
                    <div className="next-step">
                      <ArrowBendDownRight size={16} />
                      <div><div className="section-label" style={{ marginBottom: 2 }}>Next step</div><Text size="2">{call.next_step}</Text></div>
                    </div>
                  )}
                  <Signals title="Buying signals" items={wrap.buying_signals ?? []} tone="good" />
                  <Signals title="Objections" items={wrap.objections ?? []} tone="warn" />
                </Flex>
              </div>
            </section>

            {notes && (
              <section className="panel">
                <div className="panel-head">
                  <Flex align="center" gap="2"><span className="vani-mark" aria-hidden><Sparkle size={13} weight="fill" /></span><span className="panel-title">Vani&apos;s read</span></Flex>
                  {notes.deal_temperature && <Badge variant="soft" color={TEMP_COLOR[notes.deal_temperature] ?? "gray"}>{notes.deal_temperature[0].toUpperCase() + notes.deal_temperature.slice(1)}</Badge>}
                </div>
                <div className="panel-body">
                  <Flex direction="column" gap="5">
                    <Text size="1" color="gray">Based on the rep&apos;s notes. There is no recording of this call.</Text>
                    {notes.pending ? (
                      <Text size="2" color="gray" role="status">Vani is reading the notes. This takes a few seconds.</Text>
                    ) : notes.error ? (
                      <Text size="2" color="gray">{notes.error}</Text>
                    ) : (
                      <>
                        {notes.customer_state && <Text as="p" size="2" style={{ lineHeight: 1.6 }}>{notes.customer_state}</Text>}
                        <Signals title="Buying signals" items={notes.buying_signals ?? []} tone="good" />
                        <Signals title="Objections" items={notes.objections ?? []} tone="warn" />
                        <Signals title="Risks" items={notes.risks ?? []} tone="risk" />
                        {notes.next_best_action && (
                          <div className="next-step">
                            <ArrowBendDownRight size={16} />
                            <div><div className="section-label" style={{ marginBottom: 2 }}>Next time</div><Text size="2">{notes.next_best_action}</Text></div>
                          </div>
                        )}
                        {!!notes.missing?.length && (
                          <Flex gap="2" align="start" className="coach">
                            <Lightbulb size={16} weight="fill" style={{ flexShrink: 0, marginTop: 2 }} />
                            <div><div className="section-label" style={{ marginBottom: 2, color: "inherit" }}>Find out next time</div><Text size="2">{notes.missing.join(". ")}.</Text></div>
                          </Flex>
                        )}
                      </>
                    )}
                  </Flex>
                </div>
              </section>
            )}

            {(read || call.coach_note) && (
              <section className="panel">
                <div className="panel-head">
                  <Flex align="center" gap="2"><span className="vani-mark" aria-hidden><Sparkle size={13} weight="fill" /></span><span className="panel-title">Vani&apos;s read</span></Flex>
                  {read?.deal_temperature && <Badge variant="soft" color={TEMP_COLOR[read.deal_temperature] ?? "gray"}>{read.deal_temperature[0].toUpperCase() + read.deal_temperature.slice(1)}</Badge>}
                </div>
                <div className="panel-body">
                  <Flex direction="column" gap="5">
                    {read?.customer_state && <Text as="p" size="2" style={{ lineHeight: 1.6 }}>{read.customer_state}</Text>}
                    <Signals title="Risks" items={read?.risks ?? []} tone="risk" />
                    {(read?.coaching || call.coach_note) && (
                      <Flex gap="2" align="start" className="coach">
                        <Lightbulb size={16} weight="fill" style={{ flexShrink: 0, marginTop: 2 }} />
                        <div><div className="section-label" style={{ marginBottom: 2, color: "inherit" }}>Coaching</div><Text size="2">{call.coach_note ?? read?.coaching}</Text></div>
                      </Flex>
                    )}
                  </Flex>
                </div>
              </section>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
