-- =============================================================================
-- ZAP PRO | CONNECT — condominium editor reorganisation (docs/CONDOMINIUM_MANAGEMENT.md § 2).
--
-- 1. Section layout. The structure editor lists four sections: GARAGENS, TÉRREO, ANDARES and
--    ÁREAS DE LAZER. The administrator may now drag whole sections above or below TÉRREO (TÉRREO
--    itself never moves). The order of the sections is stored per condominium in
--    condominiums.structure_layout. It is a DISPLAY arrangement only:
--      * the numbering model of Phase 08 is unchanged and stays authoritative: floors 1º, 2º, …
--        counted outward from TÉRREO, garages GARAGEM -1, -2, … counted outward from TÉRREO,
--        leisure areas unnumbered with their own order;
--      * inside a section the cards are listed outward from TÉRREO when the section is after it
--        and inward towards TÉRREO when the section is before it, so moving a whole section never
--        renumbers anything; reordering cards inside a section renumbers them gap-free.
--    No existing constraint, view or function changes meaning; the deployed frontend keeps
--    working (it keeps the default layout).
-- 2. admin_save_condominium_layout: saves levels + layout together with the same optimistic
--    concurrency token (structure_version, error ZP409) as admin_save_condominium_structure.
-- 3. admin_create_condominium (4-argument overload) with an initial layout.
-- 4. admin_create_environment: creates a child environment under a fixed parent level and,
--    optionally, its first QR Code in ONE transaction (both or neither).
-- 5. admin_generate_qr_codes: batch generation with one result row per environment; an
--    environment that already has an active QR Code is skipped, never duplicated.
--
-- Additive and non-destructive: one new column with a default (existing rows get the current
-- standard arrangement), new functions, a replaced guard trigger function. No row is deleted,
-- no token is regenerated. Reverse: drop the new functions, restore the previous guard body
-- (migration 20261209100000) and drop the column.
-- =============================================================================

-- ----------------------------------------------------------------- 1. layout column
alter table public.condominiums
  add column structure_layout public.level_kind[] not null
    default '{garage,ground,floor,leisure}'::public.level_kind[];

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
      new.structure_layout := '{garage,ground,floor,leisure}'::public.level_kind[];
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

-- ----------------------------------------------------------------- 2. save levels + layout
-- p_levels: the same payload as admin_save_condominium_structure (vertical stack TOP→BOTTOM in
-- the numbering model: top floor … 1º, TÉRREO, GARAGEM -1 … -N, then the leisure areas).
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
  perform private.write_condominium_structure(p_condominium_id, p_levels);
  perform set_config('zpc.structure_save', 'on', true);
  update public.condominiums
     set structure_version = v_version + 1, structure_layout = v_layout
   where id = p_condominium_id;
  perform set_config('zpc.structure_save', 'off', true);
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
  v_layout := private.parse_structure_layout(coalesce(p_layout, '{garage,ground,floor,leisure}'));
  v_id := public.admin_create_condominium(p_name, p_address, p_levels);
  perform set_config('zpc.structure_save', 'on', true);
  update public.condominiums set structure_layout = v_layout where id = v_id;
  perform set_config('zpc.structure_save', 'off', true);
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
      exception when others then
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
