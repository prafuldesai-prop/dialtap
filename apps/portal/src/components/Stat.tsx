import { Text } from "@radix-ui/themes";

export function Stat({ label, value, note, tone }: { label: string; value: React.ReactNode; note?: string; tone?: "red" | "jade" }) {
  return (
    <div className="stat">
      <Text as="div" size="2" color="gray">{label}</Text>
      <div className="stat-value" style={tone ? { color: `var(--${tone}-11)` } : undefined}>{value}</div>
      {note && <Text as="div" size="1" color="gray">{note}</Text>}
    </div>
  );
}
