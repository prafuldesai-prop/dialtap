import { Text } from "@radix-ui/themes";
import { LockKey } from "@phosphor-icons/react/dist/ssr";
import { PageHeader } from "@/components/PageHeader";
import { Topbar } from "@/components/Topbar";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { fmtWhen } from "@/lib/format";
import { KeyRow } from "./KeyRow";

export const metadata = { title: "API keys" };

const PROVIDERS = [
  { provider: "deepgram", label: "Deepgram", purpose: "Live transcription of both sides of every call. Use a key with the Member role.", required: true },
  { provider: "anthropic", label: "Anthropic (Claude)", purpose: "Vani's live call insights, call summaries and project answers.", required: true },
  { provider: "sarvam", label: "Sarvam", purpose: "Optional transcription for Hindi and Hinglish calls.", required: false },
];

export default async function ApiKeysPage() {
  await requireAdmin();
  const { data } = await (await createClient()).from("api_keys").select("provider, last4, updated_at");
  const byProvider = new Map((data ?? []).map((k) => [k.provider, k]));
  return (
    <>
      <Topbar crumb="Administration / API keys" />
      <div className="content" style={{ maxWidth: 880 }}>
        <PageHeader title="API keys" sub="Keys are checked with the provider, then stored encrypted. Nobody can read them back here, including admins." />
        <section className="panel">
          <div className="panel-head" style={{ borderBottom: 0 }}>
            <Text size="2" color="gray" style={{ display: "flex", gap: 8, alignItems: "center" }}><LockKey size={16} /> The desktop app never receives these keys; it gets short-lived access for each call.</Text>
          </div>
          {PROVIDERS.map((p) => {
            const k = byProvider.get(p.provider);
            return <KeyRow key={p.provider} {...p} last4={k?.last4 ?? null} updated={k ? fmtWhen(k.updated_at) : null} />;
          })}
        </section>
      </div>
    </>
  );
}
