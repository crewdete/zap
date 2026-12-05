-- =============================================================================
-- Phase 04 — Condominium building structure (A2)
--
-- A condominium's physical structure is a vertical stack of levels:
--   * exactly one TÉRREO (kind 'ground', position 0) — created automatically,
--     never moved, duplicated or archived;
--   * floors ('floor')      — always above TÉRREO (position > 0);
--   * garages ('garage')    — below or above TÉRREO, never above any floor;
--   * leisure areas ('leisure') — named by ADM, anywhere except TÉRREO's slot.
-- Numbers are NOT stored: they follow position (view condominium_level_labels):
--   floors 1º, 2º, … upward from TÉRREO; garages GARAGEM 1, 2, … upward and
--   GARAGEM -1, -2, … downward, counted outward from TÉRREO (owner decision).
-- Environments (elevator, gym, …) may be placed on one level, or on none
-- ("Todo o condomínio") — owner decision, Phase 04.
--
-- Writes go only through admin RPCs that rewrite the whole order atomically;
-- a deferred constraint trigger re-validates the rules at commit.
-- Non-destructive: removed levels are archived, never deleted.
-- =============================================================================

create type public.level_kind as enum ('ground', 'floor', 'garage', 'leisure');

create table public.condominium_levels (
  id             uuid primary key default gen_random_uuid(),
  condominium_id uuid not null references public.condominiums (id) on delete restrict,
  kind           public.level_kind not null,
  -- Leisure areas only: the name ADM gives them (e.g. "COBERTURA").
  name           text check (name is null or char_length(btrim(name)) between 1 and 60),
  -- 0 = TÉRREO, > 0 above, < 0 below. NULL once archived.
  position       integer,
  is_active      boolean not null default true,
  archived_at    timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  created_by     uuid references public.profiles (id) on delete set null,

  constraint condominium_levels_archive_consistent check (is_active = (archived_at is null)),
  constraint condominium_levels_position_when_active check (is_active = (position is not null)),
  constraint condominium_levels_ground_at_zero check ((kind = 'ground') = (position is not distinct from 0)),
  constraint condominium_levels_name_rule check ((kind = 'leisure') = (name is not null)),
  constraint condominium_levels_condominium_id_key unique (condominium_id, id),
  -- Deferrable so a reorder can swap positions inside one transaction. NULLs (archived) never clash.
  constraint condominium_levels_position_key unique (condominium_id, position) deferrable initially deferred
);

comment on table public.condominium_levels is
  'Physical structure of a condominium (TÉRREO, floors, garages, leisure areas). Archived, never deleted.';

create unique index condominium_levels_one_ground on public.condominium_levels (condominium_id)
  where kind = 'ground';

create trigger condominium_levels_set_updated_at
  before update on public.condominium_levels
  for each row execute function private.set_updated_at();

-- kind and condominium never change.
create function private.condominium_levels_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.kind is distinct from old.kind or new.condominium_id is distinct from old.condominium_id then
    raise exception 'The kind and condominium of a level cannot change.' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

revoke all on function private.condominium_levels_guard() from public;

create trigger condominium_levels_guard
  before update on public.condominium_levels
  for each row execute function private.condominium_levels_guard();

-- Ordering rules, validated at commit for every condominium touched.
create function private.check_condominium_structure(p_condominium_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lowest_floor integer;
begin
  if (select count(*) from public.condominium_levels
       where condominium_id = p_condominium_id and kind = 'ground' and is_active) <> 1 then
    raise exception 'A condominium has exactly one TÉRREO.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.condominium_levels
              where condominium_id = p_condominium_id and is_active and kind = 'floor' and position <= 0) then
    raise exception 'Floors must be above TÉRREO.' using errcode = 'check_violation';
  end if;
  select min(position) into v_lowest_floor from public.condominium_levels
   where condominium_id = p_condominium_id and is_active and kind = 'floor';
  if v_lowest_floor is not null and exists (
    select 1 from public.condominium_levels
     where condominium_id = p_condominium_id and is_active and kind = 'garage' and position > v_lowest_floor
  ) then
    raise exception 'A garage cannot be above a floor.' using errcode = 'check_violation';
  end if;
end;
$$;

create function private.condominium_levels_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_condominium_structure(new.condominium_id);
  return null;
end;
$$;

revoke all on function private.check_condominium_structure(uuid), private.condominium_levels_check() from public;

create constraint trigger condominium_levels_check
  after insert or update on public.condominium_levels
  deferrable initially deferred
  for each row execute function private.condominium_levels_check();

