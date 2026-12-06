-- =============================================================================
-- Phase 08 — Condominium structure correction and parent-child hierarchy
-- (docs/CONDOMINIUM_MANAGEMENT.md § 2, docs/BUSINESS_RULES.md BR-68…BR-80).
--
-- Definitive structural model (owner decision, Phase 08; replaces the Phase 04 "Garagem ±N"):
--   * vertical stack: all garages BELOW TÉRREO (position < 0), exactly one TÉRREO (0),
--     all floors ABOVE TÉRREO (position > 0) — enforced per row and per condominium;
--   * numbers follow position: floors 1º, 2º, … upward; garages GARAGEM -1, -2, … downward;
--     never a positive garage number;
--   * leisure areas are independent structural levels: no position in the vertical stack,
--     their own order (sort_order), never numbered, never affecting floor/garage numbers.
-- Hierarchy: structural level = parent, environment = child (exactly one level, no
-- grandchildren). Every environment has exactly one parent (level_id NOT NULL); there is no
-- parentless ("Todo o condomínio") environment. Children are optional and created by ADM only.
-- Child names are unique per parent among ACTIVE children (archived ones never block).
-- Concurrency: condominiums.structure_version; a structure save must name the version it
-- was based on, otherwise it is refused (ZP409) instead of overwriting another ADM's change.
--
-- Data safety: no row is deleted. The migration first REFUSES (and lists the records) if any
-- existing data cannot be converted unambiguously: an active garage above TÉRREO, or an
-- environment without a level. Leisure areas keep their relative order (top → bottom).
-- Floor and garage positions are compacted without changing any number.
-- =============================================================================

-- ----------------------------------------------------------------- 0. pre-checks (stop and report)
do $$
declare
  v_list text;
begin
  select string_agg(format('%s (condominium %s, level %s, position %s)', c.name, c.id, l.id, l.position), E'\n')
    into v_list
  from public.condominium_levels l join public.condominiums c on c.id = l.condominium_id
  where l.kind = 'garage' and l.is_active and l.position > 0;
  if v_list is not null then
    raise exception E'Phase 08 migration refused: garages above TÉRREO need an ADM decision:\n%', v_list
      using errcode = 'check_violation';
  end if;

  select string_agg(format('%s / %s (environment %s)', c.name, e.name, e.id), E'\n')
    into v_list
  from public.environments e join public.condominiums c on c.id = e.condominium_id
  where e.level_id is null;
  if v_list is not null then
    raise exception E'Phase 08 migration refused: environments without a parent level need an ADM decision:\n%', v_list
      using errcode = 'check_violation';
  end if;

  select string_agg(format('%s / %s (environment %s)', c.name, e.name, e.id), E'\n')
    into v_list
  from public.environments e
  join public.condominiums c on c.id = e.condominium_id
  join public.condominium_levels l on l.id = e.level_id
  where e.is_active and not l.is_active;
  if v_list is not null then
    raise exception E'Phase 08 migration refused: active environments on removed levels:\n%', v_list
      using errcode = 'check_violation';
  end if;
end $$;

-- ----------------------------------------------------------------- 1. levels: leisure order, side rules
alter table public.condominium_levels add column sort_order integer;

comment on column public.condominium_levels.sort_order is
  'Leisure areas only: their own order (1 = first). NULL for vertical levels and archived rows.';
comment on column public.condominium_levels.position is
  'Vertical levels only: 0 = TÉRREO, > 0 floors (above), < 0 garages (below). NULL for leisure areas and archived rows.';

alter table public.condominium_levels drop constraint condominium_levels_position_when_active;

-- Leisure areas leave the vertical stack, keeping their relative order (top → bottom).
with ranked as (
  select id, row_number() over (partition by condominium_id order by position desc) as rn
  from public.condominium_levels
  where kind = 'leisure' and is_active
)
update public.condominium_levels l
   set sort_order = r.rn, position = null
  from ranked r
 where l.id = r.id;

