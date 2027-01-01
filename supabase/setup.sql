-- 7 Agent website: bookings, contact messages and newsletter.
-- Run once in Supabase: SQL Editor > New query > paste > Run. Safe to run again.

create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  starts_at timestamptz not null,
  status text not null default 'requested' check (status in ('requested','confirmed','cancelled','done')),
  name text not null check (char_length(name) between 1 and 80),
  reach text not null check (char_length(reach) between 5 and 120),
  country text not null check (char_length(country) between 2 and 80),
  business text check (char_length(business) <= 100),
  need text not null check (char_length(need) <= 60),
  note text check (char_length(note) <= 1000),
  time_zone text check (char_length(time_zone) <= 60)
);
-- one booking per time; cancelling one frees its time
create unique index if not exists bookings_one_per_time on public.bookings (starts_at) where status <> 'cancelled';

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null check (char_length(name) between 1 and 80),
  business text check (char_length(business) <= 100),
  need text not null check (char_length(need) <= 60),
  reach text not null check (char_length(reach) between 5 and 120)
);

create table if not exists public.subscribers (
  email text primary key check (char_length(email) <= 254),
  created_at timestamptz not null default now()
);

-- counts recent requests per visitor; holds a scrambled address, never the address itself
create table if not exists public.request_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  kind text not null,
  visitor text not null
);
create index if not exists request_log_recent on public.request_log (kind, at);

-- Website visitors can't read or write any table. They can only call the functions below.
alter table public.bookings enable row level security;
alter table public.messages enable row level security;
alter table public.subscribers enable row level security;
alter table public.request_log enable row level security;
revoke all on public.bookings, public.messages, public.subscribers, public.request_log from anon, authenticated;

-- Opening hours. Keep these the same as "const hours=" in src/index.html.
create or replace function public.slot_is_open(t timestamptz) returns boolean
language sql stable set search_path = '' as $$
  select t >= now() + interval '1 hour 50 minutes'
     and t <  now() + interval '47 days'
     and extract(second from t) = 0
     and (extract(minute from l.at))::int % 30 = 0
     and (l.at::time >= time '08:00' or l.at::time <= time '02:30')   -- 8 am to 3 am, last call 2:30 am
  from (select t at time zone 'Asia/Karachi' as at) l
$$;

create or replace function public.good_reach(r text) returns boolean
language sql immutable set search_path = '' as $$
  select r ~ '^[^\s@,;]+@[^\s@,;]+\.[^\s@,;.0-9]{2,}$'
      or (r ~ '^\+?[0-9 ().-]+$' and char_length(regexp_replace(r, '[^0-9]', '', 'g')) between 7 and 15)
$$;

-- Stops floods: a few requests per visitor, and a ceiling for everyone together.
create or replace function public.check_rate(k text, per_visitor int, per_everyone int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  h json := nullif(current_setting('request.headers', true), '')::json;
  who text := md5('7agent' || coalesce(h->>'cf-connecting-ip', trim(split_part(h->>'x-forwarded-for', ',', 1)), 'unknown'));
begin
  perform pg_advisory_xact_lock(hashtext('7agent-' || k));
  delete from public.request_log where at < now() - interval '1 day';
  if (select count(*) from public.request_log where kind = k and visitor = who and at > now() - interval '1 hour') >= per_visitor
     or (select count(*) from public.request_log where kind = k and at > now() - interval '1 hour') >= per_everyone then
    raise exception 'too_many';
  end if;
  insert into public.request_log (kind, visitor) values (k, who);
end $$;

-- Times already taken. Returns times only, nothing about who booked.
create or replace function public.taken_slots() returns setof timestamptz
language sql stable security definer set search_path = '' as $$
  select starts_at from public.bookings where status <> 'cancelled' and starts_at > now() order by 1 limit 2000
$$;

create or replace function public.book_call(p_starts_at timestamptz, p_name text, p_reach text, p_country text, p_need text,
  p_business text default null, p_note text default null, p_time_zone text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  p_name := trim(p_name); p_reach := trim(p_reach);
  if not coalesce(public.slot_is_open(p_starts_at), false) then raise exception 'slot_closed'; end if;
  if coalesce(p_name, '') = '' or not coalesce(public.good_reach(p_reach), false) then raise exception 'bad_input'; end if;
  perform public.check_rate('booking', 4, 40);
  insert into public.bookings (starts_at, name, reach, country, need, business, note, time_zone)
  values (p_starts_at, p_name, p_reach, trim(p_country), p_need, nullif(trim(p_business), ''), nullif(trim(p_note), ''), p_time_zone);
exception
  when unique_violation then raise exception 'slot_taken';
  when check_violation or not_null_violation then raise exception 'bad_input';
end $$;

create or replace function public.send_message(p_name text, p_reach text, p_need text, p_business text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  p_name := trim(p_name); p_reach := trim(p_reach);
  if coalesce(p_name, '') = '' or not coalesce(public.good_reach(p_reach), false) then raise exception 'bad_input'; end if;
  perform public.check_rate('message', 5, 60);
  insert into public.messages (name, reach, need, business) values (p_name, p_reach, p_need, nullif(trim(p_business), ''));
exception
  when check_violation or not_null_violation then raise exception 'bad_input';
end $$;

create or replace function public.subscribe(p_email text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  p_email := lower(trim(p_email));
  if coalesce(p_email, '') !~ '^[^\s@,;]+@[^\s@,;]+\.[^\s@,;.0-9]{2,}$' or char_length(p_email) > 254 then raise exception 'bad_input'; end if;
  perform public.check_rate('subscribe', 5, 100);
  insert into public.subscribers (email) values (p_email) on conflict do nothing;  -- never reveals who is on the list
end $$;

-- Visitors may call these four and nothing else.
revoke execute on function public.slot_is_open(timestamptz), public.good_reach(text), public.check_rate(text, int, int), public.taken_slots(),
  public.book_call(timestamptz, text, text, text, text, text, text, text), public.send_message(text, text, text, text), public.subscribe(text)
  from public, anon, authenticated;
grant execute on function public.taken_slots(), public.book_call(timestamptz, text, text, text, text, text, text, text),
  public.send_message(text, text, text, text), public.subscribe(text) to anon, authenticated;

notify pgrst, 'reload schema';
