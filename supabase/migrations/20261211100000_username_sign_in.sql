-- =============================================================================
-- ZAP PRO | CONNECT — username sign-in without e-mail (docs/AUTHENTICATION.md)
--
-- ADDITIVE ONLY. No table or column is dropped, no row is deleted or rewritten except the
-- one-time backfill of the NEW column profiles.username. Existing e-mail values are kept.
--
--  1. profiles.username: unique sign-in name (lower case, 3–32 chars). Existing profiles get a
--     username derived from the local part of their e-mail (deduplicated with a suffix).
--     profiles.email becomes optional: new accounts have no e-mail at all.
--  2. Only administrators may change a username (guard trigger), like role/scope/status.
--  3. Sign-in attempt ledger (private) + service-role-only RPCs used by the auth-login Edge
--     Function: per-username lockout and per-IP limit, applied identically to unknown
--     usernames so responses never reveal whether an account exists.
--  4. Supabase Auth never sends e-mail: a Send Email hook that discards every message.
--     (Accounts are created and reset by administrators through the Admin API.)
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Username
-- ---------------------------------------------------------------------------
alter table public.profiles alter column email drop not null;

alter table public.profiles add column username text;

-- Base name derived from an e-mail address (or any text): lower case, allowed characters only,
-- starts with a letter/digit, 3..32 characters.
create function private.username_base(p_source text)
returns text
language sql
immutable
set search_path = ''
as $$
  with b as (
    select coalesce(nullif(regexp_replace(regexp_replace(lower(split_part(coalesce(p_source, ''), '@', 1)),
                                                         '[^a-z0-9._-]', '', 'g'),
                                          '^[._-]+', ''), ''),
                    'user') as v
  )
  select left(case when length(v) < 3 then rpad(v, 3, '0') else v end, 32) from b;
$$;

-- First free username for a base: base, base2, base3, ... (kept within 32 characters).
create function private.username_available(p_base text, p_exclude uuid default null)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_candidate text := p_base;
  v_n int := 1;
begin
  while exists (select 1 from public.profiles p
                where p.username = v_candidate and p.id is distinct from p_exclude) loop
    v_n := v_n + 1;
    v_candidate := left(p_base, 32 - length(v_n::text)) || v_n::text;
  end loop;
  return v_candidate;
end;
$$;

revoke all on function private.username_base(text), private.username_available(text, uuid) from public;

-- Backfill, oldest profile first so the earliest account keeps the plain name. The profile
-- triggers (audit, session revocation, push revocation, ...) are suspended for this one-time
-- data fill of the new column only: it is not a user action and must not revoke anything.
alter table public.profiles disable trigger user;
do $$
declare
  r record;
begin
  for r in select id, email from public.profiles where username is null order by created_at, id loop
    update public.profiles
       set username = private.username_available(private.username_base(r.email), r.id)
     where id = r.id;
  end loop;
end;
$$;
alter table public.profiles enable trigger user;

alter table public.profiles alter column username set not null;
alter table public.profiles add constraint profiles_username_format
  check (username ~ '^[a-z0-9][a-z0-9._-]{2,31}$');
create unique index profiles_username_key on public.profiles (username);

-- Rows inserted without a username (legacy callers, test fixtures) get one derived from the
-- e-mail; the administrator path always supplies it explicitly.
create function private.profiles_default_username()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.username is null then
    new.username := private.username_available(private.username_base(coalesce(new.email, new.full_name)), new.id);
  else
    new.username := lower(btrim(new.username));
  end if;
  return new;
end;
$$;
revoke all on function private.profiles_default_username() from public;

create trigger profiles_default_username
  before insert on public.profiles
  for each row execute function private.profiles_default_username();

grant select (username) on table public.profiles to authenticated;
grant insert (username), update (username) on table public.profiles to authenticated;

-- Non-administrators may not change their username (nor anything else administrative).
create or replace function private.profiles_guard_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if not private.is_admin() then
      if new.role                is distinct from old.role
      or new.condominium_scope   is distinct from old.condominium_scope
      or new.is_active           is distinct from old.is_active
      or new.deactivated_at      is distinct from old.deactivated_at
      or new.suspended_at        is distinct from old.suspended_at
      or new.suspension_reason   is distinct from old.suspension_reason
      or new.sessions_revoked_at is distinct from old.sessions_revoked_at
      or new.email               is distinct from old.email
      or new.username            is distinct from old.username then
        raise exception 'Only administrators can change role, condominium scope, account status, username or email.'
          using errcode = 'insufficient_privilege';
      end if;
    elsif old.id = auth.uid() then
      if new.role              is distinct from old.role
      or new.condominium_scope is distinct from old.condominium_scope
      or new.is_active         is distinct from old.is_active
      or new.suspended_at      is distinct from old.suspended_at then
        raise exception 'Administrators cannot change their own role, scope or account status.'
          using errcode = 'insufficient_privilege';
      end if;
    end if;
  end if;
  if new.username is distinct from old.username then
    new.username := lower(btrim(new.username));
  end if;
  return new;
end;
$$;

