-- =============================================================================
-- Zap Pro Connect — Migration 0002: identity and condominium tenancy
-- Phase 01. See docs/DATABASE_SCHEMA.md and docs/PERMISSIONS_MATRIX.md.
--
-- Creates:
--   * public.profiles           — one row per staff auth user (role, scope, active flag)
--   * public.condominiums       — tenant boundary for all operational data
--   * public.user_condominiums  — explicit condominium assignments
--   * private.* access helpers  — the single source of truth used by RLS
--   * RLS policies + explicit grants for the three tables
--
-- Business rules enforced here (docs/BUSINESS_RULES.md):
--   BR-01 admins access all condominiums
--   BR-02 supervisors access only assigned condominiums
--   BR-03 coordinators default to all condominiums
--   BR-04 a coordinator may instead be restricted to assigned condominiums
--   BR-05/06 scope 'all' is evaluated dynamically (new condominiums included)
--
-- Non-destructive: only CREATE / ALTER ... ENABLE RLS / GRANT / REVOKE statements.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- profiles
-- -----------------------------------------------------------------------------
create table public.profiles (
  id                uuid primary key references auth.users (id) on delete restrict,
  full_name         text not null
                    check (char_length(btrim(full_name)) between 1 and 200),
  -- Copy of auth.users.email for display/search by admins. Changed only
  -- server-side (Edge Function, service role) together with auth.users.
  email             text not null
                    check (char_length(email) between 3 and 320 and position('@' in email) > 1),
  phone             text check (phone is null or char_length(phone) <= 40),
  role              public.app_role not null,
  -- Filled by trigger when omitted: admin/coordinator -> 'all', supervisor -> 'assigned'.
  condominium_scope public.condominium_scope not null,
  is_active         boolean not null default true,
  deactivated_at    timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  created_by        uuid references public.profiles (id) on delete set null,

  constraint profiles_scope_matches_role check (
       (role = 'admin'      and condominium_scope = 'all')
    or (role = 'supervisor' and condominium_scope = 'assigned')
    or (role = 'coordinator')
  ),
  constraint profiles_deactivation_consistent check (
    is_active = (deactivated_at is null)
  )
);

comment on table public.profiles is
  'Staff profile (admin, coordinator, supervisor). Residents never have profiles. '
  'Rows are deactivated, never deleted, to preserve audit attribution.';

create unique index profiles_email_lower_key on public.profiles (lower(email));
create index profiles_role_active_idx on public.profiles (role) where is_active;

-- BR-03: default scope per role.
create function private.profiles_apply_defaults()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.condominium_scope is null then
    new.condominium_scope := case new.role
      when 'supervisor' then 'assigned'::public.condominium_scope
      else 'all'::public.condominium_scope
    end;
  end if;
  return new;
end;
$$;

create trigger profiles_apply_defaults
  before insert or update of role on public.profiles
  for each row execute function private.profiles_apply_defaults();

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- condominiums
-- -----------------------------------------------------------------------------
create table public.condominiums (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(btrim(name)) between 1 and 200),
  address     text check (address is null or char_length(address) <= 500),
  is_active   boolean not null default true,
  archived_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  created_by  uuid references public.profiles (id) on delete set null,

  constraint condominiums_archive_consistent check (is_active = (archived_at is null))
);

comment on table public.condominiums is
  'Tenant boundary. Every operational row carries condominium_id. Archived, never deleted.';

create index condominiums_active_name_idx on public.condominiums (name) where is_active;

create trigger condominiums_set_updated_at
  before update on public.condominiums
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- user_condominiums
-- -----------------------------------------------------------------------------
create table public.user_condominiums (
  user_id        uuid not null references public.profiles (id) on delete cascade,
  condominium_id uuid not null references public.condominiums (id) on delete cascade,
  created_at     timestamptz not null default now(),
  created_by     uuid references public.profiles (id) on delete set null,
  primary key (user_id, condominium_id)
);

comment on table public.user_condominiums is
  'Explicit condominium assignments. Effective only for profiles with condominium_scope = ''assigned''; '
  'ignored (but retained) while a coordinator has scope ''all''.';

create index user_condominiums_condominium_idx on public.user_condominiums (condominium_id);

-- Assignments are meaningless for admins; reject them to keep data clean.
create function private.user_condominiums_validate()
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
  return new;
end;
$$;

create trigger user_condominiums_validate
  before insert or update on public.user_condominiums
  for each row execute function private.user_condominiums_validate();

-- -----------------------------------------------------------------------------
-- Access helpers (single source of truth for RLS)
--
-- SECURITY DEFINER so they can read profiles/user_condominiums regardless of the
-- caller's RLS, STABLE so Postgres can cache them per statement, and they read
-- the *database* (not JWT claims) so role changes and deactivation take effect on
-- the very next request (session revocation, BR-17).
-- Policies call them as `(select private.fn())` so they are evaluated once per
-- statement (initPlan) rather than per row.
-- -----------------------------------------------------------------------------
create function private.current_app_role()
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select p.role
  from public.profiles p
  where p.id = auth.uid() and p.is_active;
