-- Apply before deploying get-ftc-team-matches.
create table if not exists public.ftc_first_cache (
  season_year integer not null,
  cache_kind text not null check (cache_kind in ('team_events','event_matches')),
  cache_key text not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'array'),
  fetched_at timestamptz not null default now(),
  primary key (season_year, cache_kind, cache_key)
);
alter table public.ftc_first_cache enable row level security;
revoke all on public.ftc_first_cache from public, anon, authenticated;
grant select, insert, update, delete on public.ftc_first_cache to service_role;
