/**
 * "Ready for calls": checks every 15 s while no call is being captured.
 * At start, opens Phone Link once if it is not running, and notifies the rep once if not ready.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { inTauri, invoke, SIM } from "./bridge";
import { notify } from "./notify";

export interface ReadyCheck { id: string; ok: boolean; label: string; fix: string | null; action: "bluetooth_settings" | "open_phone_link" | null }
export interface Readiness { ready: boolean; phone: string | null; checks: ReadyCheck[] }

const EVERY_MS = 15_000;

export function useReadiness(active: boolean, busy: boolean) {
  const [state, setState] = useState<Readiness | null>(null);
  const opened = useRef(false);
  const warned = useRef(false);
  const busyRef = useRef(busy);
  busyRef.current = busy;

  const refresh = useCallback(async () => {
    if ((!inTauri && !SIM) || busyRef.current) return;
    try {
      const r = await invoke<Readiness>("call_readiness");
      setState(r);
      const pl = r.checks.find((c) => c.id === "phone_link");
      if (pl && !pl.ok && !opened.current) {
        opened.current = true;
        invoke("open_fix", { what: "open_phone_link" }).catch(() => {});
      }
      if (!r.ready && !warned.current) {
        warned.current = true;
        const first = r.checks.find((c) => !c.ok);
        notify("Not ready for calls", first ? `${first.label}: ${first.fix ?? ""}` : "Open Vani to see what to fix.");
      }
    } catch {
      /* keep the last state */
    }
  }, []);

  useEffect(() => {
    if (!active || (!inTauri && !SIM)) return;
    void refresh();
    const t = setInterval(refresh, EVERY_MS);
    return () => clearInterval(t);
  }, [active, refresh]);

  const fix = useCallback((action: string) => {
    invoke("open_fix", { what: action }).catch(() => {});
    setTimeout(refresh, 5000);
  }, [refresh]);

  return { readiness: state, refresh, fix };
}
