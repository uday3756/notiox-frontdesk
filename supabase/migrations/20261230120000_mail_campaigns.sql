-- Campaign emails through the shared NotioX mailbox: who gets one, who opted out, the daily limit.
-- The Front Desk and the back office share one database. This same file is in both projects: run it once.
-- Running it again is harmless.
--
-- Only the servers use these tables and functions (service_role). Signed-in people and visitors cannot.

-- People who asked us to stop. `list` is 'notiox' (news from NotioX), 'desk:<doctors.id>' (one Front Desk)
-- or '*' (every campaign).
create table if not exists public.mail_opt_outs (
  email text not null check (email = lower(btrim(email))),
  list text not null,
  created_at timestamptz not null default now(),
  primary key (email, list)
);

-- One row per person per campaign, written before anything is sent. `id` is the secret in that
-- person's opt-out link, so rows stay when a campaign is deleted.
create table if not exists public.mail_campaign_people (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  campaign_id uuid not null,
  list text not null,
  email text not null check (email = lower(btrim(email))),
  name text,
  fields jsonb not null default '{}'::jsonb,
  is_test boolean not null default false,
  -- waiting: not sent yet. sending: being sent now. sent: accepted by the mail server.
  -- refused: that address was refused. opted_out: skipped. unsure: the line dropped, never sent again.
  status text not null default 'waiting'
    check (status in ('waiting', 'sending', 'sent', 'refused', 'opted_out', 'unsure')),
  via text check (via in ('notiox', 'own')),
  error text,
  claimed_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);

-- Nobody can be in the same campaign twice, so nobody can be sent it twice.
create unique index if not exists mail_campaign_people_once
  on public.mail_campaign_people (campaign_id, email) where not is_test;
create index if not exists mail_campaign_people_next
  on public.mail_campaign_people (campaign_id, status, seq);
create index if not exists mail_campaign_people_day
  on public.mail_campaign_people (claimed_at) where via = 'notiox' and claimed_at is not null;

-- Short waits, such as the minute between two reset codes. `key` never holds a readable address.
create table if not exists public.mail_turns (
  key text primary key,
  last_at timestamptz not null default now(),
  day_started_at timestamptz not null default now(),
  day_count integer not null default 1
);
create index if not exists mail_turns_last_at on public.mail_turns (last_at);

