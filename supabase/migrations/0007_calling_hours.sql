-- Calling hours by country, and unrecorded calls with the rep's answers.

-- Each lead has a country (its calling window comes from it) and optionally its own time zone.
alter table public.leads add column country text, add column timezone text;
create index leads_country on public.leads (country);

-- Lead lists put the country in "city" before this column existed: move values that are country names.
update public.leads set country = city, city = null
  where country is null and city is not null and lower(trim(city)) in ('united states', 'canada', 'mexico', 'brazil', 'argentina', 'chile', 'colombia', 'peru', 'united kingdom', 'ireland', 'france', 'germany', 'netherlands', 'belgium', 'luxembourg', 'switzerland', 'austria', 'italy', 'spain', 'portugal', 'denmark', 'sweden', 'norway', 'finland', 'poland', 'czechia', 'hungary', 'romania', 'greece', 'turkey', 'ukraine', 'russia', 'israel', 'united arab emirates', 'saudi arabia', 'qatar', 'kuwait', 'bahrain', 'oman', 'egypt', 'south africa', 'nigeria', 'kenya', 'india', 'pakistan', 'bangladesh', 'sri lanka', 'nepal', 'singapore', 'malaysia', 'indonesia', 'thailand', 'vietnam', 'philippines', 'hong kong', 'china', 'taiwan', 'japan', 'south korea', 'australia', 'new zealand');
-- Common short forms ("USA", "UK", "UAE"): the app tidies these to the full name when the lead is next saved.
update public.leads set country = trim(city), city = null
  where country is null and city is not null and lower(trim(city)) in ('usa', 'us', 'u.s.', 'u.s.a.', 'america', 'united states of america', 'uk', 'u.k.', 'england', 'scotland', 'wales', 'great britain', 'britain', 'uae', 'u.a.e.', 'ksa', 'holland', 'the netherlands', 'deutschland', 'czech republic', 'korea', 'republic of korea', 'türkiye', 'turkiye', 'nz');

-- Window settings: 10:00 to 18:00 local, Monday to Friday; per-country overrides under "countries".
insert into public.app_settings (key, value) values
  ('calling_hours', '{"start": "10:00", "end": "18:00", "days": [1, 2, 3, 4, 5], "countries": {}}')
on conflict (key) do nothing;

-- Unrecorded calls: the rep's answers to the call questions (who, needs, objections, signals, budget, timeline...).
alter table public.calls add column answers jsonb;
