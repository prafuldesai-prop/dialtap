/**
 * Updates from the DialTap portal (signed installers an admin published on the Download page). Checks when the app starts and every 30 minutes.
 * - Found within the first 2 minutes after start (nobody is on a call yet): installs right away.
 * - Found later: offers "Restart to update"; never during a call (the core refuses too).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { inTauri, invoke } from "./bridge";
import { accessToken } from "./cloud";

export interface UpdateInfo { current: string; version: string; notes: string | null }
export type UpdateState =
  | { kind: "none" }
  | { kind: "ready"; info: UpdateInfo }
  | { kind: "installing"; info: UpdateInfo }
  | { kind: "failed"; info: UpdateInfo; error: string };

const STARTED = Date.now();
const AUTO_WINDOW_MS = 2 * 60_000;
const EVERY_MS = 30 * 60_000;

export function useUpdates(server: string | null, busy: boolean) {
  const [state, setState] = useState<UpdateState>({ kind: "none" });
  const busyRef = useRef(busy);
  busyRef.current = busy;

  const install = useCallback(async (info: UpdateInfo) => {
    if (!server || busyRef.current) return;
    setState({ kind: "installing", info });
    try {
      await invoke("update_install", { server, token: await accessToken() }); // restarts the app on success
    } catch (e) {
      setState({ kind: "failed", info, error: String(e) });
    }
  }, [server]);

  useEffect(() => {
    if (!inTauri || !server) return;
    let stop = false;
    const check = async () => {
      try {
        const info = await invoke<UpdateInfo | null>("update_check", { server, token: await accessToken() });
        if (stop || !info) return;
        if (Date.now() - STARTED < AUTO_WINDOW_MS && !busyRef.current) void install(info);
        else setState((s) => (s.kind === "installing" ? s : { kind: "ready", info }));
      } catch {
        /* server unreachable or nothing published: try again later */
      }
    };
    void check();
    const t = setInterval(check, EVERY_MS);
    return () => { stop = true; clearInterval(t); };
  }, [server, install]);

  return { state, install, dismiss: () => setState({ kind: "none" }) };
}

export const appVersion = (): Promise<string | null> =>
  inTauri ? invoke<string>("app_version").catch(() => null) : Promise.resolve(null);
