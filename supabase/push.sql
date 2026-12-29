-- Simba: Push-Erinnerungen, wenn Augentropfen fällig und noch nicht eingetragen sind.
-- Einmal im Supabase-Dashboard unter "SQL Editor" ausführen, NACH setup.sql.
-- Mehrfaches Ausführen ist unschädlich.
--
-- Was hier passiert:
--   1. Tabellen für Push-Abos (ein Eintrag pro Handy), Versand-Protokoll und Einstellungen
--   2. RPCs für die App: simba_push_key, simba_push_subscribe, simba_push_unsubscribe
--   3. Zeitplan: alle 10 Minuten ruft die Datenbank die Edge Function "simba-push-reminder" auf.
--      Die rechnet selbst in Europe/Berlin und schickt nur, wenn eine Gabe überfällig ist.
--
-- Geheime Werte (Cron-Passwort, VAPID-Schlüssel) liegen nur in simba_push_config.
-- Die Tabelle ist für die App gesperrt; nur die Edge Function (service_role) liest sie.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- ---------- Tabellen ----------

-- Ein Push-Abo pro Gerät. Gehört zu einer Person aus simba_accounts.
create table if not exists public.simba_push_subscriptions (
  endpoint     text primary key,
  name         text not null references public.simba_accounts (name) on update cascade on delete cascade,
  p256dh       text not null,
  auth         text not null,
  user_agent   text,
  created_at   timestamptz not null default now(),
  last_ok_at   timestamptz
);
create index if not exists simba_push_subscriptions_name on public.simba_push_subscriptions (name);

-- Welche Erinnerung schon rausging (damit nichts doppelt kommt)
create table if not exists public.simba_push_log (
  slot_key   text not null,          -- wie simba_gaben.slot_key, z. B. 2026-12-19_a_0
  stufe      int  not null,          -- 1 = erste Erinnerung, 2 = Nachfass
  gesendet   int  not null default 0,
  created_at timestamptz not null default now(),
  primary key (slot_key, stufe)
);

-- Einstellungen und Geheimnisse (genau eine Zeile)
create table if not exists public.simba_push_config (
  id               int primary key default 1 check (id = 1),
  cron_secret      text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  vapid_public     text,             -- wird von der Edge Function beim ersten Lauf erzeugt
  vapid_private    text,
  updated_at       timestamptz not null default now()
);
insert into public.simba_push_config (id) values (1) on conflict (id) do nothing;

alter table public.simba_push_subscriptions enable row level security;
alter table public.simba_push_log           enable row level security;
alter table public.simba_push_config        enable row level security;
revoke all on public.simba_push_subscriptions, public.simba_push_log, public.simba_push_config
  from anon, authenticated;
-- Neuere Supabase-Projekte geben service_role keine Tabellenrechte mehr automatisch.
-- Die Edge Function braucht sie, um Plan, Gaben und Abos zu lesen und das Protokoll zu schreiben.
grant select, insert, update, delete on public.simba_push_subscriptions, public.simba_push_log, public.simba_push_config
  to service_role;
grant select on public.simba_accounts, public.simba_plan, public.simba_gaben, public.simba_oma to service_role;

-- ---------- RPCs für die App ----------

-- Öffentlicher VAPID-Schlüssel (darf jeder kennen), null solange die Edge Function noch nie lief
create or replace function public.simba_push_key()
returns text language sql stable security definer set search_path = public as $$
  select vapid_public from public.simba_push_config where id = 1;
$$;

