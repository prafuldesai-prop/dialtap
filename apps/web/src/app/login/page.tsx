"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiBase, request } from "@/lib/api";
import { getToken, setSession, type SessionUser } from "@/lib/session";

export default function LoginPage() {
  const router = useRouter();
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null);
  const [statusErr, setStatusErr] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [api, setApi] = useState("");

  useEffect(() => {
    setApi(apiBase());
    if (getToken()) {
      router.replace("/");
      return;
    }
    request<{ needs_setup: boolean }>("/auth/status", { noAuthRedirect: true })
      .then((s) => setNeedsSetup(s.needs_setup))
      .catch(() => setStatusErr(`Cannot reach the DialTip API at ${apiBase()}. Is it running?`));
  }, [router]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const path = needsSetup ? "/auth/setup" : "/auth/login";
      const body = needsSetup ? { name, username, password } : { username, password };
      const r = await request<{ token: string; user: SessionUser }>(path, { method: "POST", body, noAuthRedirect: true });
      setSession(r.token, r.user);
      router.replace("/");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="auth-card">
      <div className="brand">DialTip</div>
      {statusErr ? (
        <p className="msg-err">{statusErr}</p>
      ) : needsSetup === null ? (
        <p className="muted">Connecting…</p>
      ) : (
        <>
          <h1>{needsSetup ? "Create the admin account" : "Sign in"}</h1>
          <p className="muted" style={{ margin: 0 }}>
            {needsSetup ? "First run. This account manages reps, leads and calls." : "Admin dashboard for the sales team."}
          </p>
          <form onSubmit={submit}>
            {needsSetup && (
              <label className="field">
                Your name
                <input value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
              </label>
            )}
            <label className="field">
              Username
              <input value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus={!needsSetup}
                autoComplete="username" />
            </label>
            <label className="field">
              Password
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required
                minLength={needsSetup ? 6 : undefined} autoComplete={needsSetup ? "new-password" : "current-password"} />
            </label>
            {err && <p className="msg-err" style={{ margin: 0 }}>{err}</p>}
            <button type="submit" disabled={busy}>
              {busy ? "Please wait…" : needsSetup ? "Create admin and sign in" : "Sign in"}
            </button>
          </form>
        </>
      )}
      <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>API <span className="mono">{api}</span></p>
    </section>
  );
}