create trigger condominium_levels_audit
  after insert or update or delete on public.condominium_levels
  for each row execute function private.audit_row_change('id', 'condominium_id');

-- Every condominium starts with exactly one TÉRREO.
create function private.condominiums_create_ground()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.condominium_levels (condominium_id, kind, position, created_by)
  values (new.id, 'ground', 0, new.created_by);
  return null;
end;
$$;

revoke all on function private.condominiums_create_ground() from public;

create trigger condominiums_create_ground
  after insert on public.condominiums
  for each row execute function private.condominiums_create_ground();

-- Numbers follow position. security_invoker: the caller's RLS on condominium_levels applies.
create view public.condominium_level_labels
with (security_invoker = true) as
select
  l.id,
  l.condominium_id,
  l.kind,
  l.name,
  l.position,
  case
    when l.kind = 'floor' then
      row_number() over (partition by l.condominium_id, l.kind order by l.position)
    when l.kind = 'garage' and l.position > 0 then
      row_number() over (partition by l.condominium_id, l.kind, (l.position > 0) order by l.position)
    when l.kind = 'garage' then
      -row_number() over (partition by l.condominium_id, l.kind, (l.position > 0) order by l.position desc)
  end::integer as number
from public.condominium_levels l
where l.is_active;

comment on view public.condominium_level_labels is
  'Active levels with their position-derived number: floors 1..n upward; garages 1..n above and -1..-n below TÉRREO.';

-- -----------------------------------------------------------------------------
-- Environments may sit on one level (optional).
-- -----------------------------------------------------------------------------
alter table public.environments
  add column level_id uuid,
  add constraint environments_level_fkey foreign key (condominium_id, level_id)
    references public.condominium_levels (condominium_id, id) on delete restrict;

comment on column public.environments.level_id is
  'Optional level of the structure the environment is on; NULL = whole condominium (e.g. an elevator).';

create index environments_level_idx on public.environments (level_id) where level_id is not null;

create or replace function private.environments_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.condominium_id is distinct from old.condominium_id then
    raise exception 'An environment cannot be moved to another condominium.'
      using errcode = 'check_violation';
  end if;
  if tg_op = 'INSERT' and exists (
    select 1 from public.condominiums c where c.id = new.condominium_id and not c.is_active
  ) then
    raise exception 'Cannot add an environment to an inactive condominium.'
      using errcode = 'check_violation';
  end if;
  if new.level_id is not null
     and (tg_op = 'INSERT' or new.level_id is distinct from old.level_id)
     and not exists (select 1 from public.condominium_levels l where l.id = new.level_id and l.is_active) then
    raise exception 'The level is archived.' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

grant insert (level_id) on table public.environments to authenticated;
grant update (level_id) on table public.environments to authenticated;

-- -----------------------------------------------------------------------------
-- Grants / RLS: read with condominium access; writes only through the RPCs below.
-- -----------------------------------------------------------------------------
revoke all on table public.condominium_levels from anon, authenticated;
grant select on table public.condominium_levels to authenticated;
revoke all on table public.condominium_level_labels from anon, authenticated;
grant select on table public.condominium_level_labels to authenticated;

alter table public.condominium_levels enable row level security;

create policy condominium_levels_select_accessible
  on public.condominium_levels for select to authenticated
  using (private.can_access_condominium(condominium_id));

