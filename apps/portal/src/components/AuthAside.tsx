import { ArrowsClockwise, Sparkle, Waveform } from "@phosphor-icons/react/dist/ssr";

const POINTS = [
  { icon: <Waveform size={18} />, title: "Both sides of every call", body: "Your rep and the customer, recorded and transcribed separately." },
  { icon: <Sparkle size={18} />, title: "Vani reads the call live", body: "Mood, buying signals and objections, with the next line ready." },
  { icon: <ArrowsClockwise size={18} />, title: "Follow-ups that don't slip", body: "Every call ends with a next step and a due time." },
];

export function AuthAside() {
  return (
    <aside className="auth-side">
      <div className="auth-side-inner">
        <h2 className="auth-side-title">The calling workspace for your sales team.</h2>
        <ul className="auth-points">
          {POINTS.map((p) => (
            <li key={p.title}>
              <span className="auth-point-icon" aria-hidden>{p.icon}</span>
              <span>
                <b>{p.title}</b>
                <span>{p.body}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}
