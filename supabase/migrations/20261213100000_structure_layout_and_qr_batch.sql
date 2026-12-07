-- =============================================================================
-- ZAP PRO | CONNECT — condominium editor reorganisation (docs/CONDOMINIUM_MANAGEMENT.md § 2).
--
-- 1. Section layout. The structure editor lists four sections: ANDARES, TÉRREO, GARAGENS and
--    ÁREAS DE LAZER. The administrator may drag whole sections above or below TÉRREO (TÉRREO
--    itself never moves). The order of the sections, TOP OF THE SCREEN FIRST, is stored per
--    condominium in condominiums.structure_layout. The default is the real building:
--    floors, TÉRREO, garages, then the leisure areas.
-- 1a. Vertical position = actual place. condominium_levels.position is the level's signed place
--    relative to TÉRREO (0): positive above it, negative below it, WHATEVER the category. The
--    Phase 08 rule "garages always below TÉRREO, floors always above" (side rule) is replaced by
--    "the vertical order must match the saved section layout": every category is one
--    contiguous block, in the layout's order. Numbers follow position (1, 2, … upward from
--    TÉRREO; -1, -2, … downward), so a garage section placed above TÉRREO keeps its category
--    and is numbered 1, 2, …. The category of a level never changes (unchanged rule).
--    Existing rows already satisfy the new rule with the default layout (floors > 0 > garages),
--    so no level row is touched and no number changes.
-- 2. admin_save_condominium_layout: saves levels + layout together with the same optimistic
--    concurrency token (structure_version, error ZP409) as admin_save_condominium_structure.
-- 3. admin_create_condominium (4-argument overload) with an initial layout.
-- 4. admin_create_environment: creates a child environment under a fixed parent level and,
--    optionally, its first QR Code in ONE transaction (both or neither).
-- 5. admin_generate_qr_codes: batch generation with one result row per environment; an
--    environment that already has an active QR Code is skipped, never duplicated.
-- 6. At most ONE ACTIVE QR Code per environment, enforced by a partial unique index for every
--    path (single creation, creation with the environment, batch, re-activation, concurrent
--    requests). Inactive (historical) codes are unlimited and untouched. The migration stops
--    and reports, changing nothing, if any environment already has two active codes.
--
-- Additive and non-destructive: one new column with a default (existing rows get the standard
-- arrangement), one dropped CHECK constraint replaced by a commit-time rule, a new partial
-- unique index, new functions, replaced function bodies and view. No row is deleted or
-- updated, no token is regenerated. Reverse: drop the index and the new functions, restore the
-- previous bodies (migration 20261209100000), re-add condominium_levels_side_rule (valid while
-- no garage sits above TÉRREO) and drop the column.
-- =============================================================================

-- ----------------------------------------------------------------- 1. layout column
alter table public.condominiums
  add column structure_layout public.level_kind[] not null
    default '{floor,ground,garage,leisure}'::public.level_kind[];

alter table public.condominiums
  add constraint condominiums_structure_layout_rule
    check (cardinality(structure_layout) = 4
           and structure_layout @> '{garage,ground,floor,leisure}'::public.level_kind[]);

comment on column public.condominiums.structure_layout is
  'Display order (top to bottom) of the structure sections; a permutation of garage, ground, floor, leisure. '
  'Changed only by admin_save_condominium_layout / admin_create_condominium. Does not affect numbering.';

-- structure_version and structure_layout are written only by the structure RPCs.
create or replace function private.condominiums_guard_structure_version()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_saving boolean := coalesce(current_setting('zpc.structure_save', true), '') = 'on';
begin
  if tg_op = 'INSERT' then
    new.structure_version := 1;
    if not v_saving then
      new.structure_layout := '{floor,ground,garage,leisure}'::public.level_kind[];
    end if;
  elsif (new.structure_version is distinct from old.structure_version
         or new.structure_layout is distinct from old.structure_layout)
        and not v_saving then
    raise exception 'The structure version is managed by the structure editor.' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

