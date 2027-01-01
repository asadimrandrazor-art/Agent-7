-- 7 Agent website: an email to you for every booking, contact message and newsletter sign-up.
-- Run after setup.sql. Safe to run again. There is no key in this file, and none should be added.
--
-- First add two secrets in Supabase's Vault:
--   resend_key    your Resend API key
--   notify_email  the address that should get the emails
-- Later, once your domain is verified in Resend, add a third:
--   notify_from   for example  7 Agent <hello@your-domain.com>

create extension if not exists pg_net with schema extensions;

-- makes visitor text safe to show inside an email
create or replace function public.mail_safe(t text) returns text
language sql immutable set search_path = '' as $$
  select replace(replace(replace(replace(replace(coalesce(t, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;'), chr(10), '<br>')
$$;

-- Sends one email. facts is a list of [label, value]; empty values are left out.
create or replace function public.notify_owner(subject text, heading text, facts jsonb, reach text default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  k text; dest text; sender text; html text; plain text; mail jsonb;
begin
  select trim(decrypted_secret) into k from vault.decrypted_secrets where name = 'resend_key';
  select trim(decrypted_secret) into dest from vault.decrypted_secrets where name = 'notify_email';
  select trim(decrypted_secret) into sender from vault.decrypted_secrets where name = 'notify_from';
  if coalesce(k, '') = '' or coalesce(dest, '') = '' then
    raise exception 'Add the secrets resend_key and notify_email in Vault first';
  end if;

  select string_agg('<tr><td style="padding:10px 16px 10px 0;color:#5E5845;vertical-align:top;white-space:nowrap">' || public.mail_safe(f->>0)
           || '</td><td style="padding:10px 0;font-weight:600">' || public.mail_safe(f->>1) || '</td></tr>', '' order by i),
         string_agg((f->>0) || ': ' || (f->>1), chr(10) order by i)
    into html, plain
    from jsonb_array_elements(facts) with ordinality as x(f, i)
   where coalesce(trim(f->>1), '') <> '';

  mail := jsonb_build_object(
    'from', coalesce(nullif(sender, ''), '7 Agent website <onboarding@resend.dev>'),
    'to', jsonb_build_array(dest),
    'subject', left(regexp_replace(subject, '[[:cntrl:]]+', ' ', 'g'), 150),
    'text', heading || chr(10) || chr(10) || plain,
    'html', '<div style="background:#F4F0D7;padding:28px 16px;font:16px/1.5 Arial,sans-serif;color:#0A0A0A"><div style="max-width:560px;margin:auto;background:#fff;border:2px solid #0A0A0A;border-radius:18px;padding:26px">'
         || '<h1 style="margin:0 0 14px;font-size:24px;line-height:1.2">' || public.mail_safe(heading) || '</h1><table style="border-collapse:collapse;font-size:16px">' || html || '</table></div></div>');
  -- pressing Reply answers the visitor, when they left an email address
  if reach ~ '^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;.0-9<>"]{2,}$' then
    mail := mail || jsonb_build_object('reply_to', reach);
  end if;

  return net.http_post(
    url := 'https://api.resend.com/emails',
    body := mail,
    headers := jsonb_build_object('Authorization', 'Bearer ' || k, 'Content-Type', 'application/json'),
    timeout_milliseconds := 10000);
end $$;

-- Runs after each new entry. If the email fails, the entry is still saved.
create or replace function public.notify_new_entry() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  ours text; theirs text;
begin
  if tg_table_name = 'bookings' then
    ours := to_char(new.starts_at at time zone 'Asia/Karachi', 'FMDay, FMDD FMMonth YYYY, FMHH12:MI AM');
    begin
      theirs := to_char(new.starts_at at time zone new.time_zone, 'FMDay, FMDD FMMonth YYYY, FMHH12:MI AM') || ' (' || new.time_zone || ')';
    exception when others then theirs := null;  -- unknown time zone name
    end;
    perform public.notify_owner('New booking: ' || new.name || ', ' || ours, 'New call booked', jsonb_build_array(
      jsonb_build_array('Your time', ours || ' (Pakistan)'), jsonb_build_array('Their time', theirs),
      jsonb_build_array('Name', new.name), jsonb_build_array('Email or phone', new.reach), jsonb_build_array('Country', new.country),
      jsonb_build_array('Business', new.business), jsonb_build_array('They need', new.need), jsonb_build_array('Their task', new.note)), new.reach);
  elsif tg_table_name = 'messages' then
    perform public.notify_owner('New message: ' || new.name || ', ' || new.need, 'New contact message', jsonb_build_array(
      jsonb_build_array('Name', new.name), jsonb_build_array('Email or phone', new.reach),
      jsonb_build_array('Business', new.business), jsonb_build_array('They want help with', new.need)), new.reach);
  else
    perform public.notify_owner('New newsletter sign-up', 'New newsletter sign-up', jsonb_build_array(jsonb_build_array('Email', new.email)), new.email);
  end if;
  return null;
exception when others then
  raise warning 'email not sent: %', sqlerrm;
  return null;
end $$;

create or replace trigger notify_booking after insert on public.bookings for each row execute function public.notify_new_entry();
create or replace trigger notify_message after insert on public.messages for each row execute function public.notify_new_entry();
create or replace trigger notify_subscriber after insert on public.subscribers for each row execute function public.notify_new_entry();

-- Try it:  select public.send_test_email();
create or replace function public.send_test_email() returns text
language plpgsql security definer set search_path = '' as $$
begin
  perform public.notify_owner('Test from your 7 Agent website', 'Your website emails work', '[["Next","Real bookings and messages will arrive just like this."]]');
  return 'Sent to Resend. Check your inbox and spam folder in a minute.';
end $$;

-- website visitors can't call any of these
revoke execute on function public.mail_safe(text), public.notify_owner(text, text, jsonb, text), public.notify_new_entry(), public.send_test_email() from public, anon, authenticated;
