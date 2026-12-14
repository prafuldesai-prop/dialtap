-- Whether a project has at least one document ready to search. Any signed-in user may ask.
create function public.project_ready(p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from public.project_documents where project_id = p_project and status = 'ready'
  );
$$;
revoke execute on function public.project_ready(uuid) from public, anon;
grant execute on function public.project_ready(uuid) to authenticated;
