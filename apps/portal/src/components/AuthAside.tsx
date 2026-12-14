import { Heading, Text } from "@radix-ui/themes";

export function AuthAside() {
  return (
    <aside className="auth-side" aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="mark-bg" src="/mark.svg" alt="" />
      <Heading size="7" weight="medium" style={{ maxWidth: 440, letterSpacing: "-0.6px", lineHeight: 1.2 }}>
        Every call, heard on both sides. Vani keeps the next line ready.
      </Heading>
      <Text as="p" size="3" mt="3" style={{ maxWidth: 420, color: "#bfe3cf" }}>
        Leads, follow-ups and project knowledge in one place for your sales team.
      </Text>
    </aside>
  );
}
