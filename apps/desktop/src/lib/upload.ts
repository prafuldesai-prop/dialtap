import { api } from "./api";

/** Uploads a call recording to the private recordings store. Returns its path, for the call record. */
export async function uploadRecording(blob: Blob): Promise<{ path: string; bytes: number }> {
  const u = await api<{ path: string; signed_url: string }>("/recordings/upload-url", { body: { bytes: blob.size } });
  const r = await fetch(u.signed_url, { method: "PUT", headers: { "Content-Type": "audio/ogg", "x-upsert": "false" }, body: blob });
  if (!r.ok) throw new Error(`upload failed (${r.status})`);
  return { path: u.path, bytes: blob.size };
}
