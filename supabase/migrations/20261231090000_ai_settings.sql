-- Which AI the Front Desk uses, changed from the back office page "AI models".
-- The Front Desk and the back office share one database. This same file is in both projects: run it once.
--
-- Keys are readable by the servers only (service role). No signed-in person can read these tables,
-- admins included: the back office shows the last four characters and never sends a key to a browser.

create table if not exists public.ai_connections (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 60),
  base_url text not null check (base_url ~ '^https://[^/?#@]+(/[^?#]*)?$'),
  api_key text not null check (length(api_key) between 8 and 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One row for each kind of work. No row means the Front Desk's own settings are used.
create table if not exists public.ai_jobs (
  job text primary key check (job in ('quick', 'thinking', 'voice')),
  connection_id uuid not null references public.ai_connections (id) on delete restrict,
  model text not null check (length(btrim(model)) between 1 and 120),
  think text not null default 'off' check (think in ('off', 'low', 'high', 'max')),
  updated_at timestamptz not null default now()
);

create index if not exists ai_jobs_connection_idx on public.ai_jobs (connection_id);

alter table public.ai_connections enable row level security;
alter table public.ai_jobs enable row level security;
revoke all on public.ai_connections, public.ai_jobs from public, anon, authenticated;
grant select, insert, update, delete on public.ai_connections, public.ai_jobs to service_role;
