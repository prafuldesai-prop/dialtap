import { redirect } from "next/navigation";
import { Heading, Text } from "@radix-ui/themes";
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
        <Wordmark />
        <Heading size="7" mt="7" mb="2" weight="medium">Sign in</Heading>
        <Text as="p" size="2" color="gray" mb="6">Your admin creates accounts. Ask them if you don&apos;t have one.</Text>
        <LoginForm />
      </section>
      <AuthAside />
    </main>
  );
}
