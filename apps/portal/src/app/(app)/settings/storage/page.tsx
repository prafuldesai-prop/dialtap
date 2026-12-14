import { headers } from "next/headers";
import { Callout, Flex, Text } from "@radix-ui/themes";
import { CheckCircle, WarningCircle, Warning } from "@phosphor-icons/react/dist/ssr";
import { PageHeader } from "@/components/PageHeader";
import { Topbar } from "@/components/Topbar";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { BYTES_PER_HOUR, driveSettings, fmtBytes, getUsage, monthOf } from "@/lib/storage";
import { fmtWhen } from "@/lib/format";
import { ArchivePanel, type MonthRow } from "./ArchivePanel";
import { DrivePanel } from "./DrivePanel";

export const metadata = { title: "Storage" };
export const maxDuration = 300;

const SEGMENT: Record<string, string> = { recordings: "var(--jade-9)", documents: "var(--cyan-9)", releases: "var(--gray-8)" };

export default async function StoragePage({ searchParams }: { searchParams: Promise<{ drive?: string; drive_error?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const admin = createAdminClient();
  const [usage, { data: recorded }, { data: archived }, drive, { data: keys }] = await Promise.all([
    getUsage(),
    admin.from("calls").select("call_at, recording_bytes").not("recording_path", "is", null).limit(20000),
    admin.from("calls").select("archived_to").not("archived_to", "is", null).limit(20000),
    driveSettings(),
    (await createClient()).from("api_keys").select("provider").in("provider", ["google_client_secret", "google_refresh_token"]),
  ]);

  const byMonth = new Map<string, MonthRow>();
  for (const c of recorded ?? []) {
    const m = monthOf(c.call_at);
    const row = byMonth.get(m) ?? { month: m, calls: 0, bytes: 0 };
    row.calls++;
    row.bytes += Number(c.recording_bytes ?? 0);
    byMonth.set(m, row);
  }
  const months = [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
  const toDrive = (archived ?? []).filter((c) => c.archived_to === "drive").length;
  const toZip = (archived ?? []).filter((c) => c.archived_to === "zip").length;
  const have = new Set((keys ?? []).map((k) => k.provider));

  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("x-forwarded-host") ?? h.get("host")}`;

  const pct = usage?.percent ?? 0;
  const free = usage ? Math.max(0, usage.quota - usage.used) : 0;
  const tone = !usage ? "gray" : pct >= usage.alertPercent ? "red" : pct >= 80 ? "amber" : "jade";

  return (
    <>
      <Topbar crumb="Administration / Storage" />
      <div className="content" style={{ maxWidth: 960 }}>
        <PageHeader title="Storage" sub="Call recordings, project documents and desktop app installers share the storage in your Supabase plan." />

        {sp.drive === "connected" && (
          <Callout.Root color="jade" size="1" mb="4"><Callout.Icon><CheckCircle /></Callout.Icon><Callout.Text>Google Drive is connected. You can now move recordings there.</Callout.Text></Callout.Root>
        )}
        {sp.drive_error && (
          <Callout.Root color="red" size="1" mb="4"><Callout.Icon><WarningCircle /></Callout.Icon><Callout.Text>{sp.drive_error}</Callout.Text></Callout.Root>
        )}

        <section className="panel" aria-labelledby="usage-title">
          <div className="panel-body">
            {!usage ? (
              <Text color="red">Could not read storage use.</Text>
            ) : (
              <>
                <Flex justify="between" align="end" gap="4" wrap="wrap">
                  <div>
                    <Text as="p" size="2" color="gray" id="usage-title">Used</Text>
                    <Text as="p" size="7" weight="medium" className="tabular" style={{ letterSpacing: "-0.5px" }}>
                      {fmtBytes(usage.used)} <Text size="3" color="gray" weight="regular">of {fmtBytes(usage.quota)}</Text>
                    </Text>
                  </div>
                  <Text size="2" color="gray" className="tabular">
                    {fmtBytes(free)} free, room for about {Math.floor(free / BYTES_PER_HOUR)} more hours of calls
                  </Text>
                </Flex>
                <div className="usage-bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`Storage ${pct}% used`}>
                  {usage.buckets.filter((b) => b.bytes > 0).map((b) => (
                    <span key={b.bucket} style={{ width: `${Math.min(100, (b.bytes / usage.quota) * 100)}%`, background: SEGMENT[b.bucket] ?? "var(--gray-9)" }} />
                  ))}
                </div>
                <Flex justify="between" gap="4" wrap="wrap" mt="3">
                  <ul className="usage-legend">
                    {usage.buckets.map((b) => (
                      <li key={b.bucket}>
                        <i style={{ background: SEGMENT[b.bucket] ?? "var(--gray-9)" }} aria-hidden />
                        <Text size="2">{b.label}</Text>
                        <Text size="2" color="gray" className="tabular">{fmtBytes(b.bytes)}, {b.files} {b.files === 1 ? "file" : "files"}</Text>
                      </li>
                    ))}
                  </ul>
                  <Text size="2" weight="medium" color={tone === "jade" ? undefined : tone} className="tabular">{pct}% used</Text>
                </Flex>
                {tone === "red" && (
                  <Callout.Root color="red" size="1" mt="4"><Callout.Icon><Warning /></Callout.Icon>
                    <Callout.Text>Storage is {pct}% full. When it is full, new call recordings can&apos;t be saved. Move older months to Google Drive or download them as a ZIP below.</Callout.Text>
                  </Callout.Root>
                )}
                {tone === "amber" && (
                  <Callout.Root color="amber" size="1" mt="4"><Callout.Icon><Warning /></Callout.Icon>
                    <Callout.Text>Storage is {pct}% full. Plan to archive older recordings soon; admins get an alert at {usage.alertPercent}%.</Callout.Text>
                  </Callout.Root>
                )}
              </>
            )}
          </div>
        </section>

        <ArchivePanel months={months} driveReady={have.has("google_refresh_token") && !!drive.client_id} archived={{ drive: toDrive, zip: toZip }} />

        <DrivePanel
          redirectUri={`${origin}/api/google/callback`}
          clientId={drive.client_id ?? null}
          hasSecret={have.has("google_client_secret")}
          email={have.has("google_refresh_token") ? drive.email ?? "your Google account" : null}
          connectedAt={drive.connected_at && have.has("google_refresh_token") ? fmtWhen(drive.connected_at) : null}
        />
      </div>
    </>
  );
}
