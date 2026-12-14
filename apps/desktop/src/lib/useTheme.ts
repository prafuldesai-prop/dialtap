import { useEffect, useState } from "react";

export type ThemePref = "system" | "light" | "dark";
const KEY = "vani.theme";

/** Light / dark, following Windows unless the rep picks one. Sets data-theme on <html>. */
export function useTheme() {
  const [pref, setPref] = useState<ThemePref>(() => (localStorage.getItem(KEY) as ThemePref | null) ?? "system");

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = pref === "dark" || (pref === "system" && mq.matches);
      document.documentElement.dataset.theme = dark ? "dark" : "light";
    };
    apply();
    try { localStorage.setItem(KEY, pref); } catch { /* storage unavailable */ }
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [pref]);

  return [pref, setPref] as const;
}
