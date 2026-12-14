import Link from "next/link";
import { notFound } from "next/navigation";
import { Flex, Heading, Text } from "@radix-ui/themes";
import { PageHeader } from "@/components/PageHeader";
import { Topbar } from "@/components/Topbar";
import { requireMe } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { AskProject, DeleteProject, DocumentTable, EditProject, UploadDocuments, type Doc } from "../ProjectsClient";

export const metadata = { title: "Project" };

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireMe();
  const isAdmin = me.role === "admin";
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await createClient();
  const [{ data: project }, { data: docs }, { count: leads }, { data: ready }] = await Promise.all([
    db.from("projects").select("id, name, description").eq("id", id).maybeSingle(),
    isAdmin
      ? db.from("project_documents").select("id, name, size_bytes, status, error, chunk_count, created_at").eq("project_id", id).order("created_at", { ascending: false })
      : Promise.resolve({ data: [] }),
    db.from("leads").select("id", { count: "exact", head: true }).eq("project_id", id),
    // Can anyone ask yet? match_chunks only searches ready documents; reps can't list documents, so ask the database.
    db.rpc("project_ready", { p_project: id }),
  ]);
  if (!project) notFound();
  const list = (docs ?? []) as Doc[];

  return (
    <>
      <Topbar crumb={`Projects / ${project.name}`} />
      <div className="content">
        <PageHeader
          title={project.name}
          sub={project.description || (isAdmin ? "Add a short description with Edit so reps know what this project is." : undefined)}
          actions={isAdmin ? <><EditProject project={project} /><DeleteProject id={project.id} name={project.name} docs={list.length} /></> : undefined}
        />
        <div className={isAdmin ? "grid-2" : undefined} style={isAdmin ? undefined : { maxWidth: 760 }}>
          {isAdmin && (
            <section className="panel">
              <div className="panel-head">
                <Heading as="h2" size="3" weight="medium">Documents</Heading>
                <Text size="1" color="gray" className="tabular">{list.length} file{list.length === 1 ? "" : "s"}</Text>
              </div>
              <div className="panel-body" style={{ paddingBottom: 6 }}><UploadDocuments projectId={project.id} /></div>
              <DocumentTable docs={list} />
            </section>
          )}
          <Flex direction="column" gap="5">
            <section className="panel">
              <div className="panel-head"><Heading as="h2" size="3" weight="medium">Ask this project</Heading></div>
              <div className="panel-body">
                <Text as="p" size="2" color="gray" mb="3">
                  Try the questions customers ask. Vani answers the same way during calls with leads linked to this project.
                </Text>
                <AskProject projectId={project.id} ready={!!ready} />
              </div>
            </section>
            <section className="panel">
              <div className="panel-head">
                <Heading as="h2" size="3" weight="medium">{isAdmin ? "Linked leads" : "Your leads in this project"}</Heading>
                {!!leads && <Link className="head-link" href={`/leads?project=${project.id}`}>View leads</Link>}
              </div>
              <div className="panel-body">
                <Text as="div" size="6" weight="medium" className="tabular">{leads ?? 0}</Text>
                <Text as="p" size="1" color="gray" mt="1">
                  {isAdmin ? "Link leads from the Leads page: select them and choose Set project, or pick a project when importing." : "Leads your admin linked to this project."}
                </Text>
              </div>
            </section>
          </Flex>
        </div>
      </div>
    </>
  );
}
