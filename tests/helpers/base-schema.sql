-- Just enough of the live database for the tests. Column names were checked against the live tables.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
grant usage on schema auth, public to anon, authenticated, service_role;
-- Supabase gives new tables and functions to everybody by default, so a migration has to take that away.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  raw_app_meta_data jsonb default '{}'::jsonb,
  raw_user_meta_data jsonb default '{}'::jsonb,
  banned_until timestamptz,
  deleted_at timestamptz,
  email_confirmed_at timestamptz default now(),
  confirmed_at timestamptz default now(),
  created_at timestamptz default now(),
  last_sign_in_at timestamptz,
  -- Only the stand-in uses these two; the real ones are hashed.
  password text,
  recovery_code text
);
create function auth.uid() returns uuid language sql stable as
  $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;

create table public.profiles (id uuid primary key, display_name text, referral_code_used text);
create table public.doctors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id),
  full_name text, email text, specialty text, clinic_organization text,
  verified boolean default true, active boolean default true, password_must_change boolean default true,
  country text, timezone text, notes text, frontdesk_features jsonb,
  created_at timestamptz not null default now()
);
create table public.patient_doctor_links (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null, doctor_id uuid not null references public.doctors (id),
  referral_code text, consent_status text default 'granted',
  created_at timestamptz not null default now(), revoked_at timestamptz
);
create table public.admin_users (
  user_id uuid primary key references auth.users (id), role text not null default 'admin',
  created_at timestamptz not null default now()
);
create function public.is_admin(p_user uuid) returns boolean language sql stable security definer as
  $$ select exists (select 1 from public.admin_users where user_id = p_user) $$;
create table public.user_working_hours (user_id uuid primary key, timezone text);
create table public.audit_logs (
  id uuid primary key default gen_random_uuid(), actor_id uuid, action text, target_type text,
  target_id text, meta jsonb, created_at timestamptz default now()
);
create table public.referral_codes (
  id uuid primary key default gen_random_uuid(), code text, doctor_id uuid, active boolean, campaign text,
  created_at timestamptz default now()
);

alter table public.doctors enable row level security;
create policy own_doctor on public.doctors for select using (user_id = auth.uid());
alter table public.patient_doctor_links enable row level security;
create policy own_links on public.patient_doctor_links for select
  using (doctor_id in (select id from public.doctors where user_id = auth.uid()));
alter table public.admin_users enable row level security;
create policy own_admin on public.admin_users for select using (user_id = auth.uid());
alter table public.audit_logs enable row level security;
create policy admin_audit on public.audit_logs for all
  using (public.is_admin(auth.uid())) with check (public.is_admin(auth.uid()));
