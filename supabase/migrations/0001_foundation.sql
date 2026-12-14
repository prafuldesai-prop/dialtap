-- DialTap foundation: people and roles, leads, calls, follow-ups, project knowledge pools, settings.
-- Access is enforced here with row-level security (RLS): reps see only their own work, admins see all.

create extension if not exists vector with schema extensions;

-- ---------------------------------------------------------------- people
create type public.app_role as enum ('admin', 'rep');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text not null default '',
  role public.app_role not null default 'rep',
  active boolean not null default true,
  must_change_password boolean not null default false,
  created_at timestamptz not null default now()
);

-- A profile row for every new sign-in account. Role comes from app_metadata, which only the
-- server (service role) can set, so nobody can sign themselves up as admin.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, full_name, role, must_change_password)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    coalesce((new.raw_app_meta_data ->> 'role')::public.app_role, 'rep'),
    coalesce((new.raw_app_meta_data ->> 'must_change_password')::boolean, false)
  );
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin' and active);
$$;

-- ---------------------------------------------------------------- project knowledge pools
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  description text not null default '',
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

create table public.project_documents (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  name text not null,
  storage_path text not null,
  mime_type text,
  size_bytes bigint not null default 0,
  status text not null default 'pending' check (status in ('pending', 'processing', 'ready', 'failed')),
  error text,
  chunk_count integer not null default 0,
  uploaded_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

create table public.document_chunks (
  id bigserial primary key,
  document_id uuid not null references public.project_documents (id) on delete cascade,
  project_id uuid not null references public.projects (id) on delete cascade,
  ordinal integer not null,
  content text not null,
  embedding extensions.vector(384)
);
create index document_chunks_project on public.document_chunks (project_id);
create index document_chunks_embedding on public.document_chunks
  using hnsw (embedding extensions.vector_cosine_ops);

-- ---------------------------------------------------------------- leads, calls, follow-ups
create table public.leads (
  id bigserial primary key,
  project_id uuid references public.projects (id) on delete set null,
  owner_id uuid references public.profiles (id) on delete set null,
  name text not null,
  phone text,
  phone_norm text,
  company text,
  email text,
  city text,
  source text,
  notes text,
  extra jsonb not null default '{}',
  status text not null default 'new' check (status in
    ('new', 'attempted', 'interested', 'follow_up', 'meeting', 'won', 'lost', 'invalid', 'dnc')),
  temperature text check (temperature in ('hot', 'warm', 'cold')),
  flagged boolean not null default false,
  attempts integer not null default 0,
  last_contact_at timestamptz,
  last_outcome text,
  last_summary text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index leads_owner on public.leads (owner_id, status);
create index leads_phone on public.leads (phone_norm);

create table public.calls (
  id bigserial primary key,
  lead_id bigint not null references public.leads (id) on delete cascade,
  rep_id uuid not null references public.profiles (id),
  mode text not null check (mode in ('dialtap', 'manual')),
  direction text not null default 'outgoing' check (direction in ('outgoing', 'incoming')),
  outcome text not null check (outcome in ('no_answer', 'busy', 'switched_off', 'wrong_number', 'interested',
    'callback', 'meeting_booked', 'won', 'not_interested', 'do_not_call')),
  connected boolean not null default false,
  interest text check (interest in ('hot', 'warm', 'cold')),
  summary text,
  next_step text,
  flagged boolean not null default false,
  no_app_reason text,
  duration_s real,
  call_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  ai jsonb,
  customer_sentiment real,
  coach_note text,
  coach_note_at timestamptz,
  recording_path text,
  recording_bytes bigint
);
create index calls_rep on public.calls (rep_id, call_at desc);
create index calls_lead on public.calls (lead_id, call_at desc);

create table public.transcript_lines (
  id bigserial primary key,
  call_id bigint not null references public.calls (id) on delete cascade,
  speaker text not null check (speaker in ('rep', 'customer')),
  text text not null,
  t_start_ms bigint,
  t_end_ms bigint,
  created_at timestamptz not null default now()
);
create index transcript_lines_call on public.transcript_lines (call_id, t_start_ms);

create table public.insights (
  id bigserial primary key,
  call_id bigint not null references public.calls (id) on delete cascade,
  data jsonb not null,
  created_at timestamptz not null default now()
);
create index insights_call on public.insights (call_id);

create table public.followups (
  id bigserial primary key,
  lead_id bigint not null references public.leads (id) on delete cascade,
  rep_id uuid not null references public.profiles (id),
  due_at timestamptz not null,
  note text,
  source text not null default 'rep' check (source in ('rep', 'flag', 'ai', 'retry', 'admin')),
  status text not null default 'open' check (status in ('open', 'done', 'cancelled')),
  created_by_call bigint references public.calls (id) on delete set null,
  done_at timestamptz,
  done_call_id bigint references public.calls (id) on delete set null,
  reschedules integer not null default 0,
  reschedule_reason text,
  created_at timestamptz not null default now()
);
create index followups_rep on public.followups (rep_id, status, due_at);

-- one row per rep per minute the desktop app was open
create table public.presence (
  user_id uuid not null references public.profiles (id) on delete cascade,
  minute bigint not null,
  capturing boolean not null default false,
  primary key (user_id, minute)
);

-- ---------------------------------------------------------------- settings and API keys
create table public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
insert into public.app_settings (key, value) values
  ('storage', '{"quota_bytes": 1073741824, "alert_percent": 95}');

-- Which API keys are set (never the key itself). The keys live encrypted in Supabase Vault.
create table public.api_keys (
  provider text primary key check (provider in ('deepgram', 'anthropic', 'sarvam')),
  vault_secret_id uuid not null,
  last4 text not null,
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);

create function public.set_api_key(p_provider text, p_value text) returns void
language plpgsql security definer set search_path = '' as $$
declare existing uuid;
begin
  if not public.is_admin() then raise exception 'only admins can set API keys'; end if;
  if length(coalesce(p_value, '')) < 8 then raise exception 'that key looks too short'; end if;
  select vault_secret_id into existing from public.api_keys where provider = p_provider;
  if existing is null then
    existing := vault.create_secret(p_value, 'dialtap_' || p_provider);
  else
    perform vault.update_secret(existing, p_value);
  end if;
  insert into public.api_keys (provider, vault_secret_id, last4, updated_by, updated_at)
  values (p_provider, existing, right(p_value, 4), auth.uid(), now())
  on conflict (provider) do update
    set last4 = excluded.last4, updated_by = excluded.updated_by, updated_at = now();
end $$;

-- Server only (service role): read a key to call Deepgram / Anthropic.
create function public.get_api_key(p_provider text) returns text
language sql stable security definer set search_path = '' as $$
  select s.decrypted_secret from vault.decrypted_secrets s
  join public.api_keys k on k.vault_secret_id = s.id
  where k.provider = p_provider;
$$;
revoke execute on function public.get_api_key(text) from public, anon, authenticated;
revoke execute on function public.set_api_key(text, text) from public, anon;

-- ---------------------------------------------------------------- row-level security
alter table public.profiles enable row level security;
alter table public.projects enable row level security;
alter table public.project_documents enable row level security;
alter table public.document_chunks enable row level security;
alter table public.leads enable row level security;
alter table public.calls enable row level security;
alter table public.transcript_lines enable row level security;
alter table public.insights enable row level security;
alter table public.followups enable row level security;
alter table public.presence enable row level security;
alter table public.app_settings enable row level security;
alter table public.api_keys enable row level security;

create policy "own profile or admin" on public.profiles for select
  using (id = auth.uid() or public.is_admin());
create policy "admin manages profiles" on public.profiles for update
  using (public.is_admin()) with check (public.is_admin());

create policy "everyone signed in reads projects" on public.projects for select to authenticated using (true);
create policy "admin manages projects" on public.projects for all using (public.is_admin()) with check (public.is_admin());
create policy "admin manages documents" on public.project_documents for all using (public.is_admin()) with check (public.is_admin());
create policy "admin reads chunks" on public.document_chunks for select using (public.is_admin());

create policy "rep reads own leads" on public.leads for select using (owner_id = auth.uid() or public.is_admin());
create policy "rep updates own leads" on public.leads for update
  using (owner_id = auth.uid() or public.is_admin()) with check (owner_id = auth.uid() or public.is_admin());
create policy "admin adds leads" on public.leads for insert with check (public.is_admin());
create policy "admin deletes leads" on public.leads for delete using (public.is_admin());

create policy "rep reads own calls" on public.calls for select using (rep_id = auth.uid() or public.is_admin());
create policy "rep logs own calls" on public.calls for insert with check (
  rep_id = auth.uid() and exists (select 1 from public.leads l where l.id = lead_id and l.owner_id = auth.uid()));
create policy "rep updates own calls" on public.calls for update
  using (rep_id = auth.uid() or public.is_admin()) with check (rep_id = auth.uid() or public.is_admin());

create policy "transcript follows call" on public.transcript_lines for select using (
  exists (select 1 from public.calls c where c.id = call_id and (c.rep_id = auth.uid() or public.is_admin())));
create policy "insights follow call" on public.insights for select using (
  exists (select 1 from public.calls c where c.id = call_id and (c.rep_id = auth.uid() or public.is_admin())));

create policy "rep reads own followups" on public.followups for select using (rep_id = auth.uid() or public.is_admin());
create policy "rep adds own followups" on public.followups for insert with check (rep_id = auth.uid() or public.is_admin());
create policy "rep updates own followups" on public.followups for update
  using (rep_id = auth.uid() or public.is_admin()) with check (rep_id = auth.uid() or public.is_admin());

create policy "own presence" on public.presence for insert with check (user_id = auth.uid());
create policy "own presence update" on public.presence for update using (user_id = auth.uid());
create policy "admin reads presence" on public.presence for select using (user_id = auth.uid() or public.is_admin());

create policy "signed in reads settings" on public.app_settings for select to authenticated using (true);
create policy "admin writes settings" on public.app_settings for all using (public.is_admin()) with check (public.is_admin());
create policy "admin sees which keys are set" on public.api_keys for select using (public.is_admin());

-- ---------------------------------------------------------------- file storage (private buckets)
insert into storage.buckets (id, name, public) values
  ('recordings', 'recordings', false),
  ('documents', 'documents', false),
  ('releases', 'releases', false)
on conflict (id) do nothing;

create policy "admin manages documents files" on storage.objects for all
  using (bucket_id = 'documents' and public.is_admin()) with check (bucket_id = 'documents' and public.is_admin());
create policy "admin reads recordings" on storage.objects for select
  using (bucket_id = 'recordings' and public.is_admin());
create policy "signed in downloads releases" on storage.objects for select to authenticated
  using (bucket_id = 'releases');
