/**
 * Find the DialTip server on the office network when its address changes (the office PC gets a
 * new Wi-Fi IP). Order: the PC's name (http://NAME:8000), then every address on this laptop's
 * local network (x.y.z.1-254, port 8000). A server counts only if its /health says
 * service "dialtip"; when we know its server_id, only that same server counts, so the rep's
 * sign-in stays valid.
 */
import { inTauri, invoke } from "./bridge";

const LS_IDENTITY = "dialtip.serverIdentity";
const PORT = 8000;

export interface Health { ok: boolean; service?: string; server_id?: string; hostname?: string }
export interface Identity { server_id: string; hostname: string | null }

export const loadIdentity = (): Identity | null => {
  try { return JSON.parse(localStorage.getItem(LS_IDENTITY) ?? "null"); } catch { return null; }
};
export const saveIdentity = (h: Health) => {
  if (h.server_id) localStorage.setItem(LS_IDENTITY, JSON.stringify({ server_id: h.server_id, hostname: h.hostname ?? null }));
};

export async function probe(base: string, timeoutMs = 1500): Promise<Health | null> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`${base}/health`, { signal: ctl.signal, cache: "no-store" });
    if (!r.ok) return null;
    const h: Health = await r.json();
    return h.ok && h.service === "dialtip" ? h : null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

const prefixOf = (ip: string) => {
  const m = ip.match(/^(\d+)\.(\d+)\.(\d+)\.\d+$/);
  return m ? `${m[1]}.${m[2]}.${m[3]}` : null;
};

export interface Found { server: string; health: Health }

/**
 * @param lastServer the address that stopped working (its network is searched too)
 * @param onProgress  "Trying OFFICE-PC" / "Searching 192.168.0.x (120/254)"
 */
export async function findServer(
  lastServer: string | null,
  onProgress?: (msg: string) => void,
  /** Only accept the server we know (automatic reconnect). Without a known identity: give up. */
  sameServerOnly = false,
): Promise<Found | null> {
  const id = loadIdentity();
  if (sameServerOnly && !id) return null;
  const matches = (h: Health | null) => !!h && (!id || h.server_id === id.server_id);

  // 1. by the PC's name: survives IP changes when the network resolves Windows names
  if (id?.hostname) {
    onProgress?.(`Trying ${id.hostname}`);
    const base = `http://${id.hostname}:${PORT}`;
    const h = await probe(base, 2500);
    if (matches(h)) return { server: base, health: h! };
  }

  // 2. scan this laptop's local network(s)
  const prefixes = new Set<string>();
  let mine: string[] = [];
  if (inTauri) {
    try { mine = await invoke<string[]>("local_ips"); } catch { /* fall through */ }
  }
  mine.map(prefixOf).forEach((p) => p && prefixes.add(p));
  if (lastServer) {
    const host = lastServer.replace(/^https?:\/\//, "").split(":")[0];
    const p = prefixOf(host);
    if (p) prefixes.add(p);
  }
  for (const prefix of prefixes) {
    const hosts = Array.from({ length: 254 }, (_, i) => `${prefix}.${i + 1}`).filter((h) => !mine.includes(h));
    let done = 0;
    let found: Found | null = null;
    const queue = [...hosts];
    const worker = async () => {
      while (queue.length && !found) {
        const host = queue.shift()!;
        const base = `http://${host}:${PORT}`;
        const h = await probe(base, 1200);
        done++;
        if (done % 16 === 0) onProgress?.(`Searching ${prefix}.x (${done}/${hosts.length})`);
        if (!found && matches(h)) found = { server: base, health: h! };
      }
    };
    await Promise.all(Array.from({ length: 48 }, worker));
    if (found) return found;
  }
  return null;
}
