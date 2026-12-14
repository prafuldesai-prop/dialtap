import { useState } from "react";
import { SignIn, Waveform, WarningCircle } from "@phosphor-icons/react";
import { api, type Session, type User } from "../lib/api";
import { PORTAL, supabase } from "../lib/cloud";
import { useAppVersion } from "../lib/useAppVersion";

export function Login({ onSignedIn }: { onSignedIn: (s: Session) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const version = useAppVersion();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const { error: authError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (authError) {
        setError(authError.message === "Invalid login credentials" ? "That email and password don't match." : authError.message);
        return;
      }
      const user = await api<User>("/me");
      onSignedIn({ user });
    } catch (err) {
      await supabase.auth.signOut().catch(() => {});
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
          <span>DialTap</span>
          {version && <span className="app-version">v{version}</span>}
        </div>
        <h1>Sign in</h1>
        <p className="muted">Use the same email and password as the DialTap portal.</p>
        <label className="field">
          <span>Email</span>
          <input autoFocus type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
        </label>
        <label className="field">
          <span>Password</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </label>
        {error && <p className="error" role="alert"><WarningCircle size={16} /> {error}</p>}
        <button className="primary block" disabled={busy || !email || !password}>
          <SignIn size={18} /> {busy ? "Signing in" : "Sign in"}
        </button>
        <small className="muted login-foot">
          Forgot your password? Ask your admin to reset it in the DialTap portal ({PORTAL.replace(/^https?:\/\//, "")}).
        </small>
      </form>
    </main>
  );
}