-- Front Desk campaigns. The text that was tested is the text that goes out.
create table if not exists public.fd_email_campaigns (
  id uuid primary key default gen_random_uuid(),
  doctor_id uuid not null references public.doctors (id) on delete cascade,
  subject text not null,
  body_html text not null,
  extra_content text not null default '',
  media jsonb not null default '{}'::jsonb,
  tested_at timestamptz,
  tested_to text,
  started_at timestamptz,
  finished_at timestamptz,
  pause_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists fd_email_campaigns_doctor_idx
  on public.fd_email_campaigns (doctor_id, created_at desc);

alter table public.mail_opt_outs enable row level security;
alter table public.mail_campaign_people enable row level security;
alter table public.mail_turns enable row level security;
alter table public.fd_email_campaigns enable row level security;

revoke all on public.mail_opt_outs, public.mail_campaign_people, public.mail_turns, public.fd_email_campaigns
  from public, anon, authenticated;
grant select, insert, update, delete
  on public.mail_opt_outs, public.mail_campaign_people, public.mail_turns, public.fd_email_campaigns
  to service_role;

-- Put everybody a campaign should reach in line. Adding the same person again does nothing.
create or replace function public.mail_queue_people(p_campaign uuid, p_list text, p_people jsonb)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_added integer;
begin
  insert into public.mail_campaign_people (campaign_id, list, email, name, fields)
  select p_campaign, p_list, lower(btrim(p.person ->> 'email')),
         nullif(btrim(p.person ->> 'name'), ''), coalesce(p.person -> 'fields', '{}'::jsonb)
  from jsonb_array_elements(p_people) with ordinality as p (person, place)
  where nullif(btrim(p.person ->> 'email'), '') is not null
  order by p.place
  on conflict do nothing;
  get diagnostics v_added = row_count;
  return v_added;
end;
$$;

-- When the next campaign email may leave: null means now.
create or replace function public.mail_day_full_until(p_cap integer)
returns timestamptz
language plpgsql
set search_path = ''
as $$
declare
  v_used integer;
begin
  select count(*) into v_used
  from public.mail_campaign_people
  where via = 'notiox' and claimed_at > now() - interval '24 hours';
  if v_used < p_cap then
    return null;
  end if;
  return coalesce(
    (select claimed_at + interval '24 hours'
     from public.mail_campaign_people
     where via = 'notiox' and claimed_at > now() - interval '24 hours'
     order by claimed_at
     offset v_used - p_cap limit 1),
    now() + interval '24 hours');
end;
$$;

-- Hand out the next person of a campaign, once. The answer's `state` is:
-- person (send to them now), full (daily limit reached), busy (another tab is sending the last ones), done.
create or replace function public.mail_claim_next(p_campaign uuid, p_via text, p_cap integer)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_person public.mail_campaign_people;
  v_until timestamptz;
begin
  -- One claim at a time across both apps, so the daily count is exact.
  perform pg_advisory_xact_lock(720261230);

  -- A request that died while sending leaves its person here. They may have the email, so never resend.
  update public.mail_campaign_people
  set status = 'unsure', finished_at = now(), error = 'Sending was cut off, so it may or may not have arrived.'
  where campaign_id = p_campaign and status = 'sending' and claimed_at < now() - interval '5 minutes';

  loop
    select * into v_person
    from public.mail_campaign_people
    where campaign_id = p_campaign and status = 'waiting' and not is_test
    order by seq limit 1
    for update;
    exit when not found;

    if exists (
      select 1 from public.mail_opt_outs o
      where o.email = v_person.email and o.list in (v_person.list, '*')
    ) then
      update public.mail_campaign_people set status = 'opted_out', finished_at = now() where id = v_person.id;
      continue;
    end if;

    if p_via = 'notiox' then
      v_until := public.mail_day_full_until(p_cap);
      if v_until is not null then
        return jsonb_build_object('state', 'full', 'until', v_until);
      end if;
    end if;

    update public.mail_campaign_people
    set status = 'sending', via = p_via, claimed_at = now(), error = null
    where id = v_person.id;
    return jsonb_build_object('state', 'person', 'id', v_person.id, 'email', v_person.email,
                              'name', v_person.name, 'fields', v_person.fields);
  end loop;

  if exists (
    select 1 from public.mail_campaign_people
    where campaign_id = p_campaign and status = 'sending' and not is_test
  ) then
    return jsonb_build_object('state', 'busy');
  end if;
  return jsonb_build_object('state', 'done');
end;
$$;

-- The same for one test email. Tests count towards the daily limit too, and respect opt-outs.
create or replace function public.mail_claim_test(
  p_campaign uuid, p_list text, p_email text, p_via text, p_cap integer)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_email text := lower(btrim(p_email));
  v_until timestamptz;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(720261230);
  if exists (select 1 from public.mail_opt_outs o where o.email = v_email and o.list in (p_list, '*')) then
    return jsonb_build_object('state', 'opted_out');
  end if;
  if p_via = 'notiox' then
    v_until := public.mail_day_full_until(p_cap);
    if v_until is not null then
      return jsonb_build_object('state', 'full', 'until', v_until);
    end if;
  end if;
  insert into public.mail_campaign_people (campaign_id, list, email, is_test, status, via, claimed_at)
  values (p_campaign, p_list, v_email, true, 'sending', p_via, now())
  returning id into v_id;
  return jsonb_build_object('state', 'person', 'id', v_id, 'email', v_email, 'name', null, 'fields', '{}'::jsonb);
end;
$$;

-- Write down how one send ended. 'waiting' puts the person back in line.
create or replace function public.mail_settle(p_id uuid, p_status text, p_error text default null)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  update public.mail_campaign_people
  set status = p_status,
      error = p_error,
      finished_at = case when p_status = 'waiting' then null else now() end,
      claimed_at = case when p_status = 'waiting' then null else claimed_at end,
      via = case when p_status = 'waiting' then null else via end
  where id = p_id and status = 'sending';
  return found;
end;
$$;

create or replace function public.mail_campaign_counts(p_campaigns uuid[])
returns table (campaign_id uuid, status text, people bigint)
language sql stable
set search_path = ''
as $$
  select p.campaign_id, p.status, count(*)
  from public.mail_campaign_people p
  where p.campaign_id = any (p_campaigns) and not p.is_test
  group by p.campaign_id, p.status;
$$;

-- True when `p_key` may go now: not within `p_wait_seconds` of the last time, nor more than
-- `p_max_per_day` times in 24 hours. Two requests at the same moment cannot both get a yes.
create or replace function public.mail_take_turn(p_key text, p_wait_seconds integer, p_max_per_day integer)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_yes boolean;
begin
  delete from public.mail_turns
  where key in (
    select key from public.mail_turns
    where last_at < now() - interval '2 days' and key <> p_key
    limit 100 for update skip locked
  );

  insert into public.mail_turns as t (key) values (p_key)
  on conflict (key) do update
  set last_at = now(),
      day_count = case when t.day_started_at <= now() - interval '1 day' then 1 else t.day_count + 1 end,
      day_started_at = case when t.day_started_at <= now() - interval '1 day' then now() else t.day_started_at end
  where t.last_at <= now() - make_interval(secs => p_wait_seconds)
    and (t.day_started_at <= now() - interval '1 day' or t.day_count < p_max_per_day)
  returning true into v_yes;
  return coalesce(v_yes, false);
end;
$$;

-- Look up a login by email address (for "forgot password"). Never creates or changes anything.
create or replace function public.mail_find_login(p_email text)
returns table (user_id uuid, app_metadata jsonb)
language sql stable security definer
set search_path = ''
as $$
  select u.id, coalesce(u.raw_app_meta_data, '{}'::jsonb)
  from auth.users u
  where lower(u.email) = lower(btrim(p_email))
    and u.deleted_at is null
    and (u.banned_until is null or u.banned_until < now())
  limit 1;
$$;

-- The email addresses of the given people, for a campaign's recipient list.
create or replace function public.mail_login_emails(p_users uuid[])
returns table (user_id uuid, email text)
language sql stable security definer
set search_path = ''
as $$
  select u.id, lower(u.email)
  from auth.users u
  where u.id = any (p_users) and u.email is not null and u.deleted_at is null;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'mail_queue_people(uuid, text, jsonb)',
    'mail_day_full_until(integer)',
    'mail_claim_next(uuid, text, integer)',
    'mail_claim_test(uuid, text, text, text, integer)',
    'mail_settle(uuid, text, text)',
    'mail_campaign_counts(uuid[])',
    'mail_take_turn(text, integer, integer)',
    'mail_find_login(text)',
    'mail_login_emails(uuid[])'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- Back office campaigns: a send can now pause and carry on later. A paused one keeps the status
-- 'sending' and has a `pause_reason`, so the existing list of allowed statuses does not change.
alter table public.email_campaigns
  add column if not exists pause_reason text,
  add column if not exists waiting_count integer not null default 0,
  add column if not exists opted_out_count integer not null default 0,
  add column if not exists unsure_count integer not null default 0;

-- Carrying on with an older campaign must not reach the people it already reached.
insert into public.mail_campaign_people (campaign_id, list, email, name, status, finished_at)
select s.campaign_id, 'notiox', lower(btrim(s.email)), s.display_name, 'sent', s.sent_at
from public.email_campaign_sends s
where s.status = 'sent' and not s.is_test and btrim(s.email) <> ''
on conflict do nothing;

insert into public.email_templates (name, subject, html_body, theme, is_preset)
select 'Product update', 'What''s new in NotioX',
  '<h2 style="margin:0 0 12px;font-size:22px;color:#FFFFFF">What''s new in NotioX</h2>
<p style="margin:0 0 12px">Hi {{name}},</p>
<p style="margin:0 0 12px">We made NotioX better this month. In short:</p>
<ul style="margin:0 0 16px;padding-left:20px">
  <li style="margin:0 0 8px"><strong>First change.</strong> One line on what it does for you.</li>
  <li style="margin:0 0 8px"><strong>Second change.</strong> One line on what it does for you.</li>
  <li style="margin:0 0 8px"><strong>Fixed.</strong> One line on what works now.</li>
</ul>
<p style="margin:20px 0;text-align:center"><a href="https://www.notiolive.com" style="display:inline-block;padding:12px 22px;background:#4D8DFF;color:#ffffff;border-radius:10px;font-weight:600;text-decoration:none">Open NotioX</a></p>
<p style="margin:0">Questions? Just reply to this email.</p>',
  '{"accent":"#4D8DFF","bg":"#0B0D12","card":"#141820"}'::jsonb, true
where not exists (select 1 from public.email_templates t where t.name = 'Product update');
