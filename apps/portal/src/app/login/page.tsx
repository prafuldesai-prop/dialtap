import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthAside } from "@/components/AuthAside";
import { Wordmark } from "@/components/Wordmark";
import { createAdminClient } from "@/lib/supabase/server";
import { getMe } from "@/lib/auth";
import { LoginForm } from "./LoginForm";

export const metadata = { title: "Sign in" };

export default async function LoginPage() {
  if (await getMe()) redirect("/dashboard");
  // Brand-new installation: no admin yet, so set one up first.
  const { count } = await createAdminClient().from("profiles").select("id", { count: "exact", head: true }).eq("role", "admin");
  if (!count) redirect("/setup");
  return (
    <main className="auth">
      <section className="auth-form">
        <div className="auth-top"><Link href="/" aria-label="DialTap home" style={{ display: "inline-flex", color: "inherit", textDecoration: "none" }}><Wordmark size={30} /></Link></div>
        <div className="auth-card">
          <h1 className="auth-title">Sign in to DialTap</h1>
          <p className="auth-sub">Use the work email your admin set up for you.</p>
          <LoginForm />
          <p className="auth-help">Forgot your password, or don&apos;t have an account? Your admin can reset or create it from Team.</p>
        </div>
        <p className="auth-foot">DialTap by Propelius Technologies</p>
      </section>
      <AuthAside />
    </main>
  );
}