-- Compact floor (1..n) and garage (-1..-n) positions; numbers are unchanged (they follow order).
with ranked as (
  select id,
         case when kind = 'floor'
              then row_number() over (partition by condominium_id, kind order by position)
              else -row_number() over (partition by condominium_id, kind order by position desc)
         end as p
  from public.condominium_levels
  where kind in ('floor', 'garage') and is_active
)
update public.condominium_levels l
   set position = r.p
  from ranked r
 where l.id = r.id and l.position is distinct from r.p;

-- Fire the deferred structure checks of the updates above now (ALTER TABLE refuses pending events).
set constraints all immediate;

alter table public.condominium_levels
  add constraint condominium_levels_position_rule
    check ((is_active and kind <> 'leisure') = (position is not null)),
  add constraint condominium_levels_sort_rule
    check ((is_active and kind = 'leisure') = (sort_order is not null)),
  add constraint condominium_levels_side_rule
    check (position is null
           or (kind = 'ground' and position = 0)
           or (kind = 'floor' and position > 0)
           or (kind = 'garage' and position < 0)),
  add constraint condominium_levels_sort_key unique (condominium_id, sort_order) deferrable initially deferred;

-- Per-condominium rules, re-checked at commit by the existing deferred constraint trigger.
create or replace function private.check_condominium_structure(p_condominium_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.condominium_levels
       where condominium_id = p_condominium_id and kind = 'ground' and is_active) <> 1 then
    raise exception 'A condominium has exactly one TÉRREO.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.condominium_levels
              where condominium_id = p_condominium_id and is_active and kind = 'floor' and position <= 0) then
    raise exception 'Floors must be above TÉRREO.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.condominium_levels
              where condominium_id = p_condominium_id and is_active and kind = 'garage' and position >= 0) then
    raise exception 'Garages must be below TÉRREO.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.condominium_levels
              where condominium_id = p_condominium_id and is_active and kind = 'leisure'
                and (position is not null or sort_order is null)) then
    raise exception 'Leisure areas are not part of the vertical stack.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.environments e
              join public.condominium_levels l on l.id = e.level_id
              where e.condominium_id = p_condominium_id and e.is_active and not l.is_active) then
    raise exception 'A level with active environments cannot be removed.' using errcode = 'foreign_key_violation';
  end if;
end;
$$;

-- Numbers follow position. Leisure areas: no number, their own sort_order.
create or replace view public.condominium_level_labels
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
    when l.kind = 'garage' then
      -row_number() over (partition by l.condominium_id, l.kind order by l.position desc)
  end::integer as number,
  l.sort_order
from public.condominium_levels l
where l.is_active;

comment on view public.condominium_level_labels is
  'Active levels: floors numbered 1..n upward from TÉRREO; garages -1..-n downward; leisure areas unnumbered (own sort_order).';

-- ----------------------------------------------------------------- 2. concurrency token
alter table public.condominiums add column structure_version bigint not null default 1;

comment on column public.condominiums.structure_version is
  'Optimistic-concurrency token of the building structure; changed only by admin_save_condominium_structure.';

create function private.condominiums_guard_structure_version()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.structure_version := 1;
  elsif new.structure_version is distinct from old.structure_version
        and coalesce(current_setting('zpc.structure_save', true), '') <> 'on' then
    raise exception 'The structure version is managed by the structure editor.' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

revoke all on function private.condominiums_guard_structure_version() from public;

create trigger condominiums_guard_structure_version
  before insert or update on public.condominiums
  for each row execute function private.condominiums_guard_structure_version();

-- ----------------------------------------------------------------- 3. environments: mandatory parent
alter table public.environments alter column level_id set not null;

comment on column public.environments.level_id is
  'Parent structural level (garage, TÉRREO, floor or leisure area). Mandatory: no parentless environments.';

