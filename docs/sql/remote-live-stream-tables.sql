-- Draft migration: only new live-stream objects. Server-side access only.
create table public.ftc_live_stream_control (
 id integer primary key check (id = 1),
 desired_state text not null default 'stopped' check (desired_state in ('stopped','running')),
 command_version bigint not null default 0 check (command_version >= 0),
 season integer check (season between 2023 and 2100),
 event_code text check (event_code ~ '^[A-Z0-9]+$'),
 youtube_url text check (youtube_url ~ '^https://www[.]youtube[.]com/watch[?]v=[A-Za-z0-9_-]{11}$'),
 offset_seconds integer not null default 0 check (offset_seconds >= 0),
 updated_at timestamptz not null default now(),
 check (desired_state = 'stopped' or (season is not null and event_code is not null and youtube_url is not null))
);
create table public.ftc_live_stream_sessions (
 id uuid primary key default gen_random_uuid(),
 command_version bigint not null unique check (command_version > 0),
 season integer not null check (season between 2023 and 2100),
 event_code text not null check (event_code ~ '^[A-Z0-9]+$'),
 youtube_url text not null check (youtube_url ~ '^https://www[.]youtube[.]com/watch[?]v=[A-Za-z0-9_-]{11}$'),
 offset_seconds integer not null check (offset_seconds >= 0),
 started_at timestamptz not null default now(),
 ended_at timestamptz,
 outcome text check (outcome in ('stopped','switched','ended','failed')),
 check (ended_at is null or ended_at >= started_at)
);
create table public.ftc_live_stream_status (
 id integer primary key check (id = 1),
 worker_id uuid,
 session_id uuid references public.ftc_live_stream_sessions(id),
 acknowledged_version bigint not null default 0 check (acknowledged_version >= 0),
 actual_state text not null default 'offline' check (actual_state in ('offline','idle','starting','running','stopping','waiting','ended','failed')),
 heartbeat_at timestamptz,
 video_seconds double precision check (video_seconds >= 0),
 stats jsonb not null default '{}'::jsonb check (jsonb_typeof(stats) = 'object'),
 error_message text
);
create table public.ftc_live_stream_results (
 session_id uuid not null references public.ftc_live_stream_sessions(id),
 record_key text not null check (length(record_key) between 1 and 256),
 detection jsonb not null check (jsonb_typeof(detection) = 'object'),
 publication_status text not null default 'pending' check (publication_status in ('pending','published','review','failed')),
 publication_result jsonb,
 updated_at timestamptz not null default now(),
 primary key (session_id, record_key)
);
alter table public.ftc_live_stream_control enable row level security;
alter table public.ftc_live_stream_sessions enable row level security;
alter table public.ftc_live_stream_status enable row level security;
alter table public.ftc_live_stream_results enable row level security;
revoke all on public.ftc_live_stream_control, public.ftc_live_stream_sessions, public.ftc_live_stream_status, public.ftc_live_stream_results from public, anon, authenticated, service_role;
grant select, update on public.ftc_live_stream_control, public.ftc_live_stream_status to service_role;
grant select, insert, update on public.ftc_live_stream_sessions, public.ftc_live_stream_results to service_role;
insert into public.ftc_live_stream_control(id) values (1);
insert into public.ftc_live_stream_status(id) values (1);
-- No browser grants or policies: a separately authenticated server endpoint is required.
