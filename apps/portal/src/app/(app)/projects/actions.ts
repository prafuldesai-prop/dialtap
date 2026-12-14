"use server";
import Anthropic from "@anthropic-ai/sdk";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin, requireMe } from "@/lib/auth";
import type { FormState } from "@/lib/form";
import { searchProject, type Passage } from "@/lib/knowledge";
import { createAdminClient, createClient } from "@/lib/supabase/server";

const MAX_FILE = 20 * 1024 * 1024;
const ALLOWED = /\.(pdf|docx|txt|md)$/i;

const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").slice(0, 48);

export async function createProject(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireAdmin();
  const name = String(form.get("name") ?? "").trim();
  const description = String(form.get("description") ?? "").trim();
  if (name.length < 2) return { error: "Give the project a name." };
  if (name.length > 80) return { error: "Keep the name under 80 characters." };
  const db = await createClient();
  const base = slugify(name) || "project";
  let slug = base;
  for (let n = 2; ; n++) {
    const { count } = await db.from("projects").select("id", { count: "exact", head: true }).eq("slug", slug);
    if (!count) break;
    slug = `${base}-${n}`;
  }
  const { data, error } = await db.from("projects").insert({ name, slug, description, created_by: me.id }).select("id").single();
  if (error) return { error: error.message };
  revalidatePath("/projects");
  redirect(`/projects/${data.id}`);
}

export async function updateProject(_: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const id = String(form.get("id") ?? "");
  const name = String(form.get("name") ?? "").trim();
  const description = String(form.get("description") ?? "").trim();
  if (name.length < 2) return { error: "Give the project a name." };
  const { error } = await (await createClient()).from("projects").update({ name, description }).eq("id", id);
  if (error) return { error: error.message };
  revalidatePath(`/projects/${id}`);
  revalidatePath("/projects");
  return { ok: "Saved." };
}

export async function deleteProject(id: string): Promise<{ error?: string }> {
  await requireAdmin();
  const db = await createClient();
  const { data: docs } = await db.from("project_documents").select("storage_path").eq("project_id", id);
  if (docs?.length) await createAdminClient().storage.from("documents").remove(docs.map((d) => d.storage_path));
  // documents and their pieces go with the project; leads stay and lose the link
  const { error } = await db.from("projects").delete().eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/projects");
  revalidatePath("/leads");
  redirect("/projects");
}

/** Step 1 of an upload: checks the file and returns a one-time upload URL for the browser. */
export async function prepareDocument(projectId: string, fileName: string, size: number): Promise<{ error?: string; path?: string; token?: string }> {
  await requireAdmin();
  if (!ALLOWED.test(fileName)) return { error: `${fileName}: only PDF, Word (.docx), .txt and .md files can be read.` };
  if (size > MAX_FILE) return { error: `${fileName} is over 20 MB.` };
  if (size === 0) return { error: `${fileName} is empty.` };
  const safe = fileName.replace(/[^\w.\-]+/g, "_");
  const path = `${projectId}/${crypto.randomUUID()}/${safe}`;
  const { data, error } = await createAdminClient().storage.from("documents").createSignedUploadUrl(path);
  if (error || !data) return { error: error?.message ?? "Couldn't start the upload." };
  return { path, token: data.token };
}

/** Step 2: records the uploaded file. The browser then asks the server to process it. */
export async function registerDocument(input: { projectId: string; path: string; name: string; size: number; mime: string }): Promise<{ error?: string; id?: string }> {
  const me = await requireAdmin();
  if (!input.path.startsWith(`${input.projectId}/`)) return { error: "Upload details don't match the project." };
  const { data, error } = await (await createClient()).from("project_documents").insert({
    project_id: input.projectId, name: input.name, storage_path: input.path,
    mime_type: input.mime || null, size_bytes: input.size, uploaded_by: me.id,
  }).select("id").single();
  if (error) return { error: error.message };
  return { id: data.id };
}

export async function deleteDocument(id: string): Promise<{ error?: string }> {
  await requireAdmin();
  const db = await createClient();
  const { data } = await db.from("project_documents").select("project_id, storage_path").eq("id", id).maybeSingle();
  if (!data) return { error: "Not found." };
  await createAdminClient().storage.from("documents").remove([data.storage_path]);
  const { error } = await db.from("project_documents").delete().eq("id", id);
  if (error) return { error: error.message };
  revalidatePath(`/projects/${data.project_id}`);
  return {};
}

export interface AskResult { error?: string; answer?: string; note?: string; passages?: Passage[] }

const SYSTEM = `You answer questions for a sales rep about one product or project, using only the numbered passages from its documents.
Answer in two to five short sentences the rep could say on a call. Cite passages like [1] or [2].
If the passages don't cover the question, say so plainly and don't guess.`;

/** Finds the most relevant passages and, when an Anthropic key is set, has Claude answer from them. */
export async function askProject(projectId: string, question: string): Promise<AskResult> {
  const me = await requireMe();
  question = question.trim();
  if (question.length < 3) return { error: "Type a question." };
  if (question.length > 500) return { error: "Keep the question under 500 characters." };
  const db = await createClient();
  const { data: session } = await db.auth.getSession();
  const token = session.session?.access_token;
  if (!token) return { error: "Sign in again." };

  let passages: Passage[];
  try {
    passages = await searchProject(db, token, projectId, question);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Search failed." };
  }
  if (!passages.length) return { passages, note: "Nothing in this project's documents matches that question." };

  const { data: key } = await createAdminClient().rpc("get_api_key", { p_provider: "anthropic" });
  if (!key) {
    const how = me.role === "admin" ? "Add an Anthropic key in Settings, API keys, to get a written answer." : "Written answers start once your admin adds an Anthropic key.";
    return { passages, note: `${how} Here are the closest passages.` };
  }

  const { data: project } = await db.from("projects").select("name").eq("id", projectId).single();
  const context = passages.map((p, i) => `[${i + 1}] (${p.document_name})\n${p.content}`).join("\n\n");
  try {
    const client = new Anthropic({ apiKey: key as string });
    const msg = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      output_config: { effort: "low" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      messages: [{ role: "user", content: `Project: ${project?.name ?? ""}\n\nPassages:\n${context}\n\nQuestion: ${question}` }],
    });
    if (msg.stop_reason === "refusal") return { passages, note: "Claude declined to answer this one. Here are the closest passages." };
    const answer = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("").trim();
    return { passages, answer: answer || undefined };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return { passages, note: "The saved Anthropic key was rejected. Update it in Settings, API keys." };
    if (e instanceof Anthropic.RateLimitError) return { passages, note: "Anthropic is rate limiting right now. Here are the closest passages." };
    if (e instanceof Anthropic.APIError) return { passages, note: `Anthropic answered ${e.status}. Here are the closest passages.` };
    return { passages, note: "Couldn't reach Anthropic. Here are the closest passages." };
  }
}
