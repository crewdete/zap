-- =============================================================================
-- ZAP PRO | CONNECT — default environment + QR Code for every new structural level
-- (docs/CONDOMINIUM_MANAGEMENT.md § 2.4, BR-98..BR-100).
--
-- 1. Every level CREATED from now on gets exactly one child environment, with its permanent QR
--    Code, in the same transaction as the level (row trigger, so every path is covered:
--    the TÉRREO created with a condominium, levels added in the structure editor):
--      TÉRREO → "Hall"; floor → "Andar N"; garage → "Estacionamento GN"; leisure → "Área comum".
-- 2. environments.is_default marks that system-created child; environments.auto_name says its
--    name is still the generated one. Any rename that does not come from the system (the ADM
--    editing it) clears auto_name, and the custom name is then never touched again.
-- 3. After every structure save, auto-named defaults of floors and garages follow the current
--    number (a floor moved from 3rd to 2nd becomes "Andar 2"). The environment row, its parent
--    level and its QR Code stay the same: nothing is recreated or detached.
-- 4. Removing a level archives its default environment (and deactivates that environment's QR
--    Code) instead of refusing; other active environments still block the removal (unchanged).
--
-- Additive: two columns with defaults (existing environments: not default, not auto-named, so
-- no existing name changes), new functions and triggers, one replaced function body.
-- Existing levels do NOT receive a default environment retroactively. No row is deleted.
-- =============================================================================

alter table public.environments
  add column is_default boolean not null default false,
  add column auto_name  boolean not null default false;

comment on column public.environments.is_default is
  'True for the environment created automatically with its level (one per level at most).';
comment on column public.environments.auto_name is
  'True while the name is the system-generated one; cleared when the name is edited by a user.';

-- Readable like the other columns (the editor shows them); never writable by clients.
grant select (is_default, auto_name) on public.environments to authenticated;

create unique index environments_one_default_per_level
  on public.environments (level_id) where is_default and is_active;

-- Generated name of the default environment of a level (number = actual position, see the
-- condominium_level_labels view).
create function private.default_environment_name(p_level_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case l.kind
           when 'ground'  then 'Hall'
           when 'floor'   then 'Andar ' || coalesce(l.number::text, '')
           when 'garage'  then 'Estacionamento G' || coalesce(abs(l.number)::text, '')
           else 'Área comum'
         end
    from public.condominium_level_labels l
   where l.id = p_level_id;
$$;

revoke all on function private.default_environment_name(uuid) from public, anon, authenticated;

-- System flags are written only by the system (GUC zpc.env_system = 'on').
create function private.environments_name_origin()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('zpc.env_system', true), '') = 'on' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.is_default := false;
    new.auto_name := false;
  else
    new.is_default := old.is_default;
    if new.name is distinct from old.name then
      new.auto_name := false;        -- edited by a user: keep the custom name from now on
    else
      new.auto_name := old.auto_name;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.environments_name_origin() from public;

create trigger environments_name_origin
  before insert or update on public.environments
  for each row execute function private.environments_name_origin();

-- 1. Default environment + its QR Code, in the level's own transaction.
create function private.levels_create_default_environment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_env  uuid;
  v_sort integer;
begin
  if not new.is_active then
    return null;
  end if;
  select coalesce(max(e.sort_order), 0) + 10 into v_sort
    from public.environments e where e.condominium_id = new.condominium_id;
  perform set_config('zpc.env_system', 'on', true);
  insert into public.environments (condominium_id, level_id, name, sort_order, created_by, is_default, auto_name)
  values (new.condominium_id, new.id,
          coalesce(private.default_environment_name(new.id),
                   case new.kind when 'ground' then 'Hall' when 'leisure' then 'Área comum'
                                 when 'floor' then 'Andar' else 'Estacionamento' end),
          v_sort, new.created_by, true, true)
  returning id into v_env;
  perform set_config('zpc.env_system', '', true);
  insert into public.qr_codes (environment_id, created_by) values (v_env, new.created_by);
  return null;
end;
$$;

revoke all on function private.levels_create_default_environment() from public;

create trigger condominium_levels_default_environment
  after insert on public.condominium_levels
  for each row execute function private.levels_create_default_environment();

-- 3. Auto-named defaults of floors and garages follow the current number.
create function private.sync_default_environment_names(p_condominium_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  perform set_config('zpc.env_system', 'on', true);
  for r in
    select e.id, private.default_environment_name(e.level_id) as want
      from public.environments e
      join public.condominium_levels l on l.id = e.level_id
     where e.condominium_id = p_condominium_id and e.is_active and e.is_default and e.auto_name
       and l.is_active and l.kind in ('floor', 'garage')
       and e.name is distinct from private.default_environment_name(e.level_id)
  loop
    begin
      update public.environments set name = r.want where id = r.id;
    exception when unique_violation then
      null;  -- a sibling environment already uses that name: keep the current one
    end;
  end loop;
  perform set_config('zpc.env_system', '', true);
end;
$$;

revoke all on function private.sync_default_environment_names(uuid) from public, anon, authenticated;

-- Structure write (body of 20261213100000) + default environments on removal + renaming.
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

  -- Levels being removed: their default environment is archived with them (QR Code
  -- deactivated, history kept). Any other active environment still blocks the removal.
  update public.qr_codes q
     set is_active = false, deactivated_at = now(),
         deactivation_reason = 'Nível removido da estrutura.'
    from public.environments e
    join public.condominium_levels l on l.id = e.level_id
   where q.environment_id = e.id and q.is_active
     and e.is_default and e.is_active
     and l.condominium_id = p_condominium_id and l.is_active and not (l.id = any (v_ids))
     and not exists (select 1 from public.environments o
                      where o.level_id = l.id and o.is_active and not o.is_default);
  update public.environments e
     set is_active = false, archived_at = now()
    from public.condominium_levels l
   where l.id = e.level_id and e.is_default and e.is_active
     and l.condominium_id = p_condominium_id and l.is_active and not (l.id = any (v_ids))
     and not exists (select 1 from public.environments o
                      where o.level_id = l.id and o.is_active and not o.is_default);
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
  perform private.sync_default_environment_names(p_condominium_id);
end;
$$;

-- ----------------------------------------------------------------- backup export credential
-- SHA-256 (hex) of the token that the backup-export Edge Function accepts (docs/BACKUP.md).
-- Only the hash is stored; it is set per project with SQL, never in a migration. No grants:
-- readable by the server-side function only. Empty = backup export disabled.
create table private.backup_settings (
  id           boolean primary key default true check (id),
  token_sha256 text check (token_sha256 ~ '^[0-9a-f]{64}$'),
  updated_at   timestamptz not null default now()
);
alter table private.backup_settings enable row level security;
revoke all on private.backup_settings from public, anon, authenticated;
