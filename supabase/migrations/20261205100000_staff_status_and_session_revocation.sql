-- =============================================================================
-- Zap Pro Connect — Phase 03: staff account status, effective session revocation,
-- staff-management RPCs.
-- See docs/STAFF_ADMINISTRATION.md, docs/PERMISSIONS_MATRIX.md, docs/BUSINESS_RULES.md.
--
-- 1. Account status. A staff account is ACTIVE, SUSPENDED (temporary, reason required)
--    or DEACTIVATED (left the company). Both blocked states revoke access immediately
--    and are reversible by an administrator (BR-17, BR-53).
-- 2. Effective revocation (closes the Phase 02 limitation). Every RLS helper now also
--    requires the caller's Auth session (JWT claim session_id) to still exist. Blocking
--    an account deletes its Auth sessions in the same transaction, so an access token
--    that has not expired yet stops working on the very next request (BR-54).
-- 3. Nobody changes their own role, scope or account status — administrators included
--    (BR-55); the platform keeps at least one usable administrator (BR-18).
-- 4. Active supervisors and assigned coordinators always have at least one assigned
--    condominium (BR-56), checked at commit time.
--
-- Non-destructive: ADD COLUMN / CREATE / CREATE OR REPLACE / GRANT only.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Status columns
-- -----------------------------------------------------------------------------
alter table public.profiles
  add column suspended_at        timestamptz,
  add column suspension_reason   text,
  add column sessions_revoked_at timestamptz,
  add constraint profiles_suspension_reason_required check (
    (suspended_at is null and suspension_reason is null)
    or (suspended_at is not null and char_length(btrim(suspension_reason)) between 1 and 500)
  ),
  add constraint profiles_suspension_only_when_active check (is_active or suspended_at is null);

comment on column public.profiles.suspended_at is
  'Set while the account is temporarily suspended (BR-53). Access is blocked like deactivation.';
comment on column public.profiles.sessions_revoked_at is
  'Last time an administrator ended all sessions of this user (audited).';

-- -----------------------------------------------------------------------------
-- 2. Session validity + effective access
-- -----------------------------------------------------------------------------
-- True when the JWT of the current request belongs to an Auth session that still
-- exists (signing out, revocation and blocking delete the session row).
create function private.current_session_is_valid()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.sessions s
    where s.id = case
                   when (auth.jwt() ->> 'session_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                   then (auth.jwt() ->> 'session_id')::uuid
                 end
      and s.user_id = auth.uid()
      and (s.not_after is null or s.not_after > now())
  );
$$;

-- The caller's profile id when the caller may use the application right now:
-- active, not suspended, with a live Auth session. Null otherwise.
create function private.effective_user_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.id
  from public.profiles p
  where p.id = auth.uid()
    and p.is_active
    and p.suspended_at is null
    and private.current_session_is_valid();
$$;

create or replace function private.current_app_role()
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select p.role from public.profiles p where p.id = private.effective_user_id();
$$;

create or replace function private.is_active_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.effective_user_id() is not null;
$$;

create or replace function private.has_all_condominiums()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = private.effective_user_id() and p.condominium_scope = 'all'
  );
$$;

create or replace function private.can_access_condominium(target_condominium_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = private.effective_user_id()
      and (
        p.condominium_scope = 'all'
        or exists (
          select 1 from public.user_condominiums uc
          where uc.user_id = p.id and uc.condominium_id = target_condominium_id
        )
      )
  );
$$;

create or replace function private.accessible_condominium_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id
  from public.condominiums c
  where private.has_all_condominiums()
  union
  select uc.condominium_id
  from public.user_condominiums uc
  join public.profiles p on p.id = uc.user_id
  where p.id = private.effective_user_id() and p.condominium_scope = 'assigned';
$$;

revoke all on function private.current_session_is_valid(), private.effective_user_id() from public;
grant execute on function private.current_session_is_valid(), private.effective_user_id()
  to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Guards
-- -----------------------------------------------------------------------------
-- Replaces the Phase 01 guard. Non-admins may change only full_name, phone and their
-- own preferred_locale. Administrators may change other users' privileged columns,
-- but never their own role, scope or status (BR-55).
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
      or new.email               is distinct from old.email then
        raise exception 'Only administrators can change role, condominium scope, account status or email.'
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
  return new;
