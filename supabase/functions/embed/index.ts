// Turns text into 384-number vectors with Supabase's built-in gte-small model.
// Only signed-in DialTap users may call it: the caller's session token is checked here
// (gateway JWT checking is off because the project uses the newer API keys).
import { createClient } from "jsr:@supabase/supabase-js@2";

const session = new Supabase.ai.Session("gte-small");
const MAX_ITEMS = 24;
const MAX_CHARS = 4000;

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return Response.json({ error: "Sign in required" }, { status: 401 });
  const auth = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!);
  const { data, error } = await auth.auth.getUser(token);
  if (error || !data.user) return Response.json({ error: "Sign in required" }, { status: 401 });

  let input: unknown;
  try { input = (await req.json()).input; } catch { return Response.json({ error: "Send {input: string[]}" }, { status: 400 }); }
  if (!Array.isArray(input) || !input.length || input.length > MAX_ITEMS || input.some((t) => typeof t !== "string")) {
    return Response.json({ error: `Send 1-${MAX_ITEMS} strings in input` }, { status: 400 });
  }
  const embeddings: number[][] = [];
  for (const text of input as string[]) {
    const v = await session.run(text.slice(0, MAX_CHARS), { mean_pool: true, normalize: true });
    embeddings.push(Array.from(v as ArrayLike<number>));
  }
  return Response.json({ embeddings });
});