-- Names: unique per parent among active children; archived children never block a new one.
drop index public.environments_name_key;
create unique index environments_parent_name_key
  on public.environments (level_id, lower(btrim(name)))
  where is_active;

-- The parent must be active when an environment is created, moved or reactivated. The level
-- row is locked (FOR SHARE) so this cannot race with a structure save archiving it
-- (admin_save_condominium_structure locks the condominium's levels FOR UPDATE first).
create or replace function private.environments_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_active boolean;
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
  if new.level_id is null then
    raise exception 'An environment must belong to a structural level.' using errcode = 'not_null_violation';
  end if;
  if new.is_active and (tg_op = 'INSERT'
                        or new.level_id is distinct from old.level_id
                        or not old.is_active) then
    select l.is_active into v_active
      from public.condominium_levels l
     where l.id = new.level_id and l.condominium_id = new.condominium_id
       for share;
    if not found then
      raise exception 'The level does not belong to this condominium.' using errcode = 'foreign_key_violation';
    end if;
    if not v_active then
      raise exception 'The level is archived.' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.environments_guard() from public;

-- ----------------------------------------------------------------- 4. structure save (versioned)
drop function public.admin_save_condominium_structure(uuid, jsonb);

-- Writes the structure. p_levels: [{ "id": uuid | null, "kind": "ground|floor|garage|leisure",
-- "name": text }]. Vertical entries (ground/floor/garage) are listed from TOP to BOTTOM: every
-- entry before TÉRREO must be a floor, every entry after it a garage. Leisure entries may sit
-- anywhere in the array: only their relative order matters (= the leisure order). Entries
-- without id are created; active levels missing from the list are archived (refused while an
-- active environment is on them). Called with the condominium's levels already locked.
create function private.write_condominium_structure(p_condominium_id uuid, p_levels jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count     integer;
  v_ground    integer;
  v_ground_id uuid;
  v_item      jsonb;
  v_index     integer := 0;
  v_leisure   integer := 0;
  v_seen_ground boolean := false;
  v_kind      public.level_kind;
  v_name      text;
  v_id        uuid;
  v_ids       uuid[] := '{}';
  v_position  integer;
begin
  if jsonb_typeof(p_levels) is distinct from 'array' or jsonb_array_length(p_levels) > 300 then
    raise exception 'Invalid structure.' using errcode = 'check_violation';
  end if;
  v_count := jsonb_array_length(p_levels);
  select count(*) into v_ground from jsonb_array_elements(p_levels) e where e ->> 'kind' = 'ground';
  if v_ground <> 1 then
    raise exception 'A condominium has exactly one TÉRREO.' using errcode = 'check_violation';
  end if;
  -- Index of TÉRREO among the vertical entries only.
  select count(*)::integer into v_ground
    from jsonb_array_elements(p_levels) with ordinality a(e, o)
   where e ->> 'kind' in ('floor', 'garage')
     and o < (select o2 from jsonb_array_elements(p_levels) with ordinality b(e2, o2) where e2 ->> 'kind' = 'ground');
  select id into v_ground_id from public.condominium_levels
   where condominium_id = p_condominium_id and kind = 'ground';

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
    if v_kind = 'garage' and not v_seen_ground then
      raise exception 'Garages must be below TÉRREO.' using errcode = 'check_violation';
    end if;
    if v_kind = 'floor' and v_seen_ground then
      raise exception 'Floors must be above TÉRREO.' using errcode = 'check_violation';
    end if;

    if v_kind = 'leisure' then
      v_leisure := v_leisure + 1;
      v_position := null;
    else
      v_position := v_ground - v_index;
      v_index := v_index + 1;
    end if;

    if v_kind = 'ground' then
      v_seen_ground := true;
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
         set position = v_position,
             sort_order = case when v_kind = 'leisure' then v_leisure end,
             name = v_name
       where id = v_id and condominium_id = p_condominium_id and kind = v_kind and is_active;
      if not found then
        raise exception 'Level not found in this condominium.' using errcode = 'no_data_found';
      end if;
    else
      insert into public.condominium_levels (condominium_id, kind, name, position, sort_order, created_by)
      values (p_condominium_id, v_kind, v_name, v_position,
              case when v_kind = 'leisure' then v_leisure end, auth.uid())
      returning id into v_id;
    end if;
    v_ids := v_ids || v_id;
  end loop;

  -- Archive levels that are no longer in the structure (never while they have active children).
  if exists (
    select 1 from public.environments e
    join public.condominium_levels l on l.id = e.level_id
    where l.condominium_id = p_condominium_id and l.is_active and not (l.id = any (v_ids)) and e.is_active
  ) then
    raise exception 'A level with active environments cannot be removed.' using errcode = 'foreign_key_violation';
  end if;
  update public.condominium_levels
     set is_active = false, archived_at = now(), position = null, sort_order = null
   where condominium_id = p_condominium_id and is_active and not (id = any (v_ids));
  if v_count <> array_length(v_ids, 1) then
    raise exception 'Invalid structure.' using errcode = 'check_violation';
  end if;
  perform private.check_condominium_structure(p_condominium_id);
end;
$$;

-- Public entry point: ADM only, optimistic concurrency. Returns the new structure_version.
create function public.admin_save_condominium_structure(
  p_condominium_id uuid, p_levels jsonb, p_expected_version bigint)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_version bigint;
begin
  if not private.is_admin() then
    raise exception 'Administrators only.' using errcode = 'insufficient_privilege';
  end if;
  select structure_version into v_version from public.condominiums
   where id = p_condominium_id for update;
  if not found then
    raise exception 'Condominium not found.' using errcode = 'no_data_found';
  end if;
  if p_expected_version is null or p_expected_version <> v_version then
    raise exception 'The structure was changed by someone else. Reload it before saving.'
      using errcode = 'ZP409';
  end if;
  -- Serialise with environment writes on these levels (see private.environments_guard).
  perform 1 from public.condominium_levels where condominium_id = p_condominium_id for update;
  perform private.write_condominium_structure(p_condominium_id, p_levels);
  perform set_config('zpc.structure_save', 'on', true);
  update public.condominiums set structure_version = v_version + 1 where id = p_condominium_id;
  perform set_config('zpc.structure_save', 'off', true);
  return v_version + 1;
end;
$$;

create or replace function public.admin_create_condominium(p_name text, p_address text, p_levels jsonb)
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
    perform private.write_condominium_structure(v_id, p_levels);
  end if;
  return v_id;
end;
$$;

revoke all on function private.write_condominium_structure(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.admin_save_condominium_structure(uuid, jsonb, bigint) from public, anon;
grant execute on function public.admin_save_condominium_structure(uuid, jsonb, bigint) to authenticated;

-- ----------------------------------------------------------------- 5. original vs current location
-- One definition for every screen: the location recorded at submission (immutable snapshot on
-- manifestations) and the environment's current place in the structure. security_invoker: the
-- caller's RLS on occurrences, manifestations, environments and levels applies.
create view public.occurrence_locations
with (security_invoker = true) as
select
  o.id                as occurrence_id,
  o.condominium_id,
  o.environment_id,
  m.environment_name  as original_environment_name,
  m.level_kind        as original_level_kind,
  m.level_number      as original_level_number,
  m.level_name        as original_level_name,
  e.name              as current_environment_name,
  e.is_active         as current_environment_active,
  l.kind              as current_level_kind,
  l.number            as current_level_number,
  l.name              as current_level_name,
  (m.environment_name is distinct from e.name
   or m.level_kind is distinct from l.kind
   or m.level_number is distinct from l.number
   or m.level_name is distinct from l.name) as location_changed
from public.occurrences o
join public.manifestations m on m.id = o.manifestation_id
join public.environments e on e.id = o.environment_id
left join public.condominium_level_labels l on l.id = e.level_id;

comment on view public.occurrence_locations is
  'Original (submission snapshot) and current location of each occurrence; location_changed when they differ.';

revoke all on table public.occurrence_locations from anon, authenticated;
grant select on table public.occurrence_locations to authenticated;

-- ----------------------------------------------------------------- 6. dashboard: environments with their parent
-- Same functions as Phase 06; environments (filter options and the by_environment table) now carry
-- their CURRENT parent level so two children with the same name are never confused.
create or replace function public.dashboard_filter_options()
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  perform private.dashboard_require();
  return jsonb_build_object(
    'condominiums', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'active', c.is_active)
                       order by c.is_active desc, c.name)
      from public.condominiums c), '[]'::jsonb),
    'environments', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name,
                                          'condominium_id', e.condominium_id, 'active', e.is_active,
                                          'level_kind', l.kind, 'level_number', l.number, 'level_name', l.name)
                       order by e.name)
      from public.environments e
      left join public.condominium_level_labels l on l.id = e.level_id), '[]'::jsonb),
    'supervisors', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.actor_id, 'name', x.actor_name) order by x.actor_name)
      from (
        select distinct on (e.actor_id) e.actor_id, e.actor_name
        from public.occurrence_events e
        where e.event_type = 'supervisor_status' and e.to_status = 'assumed' and e.actor_id is not null
        order by e.actor_id, e.created_at desc
      ) x), '[]'::jsonb),
    'coordinators', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.actor_id, 'name', x.actor_name) order by x.actor_name)
      from (
        select distinct on (e.actor_id) e.actor_id, e.actor_name
        from public.occurrence_events e
        where e.actor_role = 'coordinator' and e.actor_id is not null
          and (e.flow = 'coordinator' or e.event_type = 'reopened')
        order by e.actor_id, e.created_at desc
      ) x), '[]'::jsonb)
  );
