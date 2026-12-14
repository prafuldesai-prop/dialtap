import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowSquareOut, CheckCircle, Desktop, Moon, PhoneIncoming, SignOut, Sun, Waveform, WarningCircle } from "@phosphor-icons/react";
import { useAppVersion } from "../lib/useAppVersion";
import { openPortal } from "../lib/portal";
import type { ThemePref } from "../lib/useTheme";

export type HeaderState =
  | { kind: "ready"; phone: string | null }
  | { kind: "not_ready"; problems: number }
  | { kind: "checking" }
  | { kind: "detected"; label: string | null }
  | { kind: "in_call" };

interface Props {
  state: HeaderState;
  userName: string;
  theme: ThemePref;
  onTheme: (t: ThemePref) => void;
  onSignOut: (() => void) | null;
}

export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export function Brand() {
  return (
    <div className="brand">
      <span className="mark" aria-hidden><Waveform size={16} weight="bold" /></span>
      <span className="wordmark">Vani</span>
      <span className="byline">by DialTap</span>
    </div>
  );
}

export function Header({ state, userName, theme, onTheme, onSignOut }: Props) {
  const version = useAppVersion();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", close);
    return () => { window.removeEventListener("mousedown", close); window.removeEventListener("keydown", close); };
  }, [open]);

  return (
    <header className="header">
      <Brand />
      <div className="header-mid" aria-live="polite"><StateChip state={state} /></div>
      <div className="header-end">
        <button className="btn ghost sm" onClick={() => openPortal("/dashboard")}>
          Portal <ArrowSquareOut size={14} />
        </button>
        <div className="menu-wrap" ref={wrap}>
          <button className="menu-trigger" aria-haspopup="menu" aria-expanded={open} aria-label="Account and settings" onClick={() => setOpen((o) => !o)}>
            <span className="avatar">{initials(userName)}</span>
          </button>
          <AnimatePresence>
            {open && (
              <motion.div className="menu" role="menu" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.14 }}>
                <div className="menu-head">
                  <strong className="truncate">{userName}</strong>
                  <span className="small muted">Vani {version ? `${version}` : "preview"}</span>
                </div>
                <div className="menu-label">Appearance</div>
                {([["system", "Match Windows", Desktop], ["light", "Light", Sun], ["dark", "Dark", Moon]] as const).map(([k, l, Icon]) => (
                  <button key={k} role="menuitemradio" aria-checked={theme === k} className="menu-item" onClick={() => onTheme(k)}>
                    <Icon size={16} /> {l} {theme === k && <CheckCircle size={15} weight="fill" className="tick" />}
                  </button>
                ))}
                <div className="menu-sep" />
                <button role="menuitem" className="menu-item" onClick={() => { setOpen(false); openPortal("/account"); }}>
                  <ArrowSquareOut size={16} /> Account in the portal
                </button>
                {onSignOut && (
                  <button role="menuitem" className="menu-item" onClick={() => { setOpen(false); onSignOut(); }}>
                    <SignOut size={16} /> Sign out
                  </button>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </header>
  );
}

function StateChip({ state }: { state: HeaderState }) {
  switch (state.kind) {
    case "ready":
      return <span className="state-chip"><CheckCircle size={15} weight="fill" /> Ready for calls</span>;
    case "not_ready":
      return <span className="state-chip warn"><WarningCircle size={15} weight="fill" /> Not ready: {state.problems} to fix</span>;
    case "checking":
      return <span className="state-chip"><Waveform size={15} /> Listening for calls</span>;
    case "detected":
      return <span className="state-chip"><PhoneIncoming size={15} weight="fill" /> {state.label ?? "Call"} detected</span>;
    case "in_call":
      return null;
  }
}