$$;

create function private.is_active_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.is_active
  );
$$;

create function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.current_app_role() = 'admin', false);
$$;

create function private.has_all_condominiums()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.is_active and p.condominium_scope = 'all'
  );
$$;

create function private.can_access_condominium(target_condominium_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.is_active
      and (
        p.condominium_scope = 'all'
        or exists (
          select 1 from public.user_condominiums uc
          where uc.user_id = p.id and uc.condominium_id = target_condominium_id
        )
      )
  );
$$;

-- Returns the set of condominium ids the caller may access. Intended for
-- set-based policies on large tables:  condominium_id in (select private.accessible_condominium_ids())
create function private.accessible_condominium_ids()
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
  where uc.user_id = auth.uid() and p.is_active and p.condominium_scope = 'assigned';
$$;

revoke all on function
  private.current_app_role(),
  private.is_active_staff(),
  private.is_admin(),
  private.has_all_condominiums(),
  private.can_access_condominium(uuid),
  private.accessible_condominium_ids()
from public;

grant execute on function
  private.current_app_role(),
  private.is_active_staff(),
  private.is_admin(),
  private.has_all_condominiums(),
  private.can_access_condominium(uuid),
  private.accessible_condominium_ids()
to authenticated, service_role;

revoke all on function
  private.profiles_apply_defaults(),
  private.user_condominiums_validate()
from public;

-- -----------------------------------------------------------------------------
-- profiles: privileged-column guard and last-admin protection
-- -----------------------------------------------------------------------------
-- Non-admin staff may update only their own full_name and phone. Admins may also
-- change role/scope/active state. email is excluded from client grants entirely
-- (changed only server-side together with auth.users).
--
-- SECURITY INVOKER on purpose: `current_user` must be the caller's role
-- (inside a SECURITY DEFINER function it would be the function owner).
-- Server-side roles (service_role, migration owner) are trusted.
create function private.profiles_guard_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') and not private.is_admin() then
    if new.role              is distinct from old.role
    or new.condominium_scope is distinct from old.condominium_scope
    or new.is_active         is distinct from old.is_active
    or new.deactivated_at    is distinct from old.deactivated_at then
      raise exception 'Only administrators can change role, condominium scope or activation state.'
        using errcode = 'insufficient_privilege';
    end if;
  end if;
  return new;
end;
$$;

-- Never leave the platform without an active administrator.
create function private.profiles_protect_last_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.role = 'admin' and old.is_active
     and (new.role <> 'admin' or not new.is_active)
     and not exists (
       select 1 from public.profiles p
       where p.role = 'admin' and p.is_active and p.id <> old.id
     ) then
    raise exception 'Cannot demote or deactivate the last active administrator.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

revoke all on function
  private.profiles_guard_update(),
  private.profiles_protect_last_admin()
from public;

create trigger profiles_guard_update
  before update on public.profiles
  for each row execute function private.profiles_guard_update();

create trigger profiles_protect_last_admin
  before update on public.profiles
  for each row execute function private.profiles_protect_last_admin();

-- -----------------------------------------------------------------------------
-- Grants (explicit; never rely on Supabase default grants)
-- -----------------------------------------------------------------------------
revoke all on table public.profiles, public.condominiums, public.user_condominiums
  from anon, authenticated;

grant select on table public.profiles to authenticated;
grant update (full_name, phone, role, condominium_scope, is_active, deactivated_at)
  on table public.profiles to authenticated;
-- No INSERT/DELETE for clients: profiles are created by the admin user-management
-- Edge Function (service role) right after auth.admin.createUser(), and are never deleted.

grant select, insert, update on table public.condominiums to authenticated;
-- No DELETE: condominiums are archived.

grant select, insert, delete on table public.user_condominiums to authenticated;

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
alter table public.profiles          enable row level security;
alter table public.condominiums      enable row level security;
alter table public.user_condominiums enable row level security;

-- profiles
create policy profiles_select_self_or_admin
  on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.is_admin()));

create policy profiles_update_self_or_admin
  on public.profiles for update to authenticated
  using      ((id = (select auth.uid()) and (select private.is_active_staff())) or (select private.is_admin()))
  with check ((id = (select auth.uid()) and (select private.is_active_staff())) or (select private.is_admin()));

-- condominiums
create policy condominiums_select_accessible
  on public.condominiums for select to authenticated
  using (private.can_access_condominium(id));

create policy condominiums_insert_admin
  on public.condominiums for insert to authenticated
  with check ((select private.is_admin()));

create policy condominiums_update_admin
  on public.condominiums for update to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

-- user_condominiums
create policy user_condominiums_select_own_or_admin
  on public.user_condominiums for select to authenticated
  using (
    (user_id = (select auth.uid()) and (select private.is_active_staff()))
    or (select private.is_admin())
  );

create policy user_condominiums_insert_admin
  on public.user_condominiums for insert to authenticated
  with check ((select private.is_admin()));

create policy user_condominiums_delete_admin
  on public.user_condominiums for delete to authenticated
  using ((select private.is_admin()));
