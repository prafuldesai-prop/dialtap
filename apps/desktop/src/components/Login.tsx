import { useState } from "react";
import { MagnifyingGlass, SignIn, Waveform, WarningCircle } from "@phosphor-icons/react";
import { api, getServer, normalizeServer, setServer, type Session } from "../lib/api";
import { findServer, probe, saveIdentity } from "../lib/discover";
import { useAppVersion } from "../lib/useAppVersion";

export function Login({ onSignedIn }: { onSignedIn: (s: Session) => void }) {
  const [server, setServerInput] = useState(getServer() || "127.0.0.1:8000");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [finding, setFinding] = useState<string | null>(null);
  const version = useAppVersion();

  const find = async () => {
    setError(null);
    setFinding("Searching");
    let last: string | null = null;
    try { last = normalizeServer(server); } catch { /* ignore */ }
    const found = await findServer(last, setFinding);
    setFinding(null);
    if (found) setServerInput(found.server.replace(/^http:\/\//, "").replace(/:8000$/, ""));
    else setError("No DialTip server found on this network. Check the office PC is on and DialTip is started.");
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    let base: string;
    try {
      base = normalizeServer(server);
    } catch {
      setError("That server address does not look right. Example: 192.168.1.20");
      return;
    }
    setBusy(true);
    try {
      const status = await api<{ needs_setup: boolean }>("/auth/status", { server: base, token: null });
      if (status.needs_setup) {
        setError("The server has no accounts yet. The admin creates them first in the web dashboard.");
        return;
      }
      const s = await api<Session>("/auth/login", { server: base, token: null, body: { username, password } });
      const h = await probe(base);
      if (h) saveIdentity(h);
      setServer(base);
      onSignedIn(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login">
      <form className="login-card" onSubmit={submit}>
        <div className="brand login-brand">
          <Waveform size={22} weight="bold" />
          <span>DialTip</span>
          {version && <span className="app-version">v{version}</span>}
        </div>
        <h1>Sign in</h1>
        <p className="muted">Use the username and password your admin gave you.</p>
        <label className="field">
          <span>Username</span>
          <input autoFocus value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
        </label>
        <label className="field">
          <span>Password</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </label>
        <label className="field">
          <span>Server address</span>
          <div className="row">
            <input value={server} onChange={(e) => setServerInput(e.target.value)} placeholder="192.168.0.15" />
            <button type="button" className="ghost" disabled={!!finding} onClick={find}>
              <MagnifyingGlass size={15} /> {finding ?? "Find"}
            </button>
          </div>
          <small className="muted">The office PC that runs DialTip. Press Find to search the office network.</small>
        </label>
        {error && <p className="error" role="alert"><WarningCircle size={16} /> {error}</p>}
        <button className="primary block" disabled={busy || !username || !password}>
          <SignIn size={18} /> {busy ? "Signing in" : "Sign in"}
        </button>
      </form>
    </main>
  );
}