end;
$$;

-- Replaces the Phase 01 version: a suspended administrator is not usable either.
create or replace function private.profiles_protect_last_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.role = 'admin' and old.is_active and old.suspended_at is null
     and (new.role <> 'admin' or not new.is_active or new.suspended_at is not null)
     and not exists (
       select 1 from public.profiles p
       where p.role = 'admin' and p.is_active and p.suspended_at is null and p.id <> old.id
     ) then
    raise exception 'Cannot demote, suspend or deactivate the last active administrator.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- Blocking an account (or an explicit "end sessions") deletes its Auth sessions, which
-- also invalidates their refresh tokens (FK cascade) and — through
-- private.current_session_is_valid() — every access token issued for them.
create function private.profiles_revoke_sessions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (old.is_active and not new.is_active)
     or (old.suspended_at is null and new.suspended_at is not null)
     or (new.sessions_revoked_at is distinct from old.sessions_revoked_at) then
    delete from auth.sessions where user_id = new.id;
  end if;
  return null;
end;
$$;

create trigger profiles_revoke_sessions
  after update on public.profiles
  for each row execute function private.profiles_revoke_sessions();

-- BR-56: active supervisors / assigned coordinators need at least one condominium.
-- Deferred to commit so a profile and its assignments can be written together.
create function private.check_staff_assignments(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.profiles p
    where p.id = p_user_id and p.is_active and p.condominium_scope = 'assigned'
      and not exists (select 1 from public.user_condominiums uc where uc.user_id = p.id)
  ) then
    raise exception 'An active field supervisor or assigned coordinator needs at least one assigned condominium.'
      using errcode = 'check_violation';
  end if;
end;
$$;

create function private.profiles_require_assignments()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_staff_assignments(new.id);
  return null;
end;
$$;

create function private.user_condominiums_require_remaining()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_staff_assignments(old.user_id);
  return null;
end;
$$;

create constraint trigger profiles_require_assignments
  after insert or update on public.profiles
  deferrable initially deferred
  for each row execute function private.profiles_require_assignments();

create constraint trigger user_condominiums_require_remaining
  after delete on public.user_condominiums
  deferrable initially deferred
  for each row execute function private.user_condominiums_require_remaining();

-- Replaces the Phase 01 version: also reject new assignments to an archived condominium.
create or replace function private.user_condominiums_validate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.profiles p where p.id = new.user_id and p.role = 'admin') then
    raise exception 'Administrators cannot receive condominium assignments (they access all condominiums).'
      using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.condominiums c where c.id = new.condominium_id and not c.is_active) then
    raise exception 'Cannot assign an inactive condominium.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

revoke all on function
  private.profiles_revoke_sessions(),
  private.check_staff_assignments(uuid),
  private.profiles_require_assignments(),
  private.user_condominiums_require_remaining()
from public;

-- -----------------------------------------------------------------------------
-- 4. Grants and policies for staff management by administrators
-- -----------------------------------------------------------------------------
grant insert (id, full_name, email, phone, role, condominium_scope, created_by)
  on table public.profiles to authenticated;
grant update (email, suspended_at, suspension_reason, sessions_revoked_at)
  on table public.profiles to authenticated;

create policy profiles_insert_admin
  on public.profiles for insert to authenticated
  with check ((select private.is_admin()));

-- -----------------------------------------------------------------------------
-- 5. RPCs (SECURITY INVOKER: they run with the caller's privileges, so RLS, column
--    grants and the guards above apply unchanged; they only make multi-row changes
--    atomic).
-- -----------------------------------------------------------------------------