-- -----------------------------------------------------------------------------
-- RPCs
-- -----------------------------------------------------------------------------
-- Rewrites the whole structure of a condominium. p_levels lists the levels from TOP to
-- BOTTOM: [{ "id": uuid | null, "kind": "ground|floor|garage|leisure", "name": text }].
-- Exactly one entry is TÉRREO (kind ground; its id may be omitted). Entries without id are
-- created; active levels missing from the list are archived (refused while an active
-- environment is on them).
create function public.admin_save_condominium_structure(p_condominium_id uuid, p_levels jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count   integer;
  v_ground  integer;
  v_ground_id uuid;
  v_item    jsonb;
  v_index   integer := 0;
  v_kind    public.level_kind;
  v_name    text;
  v_id      uuid;
  v_ids     uuid[] := '{}';
begin
  if not private.is_admin() then
    raise exception 'Administrators only.' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.condominiums where id = p_condominium_id) then
    raise exception 'Condominium not found.' using errcode = 'no_data_found';
  end if;
  if jsonb_typeof(p_levels) is distinct from 'array' or jsonb_array_length(p_levels) > 300 then
    raise exception 'Invalid structure.' using errcode = 'check_violation';
  end if;

  v_count := jsonb_array_length(p_levels);
  select count(*) into v_ground from jsonb_array_elements(p_levels) e where e ->> 'kind' = 'ground';
  if v_ground <> 1 then
    raise exception 'A condominium has exactly one TÉRREO.' using errcode = 'check_violation';
  end if;
  select (o - 1)::integer into v_ground from jsonb_array_elements(p_levels) with ordinality a(e, o)
   where e ->> 'kind' = 'ground';
  select id into v_ground_id from public.condominium_levels
   where condominium_id = p_condominium_id and kind = 'ground';

  -- Positions are reassigned one by one; the unique constraint is checked at commit.
  for v_item in select e from jsonb_array_elements(p_levels) e loop
    begin
      v_kind := (v_item ->> 'kind')::public.level_kind;
    exception when others then
      raise exception 'Invalid level kind.' using errcode = 'check_violation';
    end;
    v_name := case when v_kind = 'leisure' then nullif(btrim(coalesce(v_item ->> 'name', '')), '') end;
    if v_kind = 'leisure' and (v_name is null or char_length(v_name) > 60) then
      raise exception 'A leisure area needs a name of up to 60 characters.' using errcode = 'check_violation';
    end if;

    if v_kind = 'ground' then
      v_id := v_ground_id;
    elsif nullif(v_item ->> 'id', '') is not null then
      begin
        v_id := (v_item ->> 'id')::uuid;
      exception when others then
        raise exception 'Invalid level id.' using errcode = 'check_violation';
      end;
      if v_id = any (v_ids) then
        raise exception 'A level appears twice.' using errcode = 'check_violation';
      end if;
      update public.condominium_levels
         set position = v_ground - v_index, name = v_name
       where id = v_id and condominium_id = p_condominium_id and kind = v_kind and is_active;
      if not found then
        raise exception 'Level not found in this condominium.' using errcode = 'no_data_found';
      end if;
    else
      insert into public.condominium_levels (condominium_id, kind, name, position, created_by)
      values (p_condominium_id, v_kind, v_name, v_ground - v_index, auth.uid())
      returning id into v_id;
    end if;
    v_ids := v_ids || v_id;
    v_index := v_index + 1;
  end loop;

  -- Archive levels that are no longer in the structure.
  if exists (
    select 1 from public.environments e
    join public.condominium_levels l on l.id = e.level_id
    where l.condominium_id = p_condominium_id and l.is_active and not (l.id = any (v_ids)) and e.is_active
  ) then
    raise exception 'A level with active environments cannot be removed.' using errcode = 'foreign_key_violation';
  end if;
  update public.condominium_levels
     set is_active = false, archived_at = now(), position = null
   where condominium_id = p_condominium_id and is_active and not (id = any (v_ids));
  if v_count <> array_length(v_ids, 1) then
    raise exception 'Invalid structure.' using errcode = 'check_violation';
  end if;
  -- Validate now (clear error for the caller); the deferred trigger re-checks at commit.
  perform private.check_condominium_structure(p_condominium_id);
end;
$$;

-- Creates a condominium together with its structure (one transaction). The TÉRREO is
-- created by trigger; p_levels follows admin_save_condominium_structure.
create function public.admin_create_condominium(p_name text, p_address text, p_levels jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not private.is_admin() then
    raise exception 'Administrators only.' using errcode = 'insufficient_privilege';
  end if;
  insert into public.condominiums (name, address, created_by)
  values (btrim(p_name), nullif(btrim(coalesce(p_address, '')), ''), auth.uid())
  returning id into v_id;
  if p_levels is not null then
    perform public.admin_save_condominium_structure(v_id, p_levels);
  end if;
  return v_id;
end;
$$;

revoke all on function
  public.admin_save_condominium_structure(uuid, jsonb),
  public.admin_create_condominium(text, text, jsonb)
from public, anon;
grant execute on function
  public.admin_save_condominium_structure(uuid, jsonb),
  public.admin_create_condominium(text, text, jsonb)
to authenticated;

-- -----------------------------------------------------------------------------
-- Backfill (last: its deferred checks must not block the DDL above)
-- -----------------------------------------------------------------------------
-- Existing condominiums get their TÉRREO (additive backfill).
insert into public.condominium_levels (condominium_id, kind, position, created_by)
select c.id, 'ground', 0, c.created_by
from public.condominiums c
where not exists (select 1 from public.condominium_levels l where l.condominium_id = c.id and l.kind = 'ground');