end;
$$;

-- ----------------------------------------------------------------------------- summary
-- One call returns every dashboard section for the filters (docs/DASHBOARD.md § 3 defines
-- each metric). Durations are in seconds; every average comes with its sample size `n`.
--
-- The occurrence set S = occurrences whose resident submission (opened_at) falls in
-- [p_from, p_to) and that match every given filter. Each occurrence is one manifestation.
create or replace function public.dashboard_summary(
  p_from           timestamptz,
  p_to             timestamptz,
  p_condominium_id uuid default null,
  p_environment_id uuid default null,
  p_category       public.manifestation_category default null,
  p_supervisor_id  uuid default null,
  p_coordinator_id uuid default null,
  p_status         text default null,
  p_time_zone      text default 'America/Sao_Paulo'
)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_bucket text;
  v_result jsonb;
begin
  perform private.dashboard_require();
  if p_from is null or p_to is null or p_from >= p_to then
    raise exception 'invalid period' using errcode = '22023';
  end if;
  if p_to - p_from > interval '3700 days' then
    raise exception 'period too long' using errcode = '22023';
  end if;
  if p_status is not null and p_status not in
     ('open', 'closed', 'awaiting_ack', 'awaiting_field', 'awaiting_validation') then
    raise exception 'invalid status filter' using errcode = '22023';
  end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = p_time_zone) then
    raise exception 'invalid time zone' using errcode = '22023';
  end if;
  v_bucket := case when p_to - p_from <= interval '92 days' then 'day' else 'week' end;

  with s as (
    select o.*
    from public.occurrences o
    where o.opened_at >= p_from and o.opened_at < p_to
      and (p_condominium_id is null or o.condominium_id = p_condominium_id)
      and (p_environment_id is null or o.environment_id = p_environment_id)
      and (p_category is null or o.category = p_category)
      and (p_supervisor_id is null or o.assigned_to = p_supervisor_id)
      and (p_coordinator_id is null or exists (
            select 1 from public.occurrence_events e
            where e.occurrence_id = o.id and e.actor_id = p_coordinator_id
              and (e.flow = 'coordinator' or e.event_type = 'reopened')))
      and (p_status is null
           or (p_status = 'open' and o.closed_at is null)
           or (p_status = 'closed' and o.closed_at is not null)
           or (p_status = 'awaiting_ack' and o.closed_at is null and o.coordinator_status = 'notified')
           or (p_status = 'awaiting_field' and o.closed_at is null and o.supervisor_status <> 'completed'
               and not (o.supervisor_status = 'assumed' and o.coordinator_status = 'notified'))
           or (p_status = 'awaiting_validation' and o.closed_at is null and o.supervisor_status = 'completed'))
  ),
  ev as (
    select e.* from public.occurrence_events e join s on s.id = e.occurrence_id
  ),
  -- First ASSUMIDO per occurrence (there is no transfer, so there is at most one per cycle 1).
  assumed as (
    select e.occurrence_id, min(e.created_at) as at
    from ev e where e.event_type = 'supervisor_status' and e.to_status = 'assumed'
    group by e.occurrence_id
  ),
  first_completed as (
    select e.occurrence_id, min(e.created_at) as at
    from ev e where e.event_type = 'supervisor_status' and e.to_status = 'completed'
    group by e.occurrence_id
  ),
  first_ack as (
    select e.occurrence_id, min(e.created_at) as at
    from ev e where e.event_type = 'coordinator_status' and e.to_status = 'acknowledged'
    group by e.occurrence_id
  ),
  -- Every CONCLUÍDO with the start of that cycle's execution (EXECUÇÃO in cycle 1, the reopen
  -- in later cycles) and the validation of the same cycle, if any.
  completions as (
    select c.occurrence_id, c.cycle, c.actor_id, c.created_at as completed_at,
           (select max(x.created_at) from ev x
             where x.occurrence_id = c.occurrence_id and x.cycle = c.cycle and x.created_at <= c.created_at
               and ((x.event_type = 'supervisor_status' and x.to_status = 'in_execution')
                    or x.event_type = 'reopened')) as started_at,
           (select min(v.created_at) from ev v
             where v.occurrence_id = c.occurrence_id and v.cycle = c.cycle
               and v.event_type = 'coordinator_status' and v.to_status = 'completion_validated') as validated_at
    from ev c
    where c.event_type = 'supervisor_status' and c.to_status = 'completed'
  ),
  open_age as (
    select extract(epoch from (now() - s.opened_at)) as secs from s where s.closed_at is null
  ),
  waiting_validation as (
    select extract(epoch from (now() - max(c.completed_at))) as secs
    from s join completions c on c.occurrence_id = s.id and c.cycle = s.cycle
    where s.closed_at is null and s.supervisor_status = 'completed'
    group by s.id
  ),
  sup as (
    select s.assigned_to as id,
           count(*) as assumed,
           count(*) filter (where s.closed_at is null and s.supervisor_status in ('assumed', 'in_execution')) as in_progress,
           count(*) filter (where s.supervisor_status = 'completed') as completed,
           count(*) filter (where s.cycle > 1) as reopened,
           avg(extract(epoch from (a.at - s.opened_at))) as avg_assume,
           count(a.at) as n_assume
    from s left join assumed a on a.occurrence_id = s.id
    where s.assigned_to is not null
    group by s.assigned_to
  ),
  sup_exec as (
    select c.actor_id as id,
           avg(extract(epoch from (c.completed_at - c.started_at))) as avg_exec,
           count(*) as n_exec
    from completions c where c.started_at is not null
    group by c.actor_id
  ),
  names as (
    select distinct on (e.actor_id) e.actor_id, e.actor_name
    from ev e where e.actor_id is not null
    order by e.actor_id, e.created_at desc
  ),
  coord as (
    select e.actor_id as id,
           count(*) filter (where e.to_status = 'acknowledged') as acknowledged,
           count(*) filter (where e.to_status = 'monitoring') as monitoring,
           count(*) filter (where e.to_status = 'completion_validated') as validated,
           count(*) filter (where e.event_type = 'reopened') as reopened
    from ev e
    where e.actor_id is not null and e.actor_role = 'coordinator'
      and (e.flow = 'coordinator' or e.event_type = 'reopened')
    group by e.actor_id
  ),
  coord_ack as (
    select e.actor_id as id,
           avg(extract(epoch from (e.created_at - s.opened_at))) as avg_ack,
           count(*) as n_ack
    from ev e join s on s.id = e.occurrence_id
    where e.event_type = 'coordinator_status' and e.to_status = 'acknowledged'
    group by e.actor_id
  ),
  coord_val as (
    select v.actor_id as id,
           avg(extract(epoch from (v.created_at - c.completed_at))) as avg_val,
           count(*) as n_val
    from ev v
    join completions c on c.occurrence_id = v.occurrence_id and c.cycle = v.cycle
    where v.event_type = 'coordinator_status' and v.to_status = 'completion_validated'
    group by v.actor_id
  ),
  buckets as (
    select g::date as d
    from generate_series(
      date_trunc(v_bucket, p_from at time zone p_time_zone),
      date_trunc(v_bucket, (p_to - interval '1 microsecond') at time zone p_time_zone),
      ('1 ' || v_bucket)::interval) g
  )
  select jsonb_build_object(
    'period', jsonb_build_object('from', p_from, 'to', p_to, 'time_zone', p_time_zone, 'bucket', v_bucket),
    'generated_at', now(),
    'totals', (
      select jsonb_build_object(
        'manifestations', count(*),
        'open', count(*) filter (where s.closed_at is null),
        'closed', count(*) filter (where s.closed_at is not null),
        'awaiting_ack', count(*) filter (where s.closed_at is null and s.coordinator_status = 'notified'),
        'awaiting_field', count(*) filter (where s.closed_at is null and s.supervisor_status <> 'completed'
                                            and not (s.supervisor_status = 'assumed' and s.coordinator_status = 'notified')),
        'awaiting_validation', count(*) filter (where s.closed_at is null and s.supervisor_status = 'completed'),
        'reopened', count(*) filter (where s.cycle > 1))
      from s),
    'times', jsonb_build_object(
      'to_assume', (select jsonb_build_object('avg', avg(extract(epoch from (a.at - s.opened_at))),
                                              'median', percentile_cont(0.5) within group (order by extract(epoch from (a.at - s.opened_at))),
                                              'n', count(*))
                    from s join assumed a on a.occurrence_id = s.id),
      'to_ack', (select jsonb_build_object('avg', avg(extract(epoch from (f.at - s.opened_at))),
                                           'median', percentile_cont(0.5) within group (order by extract(epoch from (f.at - s.opened_at))),
                                           'n', count(*))
                 from s join first_ack f on f.occurrence_id = s.id),
      'to_completion', (select jsonb_build_object('avg', avg(extract(epoch from (f.at - s.opened_at))),
                                                  'median', percentile_cont(0.5) within group (order by extract(epoch from (f.at - s.opened_at))),
                                                  'n', count(*))
                        from s join first_completed f on f.occurrence_id = s.id),
      'execution', (select jsonb_build_object('avg', avg(extract(epoch from (c.completed_at - c.started_at))),
                                              'median', percentile_cont(0.5) within group (order by extract(epoch from (c.completed_at - c.started_at))),
                                              'n', count(*))
                    from completions c where c.started_at is not null),
      'awaiting_validation', (select jsonb_build_object('avg', avg(extract(epoch from (c.validated_at - c.completed_at))),
                                                        'median', percentile_cont(0.5) within group (order by extract(epoch from (c.validated_at - c.completed_at))),
                                                        'n', count(*))
                              from completions c where c.validated_at is not null)),
    'open_age', (select jsonb_build_object(
                   'lt_1d', count(*) filter (where secs < 86400),
                   'd1_3', count(*) filter (where secs >= 86400 and secs < 3 * 86400),
                   'd3_7', count(*) filter (where secs >= 3 * 86400 and secs < 7 * 86400),
                   'gt_7d', count(*) filter (where secs >= 7 * 86400),
                   'oldest', max(secs))
                 from open_age),
    'waiting_validation', (select jsonb_build_object('count', count(*), 'avg', avg(secs), 'oldest', max(secs))
                           from waiting_validation),
    'by_category', (
      select jsonb_agg(jsonb_build_object('category', k.code, 'total', coalesce(x.total, 0),
                                          'open', coalesce(x.open, 0), 'closed', coalesce(x.closed, 0))
                       order by k.ord)
      from unnest(enum_range(null::public.manifestation_category)) with ordinality as k(code, ord)
      left join (select s.category, count(*) as total,
                        count(*) filter (where s.closed_at is null) as open,
                        count(*) filter (where s.closed_at is not null) as closed
                 from s group by s.category) x on x.category = k.code),
    'by_environment', coalesce((
      select jsonb_agg(row_to_json(r)::jsonb order by r.total desc, r.environment)
      from (
        select s.environment_id, e.name as environment, c.name as condominium, s.condominium_id,
               l.kind as level_kind, l.number as level_number, l.name as level_name,
               count(*) as total,
               count(*) filter (where s.closed_at is null) as open,
               count(*) filter (where s.category = 'cleaning_reinforcement') as cleaning_reinforcement,
               count(*) filter (where s.category = 'caretaking_attention') as caretaking_attention,
               count(*) filter (where s.category = 'improvement_suggestion') as improvement_suggestion,
               count(*) filter (where s.category = 'compliment') as compliment,
               max(s.opened_at) as last_at
        from s
        join public.environments e on e.id = s.environment_id
        join public.condominiums c on c.id = s.condominium_id
        left join public.condominium_level_labels l on l.id = e.level_id
        group by s.environment_id, e.name, c.name, s.condominium_id, l.kind, l.number, l.name
        order by count(*) desc
        limit 200
      ) r), '[]'::jsonb),
    'by_supervisor', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', sup.id, 'name', n.actor_name, 'assumed', sup.assumed, 'in_progress', sup.in_progress,
               'completed', sup.completed, 'reopened', sup.reopened,
               'avg_assume', sup.avg_assume, 'n_assume', sup.n_assume,
               'avg_execution', x.avg_exec, 'n_execution', coalesce(x.n_exec, 0))
             order by n.actor_name)
      from sup left join sup_exec x on x.id = sup.id left join names n on n.actor_id = sup.id), '[]'::jsonb),
    'by_coordinator', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', coord.id, 'name', n.actor_name, 'acknowledged', coord.acknowledged,
               'monitoring', coord.monitoring, 'validated', coord.validated, 'reopened', coord.reopened,
               'avg_ack', a.avg_ack, 'n_ack', coalesce(a.n_ack, 0),
               'avg_validation', v.avg_val, 'n_validation', coalesce(v.n_val, 0))
             order by n.actor_name)
      from coord left join coord_ack a on a.id = coord.id left join coord_val v on v.id = coord.id
      left join names n on n.actor_id = coord.id), '[]'::jsonb),
    'volume', (
      select jsonb_agg(jsonb_build_object(
               'bucket', b.d,
               'received', (select count(*) from s
                            where date_trunc(v_bucket, s.opened_at at time zone p_time_zone)::date = b.d),
               'closed', (select count(*) from s
                          where s.closed_at is not null
                            and date_trunc(v_bucket, s.closed_at at time zone p_time_zone)::date = b.d))
             order by b.d)
      from buckets b)
  ) into v_result;

  return v_result;
end;
$$;

