import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { Sidebar } from "@/components/Sidebar";
import { displayName, initials, requireMe } from "@/lib/auth";
import { getUsage } from "@/lib/storage";
import { signOut } from "../login/actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await requireMe();
  const path = (await headers()).get("x-pathname") ?? "";
  if (me.must_change_password && !path.startsWith("/account")) redirect("/account?first=1");
  // Admins see a warning on every page once storage passes the alert level (95% by default).
  const usage = me.role === "admin" ? await getUsage().catch(() => null) : null;
  const full = usage && usage.percent >= usage.alertPercent ? usage : null;
  return (
    <div className="shell">
      <Sidebar role={me.role} name={displayName(me)} email={me.email} initials={initials(me)} signOut={signOut} />
      <div className="main">
        {full && !path.startsWith("/settings/storage") && (
          <div className="storage-alert" role="alert">
            <span>Recording storage is {full.percent}% full. When it is full, new call recordings can&apos;t be saved.</span>
            <a href="/settings/storage">Archive recordings</a>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}
