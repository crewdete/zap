-- =============================================================================
-- Phase 04 — Product corrections to Phase 03 (part 1)
--
--   A1. One fixed resident form. QR form templates are retired WITHOUT deleting
--       anything: the template tables stay, read-only, as history; QR Codes keep
--       their identifiers, condominium/environment and their historical template
--       reference, but new QR Codes have no template and nothing can change one.
--   A3. TODOS for both operational roles. A field supervisor (encarregado) may
--       now have the permanent "all condominiums" scope, exactly like a general
--       coordinator (owner decision, Phase 04; BR-02 updated). TODOS and
--       individual assignments are mutually exclusive (no contradictory state).
--
-- Additive / non-destructive: no table, column or row is dropped; only
-- constraints are relaxed, grants revoked and functions replaced.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- A3. Scope rules
-- -----------------------------------------------------------------------------
-- Was: admin ⇒ all; supervisor ⇒ assigned; coordinator ⇒ either.
-- Now: admin ⇒ all; supervisor and coordinator ⇒ either.
alter table public.profiles drop constraint profiles_scope_matches_role;
alter table public.profiles add constraint profiles_scope_matches_role
  check (role <> 'admin' or condominium_scope = 'all');

-- BR-56 (assigned scope needs ≥ 1 condominium) + BR-62 (scope "all" holds no
-- individual assignments). Checked at commit by the existing constraint triggers.
create or replace function private.check_staff_assignments(p_user_id uuid)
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
    raise exception 'An active staff member with individual condominiums needs at least one assigned condominium.'
      using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from public.profiles p
    where p.id = p_user_id and p.condominium_scope = 'all'
      and exists (select 1 from public.user_condominiums uc where uc.user_id = p.id)
  ) then
    raise exception 'A staff member with access to all condominiums (TODOS) cannot also hold individual assignments.'
      using errcode = 'check_violation';
  end if;
end;
$$;

create function private.user_condominiums_check_inserted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_staff_assignments(new.user_id);
  return null;
end;
$$;

revoke all on function private.user_condominiums_check_inserted() from public;

create constraint trigger user_condominiums_check_inserted
  after insert on public.user_condominiums
  deferrable initially deferred
  for each row execute function private.user_condominiums_check_inserted();

-- Replaces role, scope and assignment set atomically. Supervisors now honour p_scope.
-- Scope "all" (TODOS) removes individual assignments: TODOS supersedes them.
create or replace function public.admin_set_staff_access(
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
  v_scope public.condominium_scope :=
    case when p_role = 'admin' then 'all'::public.condominium_scope
         else coalesce(p_scope, 'assigned'::public.condominium_scope) end;
  v_ids uuid[] :=
    case when v_scope = 'all' then '{}'::uuid[] else coalesce(p_condominium_ids, '{}') end;
begin
  if not private.is_admin() then
    raise exception 'Administrators only.' using errcode = 'insufficient_privilege';
  end if;

  delete from public.user_condominiums
   where user_id = p_user_id and not (condominium_id = any (v_ids));

  update public.profiles
     set role = p_role,
         condominium_scope = v_scope
   where id = p_user_id;
  if not found then
    raise exception 'Staff member not found.' using errcode = 'no_data_found';
  end if;

  insert into public.user_condominiums (user_id, condominium_id, created_by)
  select p_user_id, c, auth.uid() from unnest(v_ids) as c
  on conflict do nothing;
end;
$$;

create or replace function public.admin_create_staff_profile(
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

  -- Individual assignments only for the "assigned" scope (TODOS holds none).
  if exists (select 1 from public.profiles where id = p_user_id and condominium_scope = 'assigned') then
    insert into public.user_condominiums (user_id, condominium_id, created_by)
    select p_user_id, c, auth.uid()
    from unnest(coalesce(p_condominium_ids, '{}')) as c
    on conflict do nothing;
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- A1. One fixed form: retire templates (kept as read-only history)
-- -----------------------------------------------------------------------------
alter table public.qr_codes
  alter column template_id drop not null,
  alter column template_version_id drop not null;

comment on column public.qr_codes.template_id is
  'Historical only (Phase 03). Since Phase 04 every QR Code opens the same fixed form; new QR Codes have no template and the value can no longer change.';
comment on column public.qr_codes.template_version_id is
  'Historical only (Phase 03); see template_id.';
comment on table public.qr_templates is
  'Retired in Phase 04 (one fixed resident form). Kept read-only as history; never deleted.';
comment on table public.qr_template_versions is
  'Retired in Phase 04. Kept read-only as history; never deleted.';
comment on table public.qr_template_environments is
  'Retired in Phase 04. Kept read-only as history; never deleted.';

-- QR Code guard: identity immutable (BR-08, BR-59); historical template reference frozen;
-- new QR Codes only for an active environment of an active condominium.
create or replace function private.qr_codes_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    select e.condominium_id into new.condominium_id
    from public.environments e where e.id = new.environment_id;
    new.template_id := null;
    new.template_version_id := null;
    if not exists (
      select 1 from public.environments e join public.condominiums c on c.id = e.condominium_id
      where e.id = new.environment_id and e.is_active and c.is_active
    ) then
      raise exception 'QR Codes can only be created for an active environment of an active condominium.'
        using errcode = 'check_violation';
    end if;
  else
    if new.public_token   is distinct from old.public_token
    or new.condominium_id is distinct from old.condominium_id
    or new.environment_id is distinct from old.environment_id then
      raise exception 'The identity of a QR Code (token, condominium, environment) cannot change.'
        using errcode = 'check_violation';
    end if;
    if new.template_id         is distinct from old.template_id
    or new.template_version_id is distinct from old.template_version_id then
      raise exception 'QR form templates were retired in Phase 04; the historical reference cannot change.'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

-- Template RPCs and writes are no longer available to anyone through the API.
revoke execute on function
  public.admin_create_template(text, text, jsonb),
  public.admin_save_template_version(uuid, jsonb, text),
  public.admin_set_qr_code_template(uuid, uuid)
from authenticated;

revoke update on table public.qr_templates from authenticated;
revoke insert, delete on table public.qr_template_environments from authenticated;
drop policy qr_templates_update_admin on public.qr_templates;
drop policy qr_template_environments_insert_admin on public.qr_template_environments;
drop policy qr_template_environments_delete_admin on public.qr_template_environments;

revoke insert on table public.qr_codes from authenticated;
revoke insert (template_id) on table public.qr_codes from authenticated;
grant insert (environment_id, label, created_by) on table public.qr_codes to authenticated;