-- Creates the profile of an Auth user that the admin-users Edge Function has just
-- invited, together with its condominium assignments, in one transaction.
create function public.admin_create_staff_profile(
  p_user_id         uuid,
  p_full_name       text,
  p_email           text,
  p_phone           text,
  p_role            public.app_role,
  p_scope           public.condominium_scope,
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

  insert into public.profiles (id, full_name, email, phone, role, condominium_scope, created_by)
  values (p_user_id, btrim(p_full_name), lower(btrim(p_email)), nullif(btrim(p_phone), ''),
          p_role, p_scope, auth.uid());

  if p_role <> 'admin' then
    insert into public.user_condominiums (user_id, condominium_id, created_by)
    select p_user_id, c, auth.uid()
    from unnest(coalesce(p_condominium_ids, '{}')) as c
    on conflict do nothing;
  end if;
end;
$$;

-- Replaces role, scope and assignment set of a staff member atomically.
create function public.admin_set_staff_access(
  p_user_id         uuid,
  p_role            public.app_role,
  p_scope           public.condominium_scope,
  p_condominium_ids uuid[]
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_ids uuid[] := case when p_role = 'admin' then '{}'::uuid[] else coalesce(p_condominium_ids, '{}') end;
begin
  if not private.is_admin() then
    raise exception 'Administrators only.' using errcode = 'insufficient_privilege';
  end if;

  -- Admins never hold assignments (BR-20): remove them before a promotion.
  delete from public.user_condominiums
   where user_id = p_user_id and not (condominium_id = any (v_ids));

  update public.profiles
     set role = p_role,
         condominium_scope = case when p_role = 'admin' then 'all'::public.condominium_scope
                                  when p_role = 'supervisor' then 'assigned'::public.condominium_scope
                                  else p_scope end
   where id = p_user_id;
  if not found then
    raise exception 'Staff member not found.' using errcode = 'no_data_found';
  end if;

  insert into public.user_condominiums (user_id, condominium_id, created_by)
  select p_user_id, c, auth.uid() from unnest(v_ids) as c
  on conflict do nothing;
end;
$$;

-- Changes the account status. Blocking deletes the user's sessions (trigger above).
-- The admin-users Edge Function calls this with the administrator's JWT and then
-- applies the matching Auth ban / unban.
create function public.admin_set_staff_status(
  p_user_id uuid,
  p_status  text,     -- 'active' | 'suspended' | 'deactivated'
  p_reason  text default null
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Administrators only.' using errcode = 'insufficient_privilege';
  end if;
  if p_status not in ('active', 'suspended', 'deactivated') then
    raise exception 'Invalid status %.', p_status using errcode = 'invalid_parameter_value';
  end if;
  if p_status = 'suspended' and char_length(btrim(coalesce(p_reason, ''))) = 0 then
    raise exception 'A reason is required to suspend an account.' using errcode = 'check_violation';
  end if;

  update public.profiles
     set is_active         = (p_status <> 'deactivated'),
         deactivated_at    = case when p_status = 'deactivated' then coalesce(deactivated_at, now()) end,
         suspended_at      = case when p_status = 'suspended' then coalesce(suspended_at, now()) end,
         suspension_reason = case when p_status = 'suspended' then btrim(p_reason) end
   where id = p_user_id;
  if not found then
    raise exception 'Staff member not found.' using errcode = 'no_data_found';
  end if;
end;
$$;

-- Ends every session of a user without changing the account status.
create function public.admin_revoke_staff_sessions(p_user_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Administrators only.' using errcode = 'insufficient_privilege';
  end if;
  update public.profiles set sessions_revoked_at = now() where id = p_user_id;
  if not found then
    raise exception 'Staff member not found.' using errcode = 'no_data_found';
  end if;
end;
$$;

-- Sign-in facts kept by Auth (invitation accepted? last sign-in?), for the admin UI.
create function public.admin_staff_auth_status()
returns table (user_id uuid, invited_at timestamptz, confirmed_at timestamptz,
               last_sign_in_at timestamptz, banned_until timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.invited_at, u.email_confirmed_at, u.last_sign_in_at, u.banned_until
  from auth.users u
  join public.profiles p on p.id = u.id
  where private.is_admin();
$$;

revoke all on function
  public.admin_create_staff_profile(uuid, text, text, text, public.app_role, public.condominium_scope, uuid[]),
  public.admin_set_staff_access(uuid, public.app_role, public.condominium_scope, uuid[]),
  public.admin_set_staff_status(uuid, text, text),
  public.admin_revoke_staff_sessions(uuid),
  public.admin_staff_auth_status()
from public, anon;

grant execute on function
  public.admin_create_staff_profile(uuid, text, text, text, public.app_role, public.condominium_scope, uuid[]),
  public.admin_set_staff_access(uuid, public.app_role, public.condominium_scope, uuid[]),
  public.admin_set_staff_status(uuid, text, text),
  public.admin_revoke_staff_sessions(uuid),
  public.admin_staff_auth_status()
to authenticated;
