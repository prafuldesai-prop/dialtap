import { after, NextResponse } from "next/server";
import { getMe } from "@/lib/auth";
import { processDocument } from "@/lib/knowledge";
import { createAdminClient, createClient } from "@/lib/supabase/server";

export const maxDuration = 300;

/** Starts reading a project document into searchable pieces. Admins only. Answers at once; the work runs after. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await getMe();
  if (!me || !me.active || me.role !== "admin") return NextResponse.json({ error: "Admins only." }, { status: 403 });
  const { id } = await params;
  const { data: session } = await (await createClient()).auth.getSession();
  const token = session.session?.access_token;
  if (!token) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const admin = createAdminClient();
  const { data, error } = await admin.from("project_documents").update({ status: "processing", error: null }).eq("id", id).select("id").maybeSingle();
  if (error || !data) return NextResponse.json({ error: error?.message ?? "Not found." }, { status: 404 });
  after(() => processDocument(admin, id, token));
  return NextResponse.json({ ok: true });
}
