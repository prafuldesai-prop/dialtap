import { inTauri } from "./bridge";

/** Windows notification (desktop app); silently does nothing in the browser preview. */
export async function notify(title: string, body: string): Promise<void> {
  if (!inTauri) return;
  try {
    const n = await import("@tauri-apps/plugin-notification");
    let ok = await n.isPermissionGranted();
    if (!ok) ok = (await n.requestPermission()) === "granted";
    if (ok) n.sendNotification({ title, body });
  } catch {
    /* notifications unavailable: the in-app list still shows the reminder */
  }
}
