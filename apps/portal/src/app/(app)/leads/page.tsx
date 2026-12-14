import { Badge, Table, Text } from "@radix-ui/themes";
import { AddressBook } from "@phosphor-icons/react/dist/ssr";
import { PageHeader } from "@/components/PageHeader";
import { Topbar } from "@/components/Topbar";
import { displayName, requireMe } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { fmtWhen, LEAD_STATUS } from "@/lib/format";

export const metadata = { title: "Leads" };

export default async function LeadsPage() {
  const me = await requireMe();
  const db = await createClient();
  const { data: leads } = await db
    .from("leads")
    .select("id, name, company, phone, status, last_contact_at, owner:profiles(full_name, email)")
    .order("updated_at", { ascending: false })
    .limit(200);
  const isAdmin = me.role === "admin";
  type Owner = { full_name: string; email: string } | null;
  const owner = (o: unknown) => (Array.isArray(o) ? o[0] : o) as Owner;

  return (
    <>
      <Topbar crumb={isAdmin ? "Leads" : "My leads"} />
      <div className="content">
        <PageHeader title={isAdmin ? "Leads" : "My leads"} sub={isAdmin ? "Every lead, with who owns it." : "Leads assigned to you."} />
        <section className="panel">
          {!leads?.length ? (
            <div className="empty">
              <AddressBook size={26} />
              <Text size="2">{isAdmin ? "No leads yet. Lead import and assignment arrive in the next phase." : "No leads assigned to you yet."}</Text>
            </div>
          ) : (
            <Table.Root size="2">
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeaderCell>Lead</Table.ColumnHeaderCell>
                  <Table.ColumnHeaderCell>Phone</Table.ColumnHeaderCell>
                  <Table.ColumnHeaderCell>Status</Table.ColumnHeaderCell>
                  {isAdmin && <Table.ColumnHeaderCell>Owner</Table.ColumnHeaderCell>}
                  <Table.ColumnHeaderCell>Last contact</Table.ColumnHeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {leads.map((l) => {
                  const s = LEAD_STATUS[l.status] ?? { label: l.status, color: "gray" as const };
                  const o = owner(l.owner);
                  return (
                    <Table.Row key={l.id}>
                      <Table.RowHeaderCell><Text weight="medium">{l.name}</Text>{l.company && <Text as="div" size="1" color="gray">{l.company}</Text>}</Table.RowHeaderCell>
                      <Table.Cell><Text className="tabular">{l.phone ?? "-"}</Text></Table.Cell>
                      <Table.Cell><Badge color={s.color} variant="soft">{s.label}</Badge></Table.Cell>
                      {isAdmin && <Table.Cell>{o ? displayName(o) : <Text color="gray">Unassigned</Text>}</Table.Cell>}
                      <Table.Cell><Text color="gray">{fmtWhen(l.last_contact_at)}</Text></Table.Cell>
                    </Table.Row>
                  );
                })}
              </Table.Body>
            </Table.Root>
          )}
        </section>
      </div>
    </>
  );
}
