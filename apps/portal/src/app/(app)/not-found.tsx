import Link from "next/link";
import { Button, Text } from "@radix-ui/themes";
import { MagnifyingGlass } from "@phosphor-icons/react/dist/ssr";

export default function NotFound() {
  return (
    <div className="content">
      <section className="panel" style={{ maxWidth: 520, marginTop: 48 }}>
        <div className="empty" style={{ padding: 28 }}>
          <MagnifyingGlass size={26} />
          <Text size="4" weight="medium">Not found</Text>
          <Text size="2">This page doesn&apos;t exist, or it belongs to another rep&apos;s leads.</Text>
          <Button asChild variant="soft" mt="2"><Link href="/dashboard">Go to dashboard</Link></Button>
        </div>
      </section>
    </div>
  );
}
