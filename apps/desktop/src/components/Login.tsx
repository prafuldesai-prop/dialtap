import { useState } from "react";
import { ChatCircleText, PhoneCall, SignIn, Sparkle, WarningCircle, Waveform } from "@phosphor-icons/react";
import { api, type Session, type User } from "../lib/api";
import { supabase } from "../lib/cloud";
import { portalHost } from "../lib/portal";
import { Brand } from "./Header";

export function Login({ onSignedIn }: { onSignedIn: (s: Session) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      await supabase.auth.signOut({ scope: "local" }).catch(() => {});
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login">
      <section className="login-form">
        <form onSubmit={submit} noValidate>
          <Brand />
          <h1>Sign in to Vani</h1>
          <p className="sub">Use your DialTap portal email and password.</p>
          <label className="field">
            <span>Email</span>
            <input autoFocus type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
          </label>
          <label className="field">
            <span>Password</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          </label>
          {error && <p className="error" role="alert"><WarningCircle size={16} /> {error}</p>}
          <button className="btn primary lg" disabled={busy || !email || !password}>
            <SignIn size={18} /> {busy ? "Signing in" : "Sign in"}
          </button>
          <p className="login-foot">Forgot your password? Your admin can reset it in the portal at {portalHost}.</p>
        </form>
      </section>
      <aside className="login-side" aria-hidden>
        <Waveform className="wave-bg" size={420} weight="thin" />
        <h2>Your co-pilot for every sales call.</h2>
        <p>Vani notices when a call starts, writes down both sides and tells you what the customer needs next.</p>
        <ul className="login-steps">
          <li><span><PhoneCall size={16} /></span> Take the call on your phone or WhatsApp Desktop</li>
          <li><span><ChatCircleText size={16} /></span> Follow a live transcript of you and the customer</li>
          <li><span><Sparkle size={16} /></span> Get the next line, objections and buying signals as they happen</li>
        </ul>
      </aside>
    </main>
  );
}
