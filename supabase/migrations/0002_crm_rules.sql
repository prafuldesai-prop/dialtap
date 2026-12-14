-- Phase 2: follow-up rules the admin can change, and helpers for lead import.
insert into public.app_settings (key, value) values
  ('followup_rules', '{
    "retry_after_hours": 3,
    "max_retries": 3,
    "work_start_hour": 10,
    "work_end_hour": 19,
    "followup_hour": 11,
    "working_days": [1, 2, 3, 4, 5, 6]
  }')
on conflict (key) do nothing;

-- Phone numbers already in the system (last 10 digits), for duplicate checks during import.
create function public.existing_phones(p_phones text[]) returns setof text
language sql stable security definer set search_path = '' as $$
  select distinct phone_norm from public.leads where phone_norm = any(p_phones) and public.is_admin();
$$;

create index if not exists leads_updated on public.leads (updated_at desc);
create index if not exists leads_search on public.leads using gin (to_tsvector('simple', coalesce(name,'') || ' ' || coalesce(company,'') || ' ' || coalesce(phone,'')));