-- Account creation by an administrator: username instead of e-mail (the Auth user behind it
-- is created by the admin-users Edge Function with a private, undeliverable address).
create function public.admin_create_account_profile(
  p_user_id uuid,
  p_full_name text,
  p_username text,
  p_phone text,
  p_role public.app_role,
  p_scope public.condominium_scope,
  p_condominium_ids uuid[]
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Administrators only.' using errcode = 'insufficient_privilege';
  end if;

  insert into public.profiles (id, full_name, username, email, phone, role, condominium_scope, created_by)
  values (p_user_id, btrim(p_full_name), lower(btrim(p_username)), null, nullif(btrim(p_phone), ''),
          p_role,
          case when p_role = 'admin' then 'all'::public.condominium_scope else p_scope end,
          auth.uid());

  if exists (select 1 from public.profiles where id = p_user_id and condominium_scope = 'assigned') then
    insert into public.user_condominiums (user_id, condominium_id, created_by)
    select p_user_id, c, auth.uid()
    from unnest(coalesce(p_condominium_ids, '{}')) as c
    on conflict do nothing;
  end if;
end;
$$;
revoke all on function public.admin_create_account_profile(uuid, text, text, text, public.app_role, public.condominium_scope, uuid[]) from public, anon;
grant execute on function public.admin_create_account_profile(uuid, text, text, text, public.app_role, public.condominium_scope, uuid[]) to authenticated;

-- The e-mail based creation path is retired (no invitations exist any more).
revoke execute on function public.admin_create_staff_profile(uuid, text, text, text, public.app_role, public.condominium_scope, uuid[]) from authenticated;

-- ---------------------------------------------------------------------------
-- 3. Sign-in attempts (auth-login Edge Function only)
-- ---------------------------------------------------------------------------
create table private.login_attempts (
  id bigint generated always as identity primary key,
  username text not null,
  ip_hash text not null,
  success boolean not null,
  created_at timestamptz not null default now()
);
create index login_attempts_username_idx on private.login_attempts (username, created_at desc);
create index login_attempts_ip_idx on private.login_attempts (ip_hash, created_at desc);
alter table private.login_attempts enable row level security;
revoke all on table private.login_attempts from public, anon, authenticated;

-- Limits (also documented in docs/AUTHENTICATION.md):
--   5 failed attempts for one username within 15 minutes → that username is locked for 15 min
--  30 failed attempts from one client IP within 15 minutes → that IP is blocked for 15 min
create function public.zpc_login_begin(p_username text, p_ip_hash text)
returns table (allowed boolean, retry_after_seconds integer, auth_email text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_username text := lower(btrim(coalesce(p_username, '')));
  v_window interval := interval '15 minutes';
  v_last timestamptz;
  v_count int;
  v_email text;
begin
  select count(*), max(a.created_at) into v_count, v_last
    from private.login_attempts a
   where a.username = v_username and not a.success and a.created_at > now() - v_window;
  if v_count >= 5 then
    return query select false, greatest(1, ceil(extract(epoch from (v_last + v_window - now())))::int), null::text;
    return;
  end if;

  select count(*), max(a.created_at) into v_count, v_last
    from private.login_attempts a
   where a.ip_hash = p_ip_hash and not a.success and a.created_at > now() - v_window;
  if v_count >= 30 then
    return query select false, greatest(1, ceil(extract(epoch from (v_last + v_window - now())))::int), null::text;
    return;
  end if;

  select u.email into v_email
    from public.profiles p
    join auth.users u on u.id = p.id
   where p.username = v_username;

  if v_email is null then
    -- Unknown username: spend about the same time as a password check would (bcrypt cost 10).
    perform extensions.crypt(v_username, extensions.gen_salt('bf', 10));
  end if;

  return query select true, 0, v_email;
end;
$$;

create function public.zpc_login_record(p_username text, p_ip_hash text, p_success boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_username text := lower(btrim(coalesce(p_username, '')));
begin
  if p_success then
    delete from private.login_attempts where username = v_username and not success;
  else
    insert into private.login_attempts (username, ip_hash, success) values (v_username, p_ip_hash, false);
  end if;
  delete from private.login_attempts where created_at < now() - interval '1 day';
end;
$$;

revoke all on function public.zpc_login_begin(text, text), public.zpc_login_record(text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.zpc_login_begin(text, text), public.zpc_login_record(text, text, boolean)
  to service_role;

-- Administrators may clear a lockout (used when they reset a password).
create function public.admin_clear_login_lockout(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Administrators only.' using errcode = 'insufficient_privilege';
  end if;
  delete from private.login_attempts a
   using public.profiles p
   where p.id = p_user_id and a.username = p.username and not a.success;
end;
$$;
revoke all on function public.admin_clear_login_lockout(uuid) from public, anon;
grant execute on function public.admin_clear_login_lockout(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. No e-mail from Supabase Auth
-- ---------------------------------------------------------------------------
-- The Send Email Auth hook replaces Supabase Auth's mailer entirely. With it enabled
-- (supabase/config.jsonc; production: dashboard → Authentication → Hooks → Send Email →
-- Postgres function public.zpc_send_email_discard) no message is ever handed to SMTP.
-- It reports success without sending anything, so a recovery / e-mail change /
-- reauthentication request answers exactly as for an unknown address (no account
-- enumeration). Any token GoTrue stores for such a request is never delivered to anyone.
create function public.zpc_send_email_discard(event jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select '{}'::jsonb;
$$;
revoke all on function public.zpc_send_email_discard(jsonb) from public, anon, authenticated;
grant execute on function public.zpc_send_email_discard(jsonb) to supabase_auth_admin;
