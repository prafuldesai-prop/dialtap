import { Callout, DataList, Text } from "@radix-ui/themes";
import { Info } from "@phosphor-icons/react/dist/ssr";
import { PageHeader } from "@/components/PageHeader";
import { Topbar } from "@/components/Topbar";
import { displayName, requireMe } from "@/lib/auth";
import { PasswordForm } from "./PasswordForm";

export const metadata = { title: "Account" };

export default async function AccountPage() {
  const me = await requireMe();
  return (
    <>
      <Topbar crumb="Account" />
      <div className="content" style={{ maxWidth: 880 }}>
        <PageHeader title="Account and password" />
        {me.must_change_password && (
          <Callout.Root color="amber" mb="4"><Callout.Icon><Info /></Callout.Icon>
            <Callout.Text>Welcome to DialTap. Choose your own password to continue; the temporary one stops working.</Callout.Text>
          </Callout.Root>
        )}
        <section className="panel" style={{ marginBottom: 20 }}>
          <div className="panel-head"><Text weight="medium">Profile</Text></div>
          <div className="panel-body">
            <DataList.Root>
              <DataList.Item><DataList.Label>Name</DataList.Label><DataList.Value>{displayName(me)}</DataList.Value></DataList.Item>
              <DataList.Item><DataList.Label>Email</DataList.Label><DataList.Value>{me.email}</DataList.Value></DataList.Item>
              <DataList.Item><DataList.Label>Role</DataList.Label><DataList.Value>{me.role === "admin" ? "Admin" : "Sales rep"}</DataList.Value></DataList.Item>
            </DataList.Root>
          </div>
        </section>
        <section className="panel">
          <div className="panel-head"><Text weight="medium">Change password</Text></div>
          <div className="panel-body"><PasswordForm /></div>
        </section>
      </div>
    </>
  );
}
