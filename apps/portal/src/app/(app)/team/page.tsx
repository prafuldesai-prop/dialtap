import { PageHeader } from "@/components/PageHeader";
import { Topbar } from "@/components/Topbar";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { AddMember, MemberTable, type Member } from "./TeamClient";

export const metadata = { title: "Team" };

export default async function TeamPage() {
  const me = await requireAdmin();
  const db = await createClient();
  const { data } = await db.from("profiles").select("id, email, full_name, role, active, must_change_password, created_at").order("role").order("full_name");
  return (
    <>
      <Topbar crumb="Administration / Team" />
      <div className="content">
        <PageHeader title="Team" sub="Admins manage the workspace. Sales reps see their own leads and calls." actions={<AddMember />} />
        <MemberTable members={(data ?? []) as Member[]} meId={me.id} />
      </div>
    </>
  );
}
