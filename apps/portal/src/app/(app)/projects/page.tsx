import Link from "next/link";
import { Badge, Table, Text } from "@radix-ui/themes";
import { Books } from "@phosphor-icons/react/dist/ssr";
import { PageHeader } from "@/components/PageHeader";
import { Topbar } from "@/components/Topbar";
import { requireMe } from "@/lib/auth";
import { fmtDay } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { NewProject } from "./ProjectsClient";

export const metadata = { title: "Projects" };

interface Row {
  id: string; name: string; description: string; created_at: string;
  project_documents: { status: string; chunk_count: number }[];
  leads: { count: number }[];
}

export default async function ProjectsPage() {
  const me = await requireMe();
  const isAdmin = me.role === "admin";
  const db = await createClient();
  const { data } = await db
    .from("projects")
    .select("id, name, description, created_at, project_documents(status, chunk_count), leads(count)")
    .order("name");
  const rows = (data ?? []) as unknown as Row[];

  return (
    <>
      <Topbar crumb="Projects" />
      <div className="content">
        <PageHeader
          title="Projects"
          sub={isAdmin
            ? "Each project holds the documents Vani reads to answer questions about that product during calls."
            : "Ask a question about any product you sell. Answers come from the documents your admin uploaded."}
          actions={isAdmin ? <NewProject /> : undefined}
        />
        {!rows.length ? (
          <section className="panel"><div className="empty">
            <Books size={26} />
            <Text size="2">{isAdmin ? "No projects yet. Create one, then upload its brochures, price lists and FAQs." : "No projects yet. Your admin adds them."}</Text>
          </div></section>
        ) : (
          <section className="panel">
            <Table.Root size="2">
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeaderCell>Project</Table.ColumnHeaderCell>
                  {isAdmin && <Table.ColumnHeaderCell>Documents</Table.ColumnHeaderCell>}
                  {isAdmin && <Table.ColumnHeaderCell>Passages</Table.ColumnHeaderCell>}
                  <Table.ColumnHeaderCell>Leads</Table.ColumnHeaderCell>
                  <Table.ColumnHeaderCell>Created</Table.ColumnHeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {rows.map((p) => {
                  const docs = p.project_documents ?? [];
                  const ready = docs.filter((d) => d.status === "ready").length;
                  const busy = docs.some((d) => d.status === "pending" || d.status === "processing");
                  const failed = docs.some((d) => d.status === "failed");
                  return (
                    <Table.Row key={p.id} align="center">
                      <Table.Cell>
                        <Link href={`/projects/${p.id}`} className="row-link">
                          <Text as="div" size="2" weight="medium">{p.name}</Text>
                          {p.description && <Text as="div" size="1" color="gray" truncate style={{ maxWidth: 520 }}>{p.description}</Text>}
                        </Link>
                      </Table.Cell>
                      {isAdmin && (
                        <Table.Cell>
                          <Text size="2" className="tabular">{ready} of {docs.length} ready</Text>{" "}
                          {busy && <Badge color="amber" variant="soft">Reading</Badge>}
                          {failed && <Badge color="red" variant="soft">Needs attention</Badge>}
                        </Table.Cell>
                      )}
                      {isAdmin && <Table.Cell><Text size="2" className="tabular">{docs.reduce((n, d) => n + (d.chunk_count ?? 0), 0)}</Text></Table.Cell>}
                      <Table.Cell><Text size="2" className="tabular">{p.leads?.[0]?.count ?? 0}</Text></Table.Cell>
                      <Table.Cell><Text size="2" color="gray">{fmtDay(p.created_at)}</Text></Table.Cell>
                    </Table.Row>
                  );
                })}
              </Table.Body>
            </Table.Root>
          </section>
        )}
      </div>
    </>
  );
}
