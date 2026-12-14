import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { Sidebar } from "@/components/Sidebar";
import { displayName, initials, requireMe } from "@/lib/auth";
import { signOut } from "../login/actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await requireMe();
  const path = (await headers()).get("x-pathname") ?? "";
  if (me.must_change_password && !path.startsWith("/account")) redirect("/account?first=1");
  return (
    <div className="shell">
      <Sidebar role={me.role} name={displayName(me)} email={me.email} initials={initials(me)} signOut={signOut} />
      <div className="main">{children}</div>
    </div>
  );
}