-- Validates an ordered list of the four section kinds.
create function private.parse_structure_layout(p_layout text[])
returns public.level_kind[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v public.level_kind[];
begin
  begin
    v := p_layout::public.level_kind[];
  exception when others then
    raise exception 'Invalid structure layout.' using errcode = 'check_violation';
  end;
  if v is null or cardinality(v) <> 4
     or not (v @> '{garage,ground,floor,leisure}'::public.level_kind[]) then
    raise exception 'Invalid structure layout.' using errcode = 'check_violation';
  end if;
  return v;
end;
$$;

revoke all on function private.parse_structure_layout(text[]) from public, anon, authenticated;

-- ----------------------------------------------------------------- 1a. position = actual place
-- Pre-check (stop and report): every existing condominium must already match its layout.
do $$
begin
  if exists (select 1 from public.condominium_levels
              where is_active and ((kind = 'floor' and position <= 0) or (kind = 'garage' and position >= 0))) then
    raise exception 'A floor or garage is on an unexpected side of TÉRREO; review before this migration.'
      using errcode = 'check_violation';
  end if;
end;
$$;

alter table public.condominium_levels drop constraint condominium_levels_side_rule;

comment on column public.condominium_levels.position is
  'Signed vertical place relative to TÉRREO (0): positive above, negative below, whatever the category; '
  'null for leisure areas and archived levels. The order must match condominiums.structure_layout.';

-- Per-condominium rules, re-checked at commit by the existing deferred constraint trigger.
-- Replaces the Phase 08 body: the side rule becomes "vertical order matches the layout".
create or replace function private.check_condominium_structure(p_condominium_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actual   public.level_kind[];
  v_expected public.level_kind[];
begin
  if (select count(*) from public.condominium_levels
       where condominium_id = p_condominium_id and kind = 'ground' and is_active) <> 1 then
    raise exception 'A condominium has exactly one TÉRREO.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.condominium_levels
              where condominium_id = p_condominium_id and is_active and kind = 'leisure'
                and (position is not null or sort_order is null)) then
    raise exception 'Leisure areas are not part of the vertical stack.' using errcode = 'check_violation';
  end if;
  -- Categories top to bottom, consecutive repeats collapsed: each category must be ONE block,
  -- in the order of the saved layout (categories without levels are skipped).
  select coalesce(array_agg(s.kind order by s.position desc), '{}') into v_actual
    from (select l.kind, l.position,
                 lag(l.kind) over (order by l.position desc) as prev
            from public.condominium_levels l
           where l.condominium_id = p_condominium_id and l.is_active and l.position is not null) s
   where s.prev is distinct from s.kind;
  select coalesce(array_agg(u.k order by u.o), '{}') into v_expected
    from public.condominiums c,
         unnest(c.structure_layout) with ordinality u(k, o)
   where c.id = p_condominium_id
     and u.k <> 'leisure'
     and exists (select 1 from public.condominium_levels l
                  where l.condominium_id = p_condominium_id and l.is_active and l.kind = u.k);
  if v_actual is distinct from v_expected then
    raise exception 'The vertical order of the levels does not match the structure sections.'
      using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.environments e
              join public.condominium_levels l on l.id = e.level_id
              where e.condominium_id = p_condominium_id and e.is_active and not l.is_active) then
    raise exception 'A level with active environments cannot be removed.' using errcode = 'foreign_key_violation';
  end if;
end;
$$;

-- Replaces the Phase 08 body without the per-category side checks: vertical entries (ground,
-- floor, garage) are listed TOP TO BOTTOM and get position = their signed place relative to
-- TÉRREO; whether that order is allowed is decided by check_condominium_structure (layout).
create or replace function private.write_condominium_structure(p_condominium_id uuid, p_levels jsonb)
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

    if v_kind = 'leisure' then
      v_leisure := v_leisure + 1;
      v_position := null;
    else
      v_position := v_ground - v_index;
      v_index := v_index + 1;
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
      -- kind = v_kind: a level never changes category.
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

-- Numbers follow the actual position: 1, 2, … upward from TÉRREO, -1, -2, … downward, for
-- floors and garages alike. Leisure areas: no number, their own sort_order.
create or replace view public.condominium_level_labels
with (security_invoker = true) as
select
  l.id,
  l.condominium_id,
  l.kind,
  l.name,
  l.position,
  case
    when l.kind in ('floor', 'garage') and l.position > 0 then
      row_number() over (partition by l.condominium_id, sign(l.position) order by l.position)
    when l.kind in ('floor', 'garage') and l.position < 0 then
      -row_number() over (partition by l.condominium_id, sign(l.position) order by l.position desc)
  end::integer as number,
  l.sort_order
from public.condominium_levels l
where l.is_active;

