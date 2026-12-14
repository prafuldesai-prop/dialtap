"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Flex, Select } from "@radix-ui/themes";

export function CallsFilter({ days, rep, reps }: { days: number; rep: string | null; reps: { id: string; name: string }[] }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const set = (k: string, v: string | null) => { const u = new URLSearchParams(sp); if (v) u.set(k, v); else u.delete(k); router.replace(`${path}?${u}`); };
  return (
    <Flex gap="2" mb="3">
      <Select.Root value={String(days)} onValueChange={(v) => set("days", v)}>
        <Select.Trigger aria-label="Period" />
        <Select.Content><Select.Item value="1">Today and yesterday</Select.Item><Select.Item value="7">Last 7 days</Select.Item><Select.Item value="30">Last 30 days</Select.Item></Select.Content>
      </Select.Root>
      {reps.length > 0 && (
        <Select.Root value={rep ?? "all"} onValueChange={(v) => set("rep", v === "all" ? null : v)}>
          <Select.Trigger aria-label="Rep" />
          <Select.Content><Select.Item value="all">All reps</Select.Item>{reps.map((r) => <Select.Item key={r.id} value={r.id}>{r.name}</Select.Item>)}</Select.Content>
        </Select.Root>
      )}
    </Flex>
  );
}
