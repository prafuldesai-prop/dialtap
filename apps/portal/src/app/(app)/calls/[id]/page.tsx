import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Flex, Text } from "@radix-ui/themes";
import { Archive, ArrowLeft, ChatsCircle, GoogleDriveLogo, Lightbulb, Sparkle } from "@phosphor-icons/react/dist/ssr";
import { Topbar } from "@/components/Topbar";
import { displayName, requireMe } from "@/lib/auth";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { fmtWhen, OUTCOME } from "@/lib/format";
import { NO_APP_REASONS } from "@/lib/crm";

export const metadata = { title: "Call" };

interface WrapUp { buying_signals?: string[]; objections?: string[]; chance?: boolean; followup_reason?: string | null }
interface Read { customer_state?: string; deal_temperature?: string; next_best_line?: string; coaching?: string; risks?: string[] }

const TEMP_COLOR: Record<string, "red" | "amber" | "blue" | "gray"> = { hot: "red", warm: "amber", cool: "blue", cold: "gray" };

function clock(ms: number | null) {
  if (ms == null) return "";
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function List({ title, items, tone }: { title: string; items: string[]; tone: "jade" | "amber" | "red" }) {
  if (!items.length) return null;
  return (
    <div>
      <Text as="div" size="1" weight="medium" color="gray" mb="1">{title}</Text>
      <ul className={`read-list read-${tone}`}>{items.map((s) => <li key={s}><Text size="2">{s}</Text></li>)}</ul>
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
  const wrap = (call.ai ?? {}) as WrapUp;
  const read = (reads?.[0]?.data ?? null) as Read | null;
  let audio: string | null = null;
  if (call.recording_path && (me.role === "admin" || rep?.id === me.id)) {
    const { data } = await createAdminClient().storage.from("recordings").createSignedUrl(call.recording_path, 3600);
    audio = data?.signedUrl ?? null;
  }
  const talk = { rep: 0, customer: 0 };
  for (const l of lines ?? []) talk[l.speaker as "rep" | "customer"] += l.text.split(/\s+/).length;
  const words = talk.rep + talk.customer;

  return (
    <>
      <Topbar crumb={me.role === "admin" ? "Calls" : "My calls"} />
      <div className="content">
        <Link href="/calls" className="back-link"><ArrowLeft size={14} /> All calls</Link>
        <Flex justify="between" align="start" gap="4" wrap="wrap" mt="2" mb="5">
          <div>
            <h1 className="lead-title">{lead ? <Link href={`/leads/${lead.id}`} className="title-link">{lead.name}</Link> : "Call"}</h1>
            <Flex gap="2" align="center" mt="1" wrap="wrap">
              <Badge variant="soft" color={call.connected ? "jade" : "gray"}>{OUTCOME[call.outcome] ?? call.outcome}</Badge>
              {call.interest && <Badge variant="soft" color={TEMP_COLOR[call.interest] ?? "gray"}>{call.interest[0].toUpperCase() + call.interest.slice(1)}</Badge>}
              {call.mode === "manual" && <Badge variant="outline" color="gray">Logged by hand</Badge>}
              <Text size="2" color="gray">
                {fmtWhen(call.call_at)}{rep ? `, ${displayName(rep)}` : ""}{call.duration_s ? `, ${Math.max(1, Math.round(call.duration_s / 60))} min` : ""}
              </Text>
            </Flex>
          </div>
        </Flex>

        <div className="grid-2">
          <section className="panel">
            <div className="panel-head">
              <Text weight="medium">Transcript</Text>
              {words > 0 && <Text size="1" color="gray" className="tabular">Rep spoke {Math.round((talk.rep / words) * 100)}% of the words</Text>}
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
                    <Flex gap="2" align="baseline" mb="1">
                      <Text size="1" weight="medium">{l.speaker === "rep" ? (rep ? displayName(rep).split(" ")[0] : "Rep") : "Customer"}</Text>
                      <Text size="1" color="gray" className="tabular">{clock(l.t_start_ms)}</Text>
                    </Flex>
                    <Text as="p" size="2">{l.text}</Text>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <div style={{ display: "grid", gap: 20, alignContent: "start" }}>
            <section className="panel">
              <div className="panel-head"><Text weight="medium">Summary</Text>{wrap.chance && <Badge color="amber" variant="soft">Real chance</Badge>}</div>
              <div className="panel-body">
                <Flex direction="column" gap="4">
                  {call.summary ? <Text as="p" size="2">{call.summary}</Text> : <Text size="2" color="gray">No summary.</Text>}
                  {call.next_step && (
                    <div><Text as="div" size="1" weight="medium" color="gray" mb="1">Next step</Text><Text size="2">{call.next_step}</Text></div>
                  )}
                  <List title="Buying signals" items={wrap.buying_signals ?? []} tone="jade" />
                  <List title="Objections" items={wrap.objections ?? []} tone="amber" />
                </Flex>
              </div>
            </section>

            {(read || call.coach_note) && (
              <section className="panel">
                <div className="panel-head">
                  <Flex align="center" gap="2"><Sparkle size={16} color="var(--jade-10)" weight="fill" /><Text weight="medium">Vani&apos;s last read</Text></Flex>
                  {read?.deal_temperature && <Badge variant="soft" color={TEMP_COLOR[read.deal_temperature] ?? "gray"}>{read.deal_temperature}</Badge>}
                </div>
                <div className="panel-body">
                  <Flex direction="column" gap="4">
                    {read?.customer_state && <Text as="p" size="2">{read.customer_state}</Text>}
                    <List title="Risks" items={read?.risks ?? []} tone="red" />
                    {(read?.coaching || call.coach_note) && (
                      <Flex gap="2" align="start" className="coach">
                        <Lightbulb size={16} weight="fill" style={{ flexShrink: 0, marginTop: 2 }} />
                        <Text size="2">{call.coach_note ?? read?.coaching}</Text>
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
