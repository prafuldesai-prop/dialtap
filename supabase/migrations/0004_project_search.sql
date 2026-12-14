-- Project knowledge search. Chunks stay admin-only to read directly; signed-in users (reps, and Vani
-- in the desktop app) get the closest passages for one project through this function.
create or replace function public.match_chunks(
  p_project uuid,
  p_embedding extensions.vector(384),
  p_count int default 6,
  p_min_similarity float default 0.25
) returns table (id bigint, document_id uuid, document_name text, ordinal int, content text, similarity float)
language sql stable security definer set search_path = public, extensions as $$
  select c.id, c.document_id, d.name, c.ordinal, c.content, 1 - (c.embedding <=> p_embedding) as similarity
  from public.document_chunks c
  join public.project_documents d on d.id = c.document_id
  where auth.uid() is not null
    and c.project_id = p_project
    and d.status = 'ready'
    and c.embedding is not null
    and 1 - (c.embedding <=> p_embedding) >= p_min_similarity
  order by c.embedding <=> p_embedding
  limit least(greatest(p_count, 1), 20);
$$;
revoke execute on function public.match_chunks(uuid, extensions.vector, int, float) from public, anon;
grant execute on function public.match_chunks(uuid, extensions.vector, int, float) to authenticated;

create index if not exists leads_project on public.leads (project_id);
create index if not exists document_chunks_document on public.document_chunks (document_id);
