import { Badge, Button, Flex, Table, Text } from "@radix-ui/themes";
import { Bluetooth, DownloadSimple, Headset, Phone, ShieldCheck, WindowsLogo } from "@phosphor-icons/react/dist/ssr";
import { PageHeader } from "@/components/PageHeader";
import { Topbar } from "@/components/Topbar";
import { requireMe } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { fmtDay } from "@/lib/format";
import { downloadUrl, fmtBytes, type Release } from "@/lib/releases";
import { PublishRelease, RemoveRelease } from "./PublishRelease";

export const metadata = { title: "Desktop app" };

const NEEDS = [
  { icon: <WindowsLogo size={18} />, text: "A Windows 11 laptop" },
  { icon: <Bluetooth size={18} />, text: "Bluetooth switched on" },
  { icon: <Phone size={18} />, text: "Your phone paired in Phone Link" },
  { icon: <Headset size={18} />, text: "A wired headset, not Bluetooth earbuds" },
];

export default async function DownloadPage() {
  const me = await requireMe();
  const isAdmin = me.role === "admin";
  const { data } = await (await createClient()).from("app_releases").select("*").order("published_at", { ascending: false }).limit(20);
  const releases = (data ?? []) as Release[];
  const latest = releases[0] ?? null;
  const url = latest ? await downloadUrl(latest) : null;
  const fileName = latest?.installer_path.split("/").pop();

  return (
    <>
      <Topbar crumb="Desktop app" />
      <div className="content">
        <PageHeader title="Desktop app" sub="DialTap for Windows hears both sides of your phone calls, and Vani helps you while you talk." />
        <div className="grid-2">
          <div style={{ display: "grid", gap: 20, alignContent: "start" }}>
            <section className="panel">
              {latest && url ? (
                <div className="release-hero">
                  <div>
                    <Flex align="center" gap="2" mb="1">
                      <Text size="5" weight="medium">DialTap {latest.version}</Text>
                      <Badge variant="soft">Latest</Badge>
                    </Flex>
                    <Text as="p" size="2" color="gray" className="tabular">
                      Windows installer, {fmtBytes(latest.installer_bytes)}, published {fmtDay(latest.published_at)}
                    </Text>
                    {latest.notes && <Text as="p" size="2" mt="3" style={{ whiteSpace: "pre-line", maxWidth: "60ch" }}>{latest.notes}</Text>}
                  </div>
                  <Button asChild size="3"><a href={url} download={fileName}><DownloadSimple size={18} weight="bold" /> Download for Windows</a></Button>
                </div>
              ) : (
                <div className="empty">
                  <DownloadSimple size={26} />
                  <Text size="2" weight="medium">No version published yet</Text>
                  <Text size="2">{isAdmin ? "Upload the installer below and it appears here for your reps." : "Your admin publishes the app here. Check back soon."}</Text>
                </div>
              )}
            </section>

            <section className="panel">
              <div className="panel-head"><Text weight="medium">Install it</Text></div>
              <ol className="steps">
                <li><Text weight="medium">Run the installer you downloaded.</Text>
                  <Text as="p" size="2" color="gray">If Windows shows &quot;Windows protected your PC&quot;, choose More info, then Run anyway.</Text></li>
                <li><Text weight="medium">Sign in with the email and password you use here.</Text>
                  <Text as="p" size="2" color="gray">Your leads and follow-ups appear in the app straight away.</Text></li>
                <li><Text weight="medium">Connect your phone.</Text>
                  <Text as="p" size="2" color="gray">Open Phone Link, pair your phone, and allow calls. The app shows &quot;Ready for calls&quot; when everything is set.</Text></li>
                <li><Text weight="medium">Leave it running.</Text>
                  <Text as="p" size="2" color="gray">It starts with Windows and updates itself. You won&apos;t need to download it again.</Text></li>
              </ol>
            </section>
          </div>

          <div style={{ display: "grid", gap: 20, alignContent: "start" }}>
            <section className="panel">
              <div className="panel-head"><Text weight="medium">You need</Text></div>
              <ul className="needs">
                {NEEDS.map((n) => <li key={n.text}>{n.icon}<Text size="2">{n.text}</Text></li>)}
              </ul>
              <Flex gap="2" align="start" px="4" pb="4">
                <ShieldCheck size={18} color="var(--jade-10)" style={{ flexShrink: 0, marginTop: 1 }} />
                <Text size="1" color="gray">Calls are recorded only while the app shows the recording banner. Tell the customer the call is recorded.</Text>
              </Flex>
            </section>

            {isAdmin && (
              <section className="panel">
                <div className="panel-head"><Text weight="medium">Publish a version</Text></div>
                <div className="panel-body"><PublishRelease /></div>
              </section>
            )}

            {isAdmin && releases.length > 0 && (
              <section className="panel">
                <div className="panel-head"><Text weight="medium">Published versions</Text></div>
                <Table.Root size="1">
                  <Table.Body>
                    {releases.map((r, i) => (
                      <Table.Row key={r.id} align="center">
                        <Table.RowHeaderCell><Text weight="medium">{r.version}</Text>{i === 0 && <Badge ml="2" size="1" variant="soft">Latest</Badge>}</Table.RowHeaderCell>
                        <Table.Cell><Text color="gray" className="tabular">{fmtBytes(r.installer_bytes)}</Text></Table.Cell>
                        <Table.Cell><Text color="gray">{fmtDay(r.published_at)}</Text></Table.Cell>
                        <Table.Cell>{r.signature ? <Text size="1" color="jade">Auto-update ready</Text> : <Text size="1" color="gray">No signature</Text>}</Table.Cell>
                        <Table.Cell justify="end"><RemoveRelease id={r.id} version={r.version} /></Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table.Root>
              </section>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