-- Gerät für Erinnerungen anmelden. p_sub ist PushSubscription.toJSON():
-- { endpoint, keys: { p256dh, auth } }
create or replace function public.simba_push_subscribe(p_code text, p_sub jsonb, p_agent text default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_name text := public.simba_who(p_code);
begin
  if v_name is null then return false; end if;
  if coalesce(p_sub->>'endpoint', '') !~ '^https://'
     or coalesce(p_sub->'keys'->>'p256dh', '') = ''
     or coalesce(p_sub->'keys'->>'auth', '') = '' then
    return false;
  end if;
  insert into public.simba_push_subscriptions (endpoint, name, p256dh, auth, user_agent)
  values (p_sub->>'endpoint', v_name, p_sub->'keys'->>'p256dh', p_sub->'keys'->>'auth', left(p_agent, 300))
  on conflict (endpoint) do update
    set name = excluded.name, p256dh = excluded.p256dh, auth = excluded.auth,
        user_agent = excluded.user_agent;
  return true;
end $$;

-- Gerät abmelden
create or replace function public.simba_push_unsubscribe(p_code text, p_endpoint text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if public.simba_who(p_code) is null then return false; end if;
  delete from public.simba_push_subscriptions where endpoint = p_endpoint;
  return found;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'simba_push_key()', 'simba_push_subscribe(text,jsonb,text)', 'simba_push_unsubscribe(text,text)'
  ] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon', f);
  end loop;
end $$;

-- ---------- Zeitplan ----------
-- Alle 10 Minuten die Edge Function anstoßen. Solange sie noch nicht deployed ist,
-- schlägt der Aufruf einfach fehl, ohne Schaden.

select cron.unschedule('simba-push-reminder')
where exists (select 1 from cron.job where jobname = 'simba-push-reminder');

select cron.schedule(
  'simba-push-reminder',
  '*/10 * * * *',
  $$
  select net.http_post(
    url     := 'https://poimcgtiggtaopgmuzgr.supabase.co/functions/v1/simba-push-reminder',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select cron_secret from public.simba_push_config where id = 1)
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 20000
  );
  $$
);

-- Alte Protokoll-Einträge nach 30 Tagen aufräumen (einmal nachts)
select cron.unschedule('simba-push-log-cleanup')
where exists (select 1 from cron.job where jobname = 'simba-push-log-cleanup');
select cron.schedule('simba-push-log-cleanup', '17 3 * * *',
  $$ delete from public.simba_push_log where created_at < now() - interval '30 days' $$);

-- ---------- Fehlersuche ----------
-- Beim Öffnen meldet die App kurz, wie es um die Erinnerungen auf dem Gerät steht
-- (Erlaubnis, Abo vorhanden, installiert). So lässt sich nachvollziehen, wann ein Handy sein Abo verliert.
create table if not exists public.simba_push_diag (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  name        text not null,
  permission  text,
  has_sub     boolean,
  endpoint    text,              -- nur das Ende, zum Wiedererkennen
  was_on      boolean,
  standalone  boolean,
  user_agent  text
);
alter table public.simba_push_diag enable row level security;
revoke all on public.simba_push_diag from anon, authenticated;
grant select, insert, delete on public.simba_push_diag to service_role;
grant usage, select on sequence public.simba_push_diag_id_seq to service_role;

create or replace function public.simba_push_diag(p_code text, p_info jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_name text := public.simba_who(p_code);
begin
  if v_name is null or jsonb_typeof(p_info) <> 'object' then return; end if;
  insert into public.simba_push_diag (name, permission, has_sub, endpoint, was_on, standalone, user_agent)
  values (v_name, left(p_info->>'permission', 20), (p_info->>'has_sub')::boolean, right(p_info->>'endpoint', 12),
          (p_info->>'was_on')::boolean, (p_info->>'standalone')::boolean, left(p_info->>'ua', 300));
end $$;
revoke all on function public.simba_push_diag(text, jsonb) from public;
grant execute on function public.simba_push_diag(text, jsonb) to anon;

select cron.unschedule('simba-push-diag-cleanup')
where exists (select 1 from cron.job where jobname = 'simba-push-diag-cleanup');
select cron.schedule('simba-push-diag-cleanup', '27 3 * * *',
  $$ delete from public.simba_push_diag where at < now() - interval '30 days' $$);
