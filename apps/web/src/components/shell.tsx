"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { SignOut } from "@phosphor-icons/react";
import { apiBase, getJSON, postJSON } from "@/lib/api";
import { clearSession, getToken, getUser, setSession, type SessionUser } from "@/lib/session";

const NAV: [string, string][] = [
  ["/", "Today"],
  ["/leads", "Leads"],
  ["/followups", "Follow-ups"],
  ["/calls", "Calls"],
  ["/team", "Team"],
  ["/live", "Live"],
];

const isActive = (path: string, href: string) =>
  href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`) || (href === "/live" && path.startsWith("/runs"));

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);
  const [api, setApi] = useState("");

  useEffect(() => {
    setApi(apiBase());
    if (path === "/login") {
      setReady(true);
      return;
    }
    const token = getToken();
    if (!token) {
      router.replace("/login");
      return;
    }
    setUser(getUser());
    setReady(true);
    // refresh the stored user (role or name may have changed); a 401 bounces to /login
    getJSON<SessionUser>("/me")
      .then((u) => {
        setSession(token, u);
        setUser(u);
      })
      .catch(() => {});
  }, [path, router]);

  const signOut = async () => {
    try {
      await postJSON("/auth/logout", {});
    } catch {
      /* already signed out */
    }
    clearSession();
    router.replace("/login");
  };

  if (path === "/login") return <main className="auth-main">{children}</main>;
  if (!ready || !user) return null;

  if (user.role !== "admin") {
    return (
      <main className="auth-main">
        <section className="auth-card">
          <div className="brand">DialTip</div>
          <h1>Reps use the DialTip desktop app</h1>
          <p className="muted">
            Signed in as {user.name} ({user.username}). This dashboard is for the admin. Open the DialTip app on
            your laptop to see your leads, follow-ups and calls.
          </p>
          <button className="btn-ghost" onClick={signOut}><SignOut size={14} /> Sign out</button>
        </section>
      </main>
    );
  }

  const inLive = path.startsWith("/live") || path.startsWith("/runs");

  return (
    <>
      <header className="topbar">
        <Link href="/" className="brand">DialTip</Link>
        <nav>
          {NAV.map(([href, label]) => (
            <Link key={href} href={href} className={isActive(path, href) ? "active" : undefined}>{label}</Link>
          ))}
        </nav>
        <div className="topbar-user">
          <span>{user.name}</span>
          <button className="btn-ghost btn-sm" onClick={signOut} title="Sign out"><SignOut size={14} /> Sign out</button>
        </div>
      </header>
      {inLive && (
        <div className="subnav">
          <Link href="/live" className={path.startsWith("/live") ? "active" : undefined}>Live transcript</Link>
          <Link href="/runs" className={path.startsWith("/runs") ? "active" : undefined}>Test runs</Link>
        </div>
      )}
      <main>{children}</main>
      <footer className="footer">API <span className="mono">{api}</span> · set NEXT_PUBLIC_API_URL to change it</footer>
    </>
  );
}
