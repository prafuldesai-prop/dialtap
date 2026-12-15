import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthAside } from "@/components/AuthAside";
import { Wordmark } from "@/components/Wordmark";
import { createAdminClient } from "@/lib/supabase/server";
import { SetupForm } from "./SetupForm";

export const metadata = { title: "Set up" };

export default async function SetupPage() {
  const { count } = await createAdminClient().from("profiles").select("id", { count: "exact", head: true }).eq("role", "admin");
  if (count) redirect("/login");
  return (
    <main className="auth">
      <section className="auth-form">
        <div className="auth-top"><Link href="/" aria-label="DialTap home" style={{ display: "inline-flex", color: "inherit", textDecoration: "none" }}><Wordmark size={30} /></Link></div>
        <div className="auth-card">
          <h1 className="auth-title">Set up DialTap</h1>
          <p className="auth-sub">Create the first admin account. You can add your sales reps after this.</p>
          <SetupForm />
        </div>
        <p className="auth-foot">DialTap by Propelius Technologies</p>
      </section>
      <AuthAside />
    </main>
  );
}
