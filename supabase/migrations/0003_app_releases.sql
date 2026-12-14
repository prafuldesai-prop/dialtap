-- Desktop app versions published by an admin. Installers live in the private "releases" bucket;
-- signed-in users get a short-lived download link. The updater signature is kept for OTA (phase 5).
create table public.app_releases (
  id bigserial primary key,
  version text not null unique check (version ~ '^\d+\.\d+\.\d+$'),
  notes text,
  installer_path text not null,
  installer_bytes bigint,
  signature text,
  published_at timestamptz not null default now(),
  published_by uuid references public.profiles (id) on delete set null
);
alter table public.app_releases enable row level security;
create policy "signed in reads releases" on public.app_releases for select to authenticated using (true);
create policy "admin manages releases" on public.app_releases for all using (public.is_admin()) with check (public.is_admin());
create index app_releases_published on public.app_releases (published_at desc);
