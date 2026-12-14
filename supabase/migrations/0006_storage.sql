-- Phase 6: storage usage, archiving recordings (Google Drive or ZIP download).

-- Where a recording went once it left Supabase Storage.
alter table public.calls
  add column archived_to text check (archived_to in ('drive', 'zip')),
  add column archived_at timestamptz,
  add column drive_file_id text,
  add column drive_link text;

-- Google Drive: the OAuth client secret and the connected account's refresh token are kept in Vault
-- like the other keys. The client ID and connected account email (not secret) live in app_settings.
alter table public.api_keys drop constraint if exists api_keys_provider_check;
alter table public.api_keys add constraint api_keys_provider_check
  check (provider in ('deepgram', 'anthropic', 'sarvam', 'google_client_secret', 'google_refresh_token'));

-- Bytes and files per bucket, for the admin's storage bar. Admins only.
create function public.storage_usage() returns table (bucket text, files bigint, bytes bigint)
language sql stable security definer set search_path = '' as $$
  select b.id, count(o.id), coalesce(sum((o.metadata ->> 'size')::bigint), 0)::bigint
  from storage.buckets b
  left join storage.objects o on o.bucket_id = b.id
  where public.is_admin()
  group by b.id
  order by b.id;
$$;
revoke execute on function public.storage_usage() from public, anon;
grant execute on function public.storage_usage() to authenticated;

-- Removing a stored secret (Google Drive disconnect). Admins only.
create function public.delete_api_key(p_provider text) returns void
language plpgsql security definer set search_path = '' as $$
declare existing uuid;
begin
  if not public.is_admin() then raise exception 'only admins can remove API keys'; end if;
  select vault_secret_id into existing from public.api_keys where provider = p_provider;
  if existing is null then return; end if;
  delete from public.api_keys where provider = p_provider;
  delete from vault.secrets where id = existing;
end $$;
revoke execute on function public.delete_api_key(text) from public, anon;
grant execute on function public.delete_api_key(text) to authenticated;
