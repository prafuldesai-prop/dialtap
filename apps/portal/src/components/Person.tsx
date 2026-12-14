import { Avatar, Text } from "@radix-ui/themes";

const initialsOf = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase() || "?";

/** A name with a small square initials avatar, for owners, reps and leads in tables. */
export function Person({ name, sub, muted }: { name: string; sub?: string | null; muted?: boolean }) {
  return (
    <span className="person">
      <Avatar size="1" radius="medium" variant="soft" color="gray" fallback={initialsOf(name)} aria-hidden />
      <span style={{ minWidth: 0 }}>
        <Text as="div" size="2" color={muted ? "gray" : undefined} truncate>{name}</Text>
        {sub && <Text as="div" size="1" color="gray" truncate>{sub}</Text>}
      </span>
    </span>
  );
}
