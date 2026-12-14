import { Flex, Heading, Text } from "@radix-ui/themes";

export function PageHeader({ title, sub, actions }: { title: string; sub?: string; actions?: React.ReactNode }) {
  return (
    <Flex align="end" justify="between" gap="4" mb="5" wrap="wrap">
      <div>
        <Heading as="h1" size="6" weight="medium" style={{ letterSpacing: "-0.4px" }}>{title}</Heading>
        {sub && <Text as="p" size="2" color="gray" mt="1">{sub}</Text>}
      </div>
      {actions && <Flex gap="2">{actions}</Flex>}
    </Flex>
  );
}
