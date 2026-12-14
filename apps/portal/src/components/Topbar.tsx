import { Text } from "@radix-ui/themes";

export function Topbar({ crumb, right }: { crumb: string; right?: React.ReactNode }) {
  return (
    <header className="topbar">
      <Text size="2" color="gray">{crumb}</Text>
      {right}
    </header>
  );
}