comment on view public.condominium_level_labels is
  'Active levels: floors and garages numbered by actual position (1..n above TÉRREO, -1..-n below); leisure areas unnumbered (own sort_order).';

-- ----------------------------------------------------------------- 2. save levels + layout
-- p_levels: the levels as shown, TOP TO BOTTOM (floors/garages/TÉRREO in the layout's order),
-- then the leisure areas. The layout is stored first, so the order is checked against it.
create function public.admin_save_condominium_layout(
  p_condominium_id uuid, p_levels jsonb, p_layout text[], p_expected_version bigint)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_version bigint;
  v_layout  public.level_kind[];
begin
  if not private.is_admin() then
    raise exception 'Administrators only.' using errcode = 'insufficient_privilege';
  end if;
  v_layout := private.parse_structure_layout(p_layout);
  select structure_version into v_version from public.condominiums
   where id = p_condominium_id for update;
  if not found then
    raise exception 'Condominium not found.' using errcode = 'no_data_found';
  end if;
  if p_expected_version is null or p_expected_version <> v_version then
    raise exception 'The structure was changed by someone else. Reload it before saving.'
      using errcode = 'ZP409';
  end if;
  perform 1 from public.condominium_levels where condominium_id = p_condominium_id for update;
  perform set_config('zpc.structure_save', 'on', true);
  update public.condominiums
     set structure_version = v_version + 1, structure_layout = v_layout
   where id = p_condominium_id;
  perform set_config('zpc.structure_save', 'off', true);
  perform private.write_condominium_structure(p_condominium_id, p_levels);
  return v_version + 1;
end;
$$;

revoke all on function public.admin_save_condominium_layout(uuid, jsonb, text[], bigint) from public, anon;
grant execute on function public.admin_save_condominium_layout(uuid, jsonb, text[], bigint) to authenticated;

-- ----------------------------------------------------------------- 3. create with a layout
create function public.admin_create_condominium(
  p_name text, p_address text, p_levels jsonb, p_layout text[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id     uuid;
  v_layout public.level_kind[];
begin
  if not private.is_admin() then
    raise exception 'Administrators only.' using errcode = 'insufficient_privilege';
  end if;
  v_layout := private.parse_structure_layout(coalesce(p_layout, '{floor,ground,garage,leisure}'));
  -- The layout is set on insert, before the levels are written and checked against it.
  perform set_config('zpc.structure_save', 'on', true);
  insert into public.condominiums (name, address, created_by, structure_layout)
  values (btrim(p_name), nullif(btrim(coalesce(p_address, '')), ''), auth.uid(), v_layout)
  returning id into v_id;
  perform set_config('zpc.structure_save', 'off', true);
  if p_levels is not null then
    perform private.write_condominium_structure(v_id, p_levels);
  end if;
  return v_id;
end;
$$;

revoke all on function public.admin_create_condominium(text, text, jsonb, text[]) from public, anon;
grant execute on function public.admin_create_condominium(text, text, jsonb, text[]) to authenticated;

-- ----------------------------------------------------------------- 4. environment (+ optional QR)
-- SECURITY INVOKER: the caller's RLS (ADM only), column grants and every existing guard and
-- audit trigger apply exactly as for a direct insert. One call = one transaction: when the QR
-- Code is requested and cannot be created, the environment is not created either.
create function public.admin_create_environment(
  p_level_id uuid,
  p_name     text,
  p_location text default null,
  p_with_qr  boolean default false,
  p_qr_label text default null)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_condo uuid;
  v_env   uuid;
  v_qr    uuid;
  v_sort  integer;
begin
  if not private.is_admin() then
    raise exception 'Administrators only.' using errcode = 'insufficient_privilege';
  end if;
  select l.condominium_id into v_condo
    from public.condominium_levels l
   where l.id = p_level_id and l.is_active;
  if not found then
    raise exception 'The level does not exist or is archived.' using errcode = 'foreign_key_violation';
  end if;
  if char_length(btrim(coalesce(p_qr_label, ''))) > 120 then
    raise exception 'QR Code label too long.' using errcode = 'check_violation';
  end if;
  select coalesce(max(e.sort_order), 0) + 10 into v_sort
    from public.environments e where e.condominium_id = v_condo;

  insert into public.environments (condominium_id, level_id, name, location, sort_order, created_by)
  values (v_condo, p_level_id, btrim(coalesce(p_name, '')),
          nullif(btrim(coalesce(p_location, '')), ''), v_sort, auth.uid())
  returning id into v_env;

  if coalesce(p_with_qr, false) then
    insert into public.qr_codes (environment_id, label, created_by)
    values (v_env, nullif(btrim(coalesce(p_qr_label, '')), ''), auth.uid())
    returning id into v_qr;
  end if;

  return jsonb_build_object('environment_id', v_env, 'qr_code_id', v_qr);
end;
$$;

revoke all on function public.admin_create_environment(uuid, text, text, boolean, text) from public, anon;
grant execute on function public.admin_create_environment(uuid, text, text, boolean, text) to authenticated;

-- ----------------------------------------------------------------- 5. batch QR generation
-- One row per distinct requested environment, in request order:
--   created  — a new permanent QR Code (qr_code_id);
--   existing — the environment already has an active QR Code (qr_code_id), nothing created;
--   failed   — not created (error_code = SQLSTATE), e.g. inactive or unknown environment.
-- Each environment is handled in its own subtransaction, so one failure never undoes the
-- others; a transaction-scoped advisory lock per environment prevents two concurrent batches
-- from both creating a code for the same environment. SECURITY INVOKER: RLS, grants, the
-- qr_codes guard (token, condominium taken from the environment) and audit triggers apply.
create function public.admin_generate_qr_codes(p_environment_ids uuid[], p_label text default null)
returns table (environment_id uuid, status text, qr_code_id uuid, error_code text)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_env   uuid;
  v_qr    uuid;
  v_label text := nullif(btrim(coalesce(p_label, '')), '');
begin
  if not private.is_admin() then
    raise exception 'Administrators only.' using errcode = 'insufficient_privilege';
  end if;
  if p_environment_ids is null or cardinality(p_environment_ids) = 0 then
    return;
  end if;
  if cardinality(p_environment_ids) > 300 then
    raise exception 'Too many environments in one batch.' using errcode = 'check_violation';
  end if;
  if char_length(coalesce(v_label, '')) > 120 then
    raise exception 'QR Code label too long.' using errcode = 'check_violation';
  end if;

  for v_env in
    select x.id from (
      select distinct on (u.id) u.id, u.o
        from unnest(p_environment_ids) with ordinality u(id, o)
       where u.id is not null
       order by u.id, u.o) x
     order by x.o
  loop
    environment_id := v_env;
    qr_code_id := null;
    error_code := null;
    perform pg_advisory_xact_lock(hashtextextended('zpc.qr_batch:' || v_env::text, 0));
    select q.id into v_qr
      from public.qr_codes q
     where q.environment_id = v_env and q.is_active
     order by q.created_at
     limit 1;
    if found then
      status := 'existing';
      qr_code_id := v_qr;
    else
      begin
        insert into public.qr_codes (environment_id, label, created_by)
        values (v_env, v_label, auth.uid())
        returning id into v_qr;
        status := 'created';
        qr_code_id := v_qr;
      exception
        when unique_violation then
          -- Another request created the active code meanwhile: report it, never duplicate.
          select q.id into v_qr from public.qr_codes q
           where q.environment_id = v_env and q.is_active;
          status := case when v_qr is null then 'failed' else 'existing' end;
          qr_code_id := v_qr;
          error_code := case when v_qr is null then sqlstate end;
        when others then
          status := 'failed';
          error_code := sqlstate;
      end;
    end if;
    return next;
  end loop;
end;
$$;

revoke all on function public.admin_generate_qr_codes(uuid[], text) from public, anon;
grant execute on function public.admin_generate_qr_codes(uuid[], text) to authenticated;

-- ----------------------------------------------------------------- 6. one active QR Code per environment
-- Pre-check (stop and report, change nothing): no environment may already have two active codes.
do $$
declare
  v_list text;
begin
  select string_agg(format('environment %s: %s active QR Codes', d.environment_id, d.n), E'\n')
    into v_list
    from (select environment_id, count(*) as n from public.qr_codes
           where is_active group by environment_id having count(*) > 1) d;
  if v_list is not null then
    raise exception E'Environments with more than one active QR Code; deactivate the extra ones first:\n%', v_list
      using errcode = 'unique_violation';
  end if;
end;
$$;

create unique index qr_codes_one_active_per_environment
  on public.qr_codes (environment_id) where is_active;

comment on index public.qr_codes_one_active_per_environment is
  'At most one active QR Code per environment (creation, batch, re-activation, concurrency). Inactive codes are kept.';
