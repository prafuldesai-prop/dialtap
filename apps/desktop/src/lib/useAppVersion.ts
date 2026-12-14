import { useEffect, useState } from "react";
import { appVersion } from "./useUpdates";

/** This app's version ("0.2.4"), or null outside the desktop app. */
export function useAppVersion(): string | null {
  const [v, setV] = useState<string | null>(null);
  useEffect(() => { appVersion().then(setV); }, []);
  return v;
}
