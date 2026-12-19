-- Simba: Augentropfen-Plan und Oma-Kalender
-- Einmal im Supabase-Dashboard unter "SQL Editor" ausführen. Mehrfaches Ausführen ist unschädlich.
-- Läuft im selben Projekt wie die Karteikarten-App; alle Tabellen beginnen mit simba_.
--
-- Die App (öffentlicher Schlüssel, Rolle "anon") darf die Tabellen NICHT direkt lesen oder schreiben.
-- Sie ruft nur die Funktionen simba_* auf, und jede prüft zuerst den Login-Code.
-- Ganz unten werden die Logins der Familie mit zufälligen Codes angelegt und angezeigt.

create table if not exists public.simba_accounts (
  code       text primary key check (code = lower(btrim(code)) and code <> ''),
  name       text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.simba_plan (
  id         int primary key default 1 check (id = 1),
  plan       jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.simba_gaben (
  slot_key   text primary key,               -- z. B. 2026-12-19_a_0
  day        date not null,
  drop_id    text not null check (drop_id in ('a', 'b')),
  slot       int  not null check (slot between 0 and 11),
  soll       text not null,                  -- geplante Uhrzeit, z. B. 08:00
  by_name    text not null,
  given_at   timestamptz not null default now()
);
create index if not exists simba_gaben_day on public.simba_gaben (day);

create table if not exists public.simba_oma (
  id         uuid primary key default gen_random_uuid(),
  von        date not null,
  bis        date not null check (bis >= von),
  notiz      text not null default '' check (length(notiz) <= 200),
  by_name    text not null,
  created_at timestamptz not null default now()
);
create index if not exists simba_oma_bis on public.simba_oma (bis);

alter table public.simba_accounts enable row level security;
alter table public.simba_plan     enable row level security;
alter table public.simba_gaben    enable row level security;
alter table public.simba_oma      enable row level security;
revoke all on public.simba_accounts, public.simba_plan, public.simba_gaben, public.simba_oma from anon, authenticated;

-- Name zum Login-Code, sonst null
create or replace function public.simba_who(p_code text)
returns text language sql stable security definer set search_path = public as $$
  select name from public.simba_accounts where code = lower(btrim(p_code));
$$;
revoke all on function public.simba_who(text) from public, anon, authenticated;

-- Anmelden: { name } oder null
create or replace function public.simba_login(p_code text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', name) from public.simba_accounts where code = lower(btrim(p_code));
$$;

-- Alles, was die App anzeigt: Plan, Familie, Tropfen seit p_since, Oma-Termine ab p_oma_since
create or replace function public.simba_state(p_code text, p_since date, p_oma_since date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_name text := public.simba_who(p_code);
begin
  if v_name is null then return null; end if;
  return jsonb_build_object(
    'name',   v_name,
    'plan',   (select plan from public.simba_plan where id = 1),
    'people', coalesce((select jsonb_agg(name order by created_at, name) from public.simba_accounts), '[]'::jsonb),
    'gaben',  coalesce((select jsonb_agg(jsonb_build_object(
                  'key', slot_key, 'day', day, 'drop', drop_id, 'slot', slot, 'soll', soll,
                  'by', by_name, 'at', given_at))
                from public.simba_gaben where day >= p_since), '[]'::jsonb),
    'oma',    coalesce((select jsonb_agg(jsonb_build_object(
                  'id', id, 'von', von, 'bis', bis, 'notiz', notiz, 'by', by_name) order by von)
                from public.simba_oma where bis >= p_oma_since), '[]'::jsonb)
  );
end $$;

-- Tropfen eintragen (überschreibt einen vorhandenen Eintrag für dieselbe Gabe nicht)
create or replace function public.simba_give(p_code text, p_day date, p_drop text, p_slot int, p_soll text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_name text := public.simba_who(p_code); v_key text; v_row public.simba_gaben;
begin
  if v_name is null then return null; end if;
  v_key := p_day::text || '_' || p_drop || '_' || p_slot;
  insert into public.simba_gaben (slot_key, day, drop_id, slot, soll, by_name)
  values (v_key, p_day, p_drop, p_slot, p_soll, v_name)
  on conflict (slot_key) do nothing;
  select * into v_row from public.simba_gaben where slot_key = v_key;
  return jsonb_build_object('key', v_row.slot_key, 'by', v_row.by_name, 'at', v_row.given_at);
end $$;

-- Tropfen-Eintrag löschen
create or replace function public.simba_undo(p_code text, p_key text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if public.simba_who(p_code) is null then return false; end if;
  delete from public.simba_gaben where slot_key = p_key;
  return found;
end $$;

-- Oma-Termin eintragen
create or replace function public.simba_oma_add(p_code text, p_von date, p_bis date, p_notiz text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_name text := public.simba_who(p_code); v_id uuid;
begin
  if v_name is null or p_bis < p_von then return null; end if;
  insert into public.simba_oma (von, bis, notiz, by_name)
  values (p_von, p_bis, left(coalesce(btrim(p_notiz), ''), 200), v_name)
  returning id into v_id;
  return v_id;
end $$;

-- Oma-Termin löschen
create or replace function public.simba_oma_delete(p_code text, p_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if public.simba_who(p_code) is null then return false; end if;
  delete from public.simba_oma where id = p_id;
  return found;
end $$;

-- Tropfen-Plan speichern (Namen der Sorten, Uhrzeiten, Kulanzzeit)
create or replace function public.simba_plan_save(p_code text, p_plan jsonb)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if public.simba_who(p_code) is null then return false; end if;
  if p_plan is null or jsonb_typeof(p_plan) <> 'object' or jsonb_typeof(p_plan->'drops') <> 'array' then
    return false;
  end if;
  insert into public.simba_plan (id, plan, updated_at) values (1, p_plan, now())
  on conflict (id) do update set plan = excluded.plan, updated_at = now();
  return true;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'simba_login(text)', 'simba_state(text,date,date)', 'simba_give(text,date,text,int,text)',
    'simba_undo(text,text)', 'simba_oma_add(text,date,date,text)', 'simba_oma_delete(text,uuid)',
    'simba_plan_save(text,jsonb)'
  ] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon', f);
  end loop;
end $$;

-- Logins der Familie: jeder bekommt einen zufälligen Code (Name + 4 Zeichen).
-- Das passiert nur beim allerersten Ausführen, solange die Tabelle noch leer ist.
-- Danach Logins im Table Editor verwalten (siehe README), damit umbenannte Logins nicht neu entstehen.
insert into public.simba_accounts (code, name)
select lower(n) || '-' || substr(md5(random()::text), 1, 4), n
from unnest(array['Mama', 'Papa', 'Mila', 'Silas']) as n
where not exists (select 1 from public.simba_accounts)
on conflict (name) do nothing;

-- Zeigt die Codes an. Gib jedem seinen Code (z. B. per WhatsApp).
select name, code from public.simba_accounts order by created_at, name;
