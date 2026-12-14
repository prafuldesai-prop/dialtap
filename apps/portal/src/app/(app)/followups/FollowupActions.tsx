"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Flex, IconButton } from "@radix-ui/themes";
import { Check } from "@phosphor-icons/react";
import { setFollowup } from "../leads/actions";
import { Reschedule } from "../leads/[id]/LeadClient";

export function FollowupActions({ id }: { id: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const act = (change: Parameters<typeof setFollowup>[1]) => start(async () => { await setFollowup(id, change); router.refresh(); });
  return (
    <Flex gap="1" justify="end" aria-busy={pending}>
      <Reschedule onSave={(due, reason) => act({ due_at: due, reason })} />
      <IconButton size="1" variant="soft" aria-label="Mark done" onClick={() => act({ status: "done" })}><Check /></IconButton>
    </Flex>
  );
}
