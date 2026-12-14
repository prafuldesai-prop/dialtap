import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Text pieces stored per document. About 1200 characters each, overlapping by about 200. */
const CHUNK = 1200;
const OVERLAP = 200;
const BATCH = 24; // the embed function takes at most 24 texts per call

export interface Passage {
  id: number;
  document_id: string;
  document_name: string;
  ordinal: number;
  content: string;
  similarity: number;
}

/** Turns texts into 384-number vectors with Supabase's built-in gte-small model (the `embed` edge function). */
export async function embed(texts: string[], accessToken: string): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += BATCH) {
    const r = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/embed`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
        apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      },
      body: JSON.stringify({ input: texts.slice(i, i + BATCH) }),
    });
    if (r.status === 404) throw new Error("The search engine isn't set up yet (the embed function is not deployed).");
    if (!r.ok) throw new Error(`The search engine answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const { embeddings } = (await r.json()) as { embeddings: number[][] };
    out.push(...embeddings);
  }
  return out;
}

/** Splits text into overlapping pieces, preferring paragraph and sentence ends. */
export function chunkText(raw: string): string[] {
  const text = raw.replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) return [];
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + CHUNK, text.length);
    if (end < text.length) {
      const window = text.slice(start + CHUNK / 2, end);
      const para = window.lastIndexOf("\n\n");
      const sentence = Math.max(window.lastIndexOf(". "), window.lastIndexOf("? "), window.lastIndexOf("! "), window.lastIndexOf("\n"));
      const cut = para >= 0 ? para : sentence;
      if (cut >= 0) end = start + CHUNK / 2 + cut + 1;
    }
    const piece = text.slice(start, end).trim();
    if (piece.length > 20) chunks.push(piece);
    if (end >= text.length) break;
    start = Math.max(end - OVERLAP, start + 1);
    // start the overlap on a word boundary
    const space = text.indexOf(" ", start);
    if (space > 0 && space < end) start = space + 1;
  }
  return chunks;
}

/** Pulls plain text out of a PDF, Word or text file. */
export async function extractText(bytes: Uint8Array, name: string): Promise<string> {
  const ext = name.toLowerCase().split(".").pop();
  if (ext === "pdf") {
    const { extractText: pdfText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(bytes);
    const { text } = await pdfText(pdf, { mergePages: false });
    return (text as string[]).join("\n\n");
  }
  if (ext === "docx") {
    const mammoth = await import("mammoth");
    const { value } = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
    return value;
  }
  return new TextDecoder("utf-8").decode(bytes);
}

/** The passages of a project's documents closest to the question. Works for any signed-in user. */
export async function searchProject(db: SupabaseClient, accessToken: string, projectId: string, question: string, count = 6): Promise<Passage[]> {
  const [vector] = await embed([question], accessToken);
  const { data, error } = await db.rpc("match_chunks", {
    p_project: projectId,
    p_embedding: JSON.stringify(vector),
    p_count: count,
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as Passage[];
}

/**
 * Reads a stored document, splits it, embeds the pieces and saves them.
 * Runs with the service role; the caller must have checked the user is an admin.
 */
export async function processDocument(admin: SupabaseClient, documentId: string, accessToken: string): Promise<void> {
  const { data: doc } = await admin.from("project_documents").select("id, project_id, name, storage_path").eq("id", documentId).maybeSingle();
  if (!doc) return;
  const fail = (msg: string) => admin.from("project_documents").update({ status: "failed", error: msg.slice(0, 500), chunk_count: 0 }).eq("id", documentId);
  try {
    const { data: file, error: dl } = await admin.storage.from("documents").download(doc.storage_path);
    if (dl || !file) throw new Error("The file is missing from storage.");
    const text = await extractText(new Uint8Array(await file.arrayBuffer()), doc.name);
    const chunks = chunkText(text);
    if (!chunks.length) throw new Error("No text found. Scanned PDFs (pictures of pages) can't be read yet.");
    if (chunks.length > 2000) throw new Error("This document is too long (over about 2 million characters). Split it into parts.");
    const vectors = await embed(chunks, accessToken);
    await admin.from("document_chunks").delete().eq("document_id", documentId);
    for (let i = 0; i < chunks.length; i += 200) {
      const rows = chunks.slice(i, i + 200).map((content, j) => ({
        document_id: documentId, project_id: doc.project_id, ordinal: i + j, content, embedding: JSON.stringify(vectors[i + j]),
      }));
      const { error } = await admin.from("document_chunks").insert(rows);
      if (error) throw new Error(error.message);
    }
    await admin.from("project_documents").update({ status: "ready", error: null, chunk_count: chunks.length }).eq("id", documentId);
  } catch (e) {
    await fail(e instanceof Error ? e.message : "Processing failed.");
  }
}
