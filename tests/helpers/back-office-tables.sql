-- The back office campaign tables that already exist live (made by the back office's own migrations).
create table public.email_templates (
  id uuid primary key default gen_random_uuid(), name text not null, subject text not null, html_body text not null,
  theme jsonb not null default '{}'::jsonb, is_preset boolean not null default false, created_at timestamptz default now()
);
create table public.email_campaigns (
  id uuid primary key default gen_random_uuid(), title text not null, subject text not null, html_body text not null,
  status text not null default 'draft' check (status in ('draft', 'tested', 'sending', 'sent', 'failed')),
  sent_count int not null default 0, created_at timestamptz default now()
);
create table public.email_campaign_sends (
  id uuid primary key default gen_random_uuid(), campaign_id uuid not null references public.email_campaigns (id),
  email text not null, display_name text, is_test boolean not null default false,
  status text not null default 'pending', sent_at timestamptz, created_at timestamptz default now()
);
