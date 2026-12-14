import { redirect } from "next/navigation";
import { Heading, Text } from "@radix-ui/themes";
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
        <Wordmark />
        <Heading size="7" mt="7" mb="2" weight="medium">Set up DialTap</Heading>
        <Text as="p" size="2" color="gray" mb="6">Create the first admin account. You can add your sales reps after this.</Text>
        <SetupForm />
      </section>
      <AuthAside />
    </main>
  );
}
