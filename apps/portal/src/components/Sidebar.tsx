"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Avatar, DropdownMenu, Flex, Text } from "@radix-ui/themes";
import {
  SquaresFour, AddressBook, UsersThree, Key, UserCircle, SignOut, CaretUpDown, CalendarCheck, PhoneCall, ArrowsClockwise, DownloadSimple, Books, HardDrives, Clock,
} from "@phosphor-icons/react";
import type { Role } from "@/lib/auth";
import { Wordmark } from "./Wordmark";
import { CommandPalette, SearchTrigger, type PaletteItem } from "./CommandPalette";

interface Item { href: string; label: string; icon: React.ReactNode; count?: number }

const ICON = { size: 18 } as const;

function items(role: Role, overdue: number): { group: string | null; items: Item[] }[] {
  const work: Item[] = [
    { href: "/dashboard", label: "Dashboard", icon: <SquaresFour {...ICON} /> },
    { href: "/leads", label: role === "admin" ? "Leads" : "My leads", icon: <AddressBook {...ICON} /> },
    { href: "/followups", label: "Follow-ups", icon: <CalendarCheck {...ICON} />, count: overdue },
    { href: "/calls", label: role === "admin" ? "Calls" : "My calls", icon: <PhoneCall {...ICON} /> },
    { href: "/projects", label: "Projects", icon: <Books {...ICON} /> },
    { href: "/download", label: "Desktop app", icon: <DownloadSimple {...ICON} /> },
  ];
  if (role === "rep") return [{ group: null, items: work }];
  return [
    { group: null, items: work },
    {
      group: "Administration",
      items: [
        { href: "/team", label: "Team", icon: <UsersThree {...ICON} /> },
        { href: "/settings/followup-rules", label: "Follow-up rules", icon: <ArrowsClockwise {...ICON} /> },
        { href: "/settings/calling-hours", label: "Calling hours", icon: <Clock {...ICON} /> },
        { href: "/settings/api-keys", label: "API keys", icon: <Key {...ICON} /> },
        { href: "/settings/storage", label: "Storage", icon: <HardDrives {...ICON} /> },
      ],
    },
  ];
}

export function Sidebar({ role, name, email, initials, signOut, overdue = 0 }: {
  role: Role; name: string; email: string; initials: string; signOut: () => Promise<void>; overdue?: number;
}) {
  const path = usePathname();
  const groups = items(role, overdue);
  const palette: PaletteItem[] = groups.flatMap((g) => g.items.map((it) => ({ href: it.href, label: it.label, group: g.group ?? "Go to", icon: it.icon })))
    .concat([
      { href: "/calls/log", label: "Log an unrecorded call", group: "Actions", icon: <PhoneCall {...ICON} /> },
      { href: "/account", label: "Account and password", group: "Account", icon: <UserCircle {...ICON} /> },
    ]);
  return (
    <aside className="sidebar">
      <Link href="/dashboard" className="sidebar-brand" aria-label="DialTap home"><Wordmark size={28} /></Link>
      <SearchTrigger />
      <CommandPalette items={palette} />
      <nav className="nav" aria-label="Main">
        {groups.map((g, i) => (
          <div key={i} style={{ display: "contents" }}>
            {g.group && <div className="nav-group">{g.group}</div>}
            {g.items.map((it) => (
              <Link key={it.href} href={it.href} aria-current={path === it.href || path.startsWith(it.href + "/") ? "page" : undefined}>
                {it.icon}{it.label}
                {!!it.count && <span className="nav-count" aria-label={`${it.count} overdue`}>{it.count > 99 ? "99+" : it.count}</span>}
              </Link>
            ))}
          </div>
        ))}
      </nav>
      <div className="sidebar-foot">
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            <button className="me">
              <Avatar size="2" radius="medium" fallback={initials} color="jade" variant="solid" />
              <Flex direction="column" style={{ minWidth: 0, flex: 1 }}>
                <Text size="2" weight="medium" truncate>{name}</Text>
                <Text size="1" color="gray" truncate>{role === "admin" ? "Admin" : "Sales rep"}</Text>
              </Flex>
              <CaretUpDown size={14} color="var(--gray-10)" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content side="top" align="start" style={{ minWidth: 220 }}>
            <DropdownMenu.Label>{email}</DropdownMenu.Label>
            <DropdownMenu.Item asChild><Link href="/account"><UserCircle size={16} /> Account and password</Link></DropdownMenu.Item>
            <DropdownMenu.Separator />
            <DropdownMenu.Item color="red" onSelect={() => { void signOut(); }}><SignOut size={16} /> Sign out</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </div>
    </aside>
  );
}
