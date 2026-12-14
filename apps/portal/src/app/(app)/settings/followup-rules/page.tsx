import { PageHeader } from "@/components/PageHeader";
import { Topbar } from "@/components/Topbar";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { DEFAULT_RULES, type FollowupRules } from "@/lib/crm";
import { RulesForm } from "./RulesForm";

export const metadata = { title: "Follow-up rules" };

export default async function RulesPage() {
  await requireAdmin();
  const { data } = await (await createClient()).from("app_settings").select("value").eq("key", "followup_rules").maybeSingle();
  const rules: FollowupRules = { ...DEFAULT_RULES, ...((data?.value as Partial<FollowupRules>) ?? {}) };
  return (
    <>
      <Topbar crumb="Administration / Follow-up rules" />
      <div className="content" style={{ maxWidth: 880 }}>
        <PageHeader title="Follow-up rules" sub="How DialTap sets the next follow-up after each call, so no lead goes quiet." />
        <section className="panel"><div className="panel-body"><RulesForm rules={rules} /></div></section>
      </div>
    </>
  );
}
