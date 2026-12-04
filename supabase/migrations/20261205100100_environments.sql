-- =============================================================================
-- Zap Pro Connect — Phase 03: condominium integrity and environments.
-- See docs/CONDOMINIUM_MANAGEMENT.md and docs/DATABASE_SCHEMA.md § 2 and § 7.
--
-- Hierarchy (owner decision, Phase 03): Condominium → Environment. Towers/floors are
-- not built; an optional free-text `location` (e.g. "Torre B, 3º andar") and a manual
-- `sort_order` organise environments.
--
-- Non-destructive: CREATE / CREATE INDEX / GRANT only.
-- =============================================================================

-- Duplicate condominiums: same name at the same address (case/whitespace-insensitive).
create unique index condominiums_name_address_key
  on public.condominiums (lower(btrim(name)), lower(btrim(coalesce(address, ''))));

-- -----------------------------------------------------------------------------
-- environments
-- -----------------------------------------------------------------------------
create table public.environments (
  id                uuid primary key default gen_random_uuid(),
  condominium_id    uuid not null references public.condominiums (id) on delete restrict,
  name              text not null check (char_length(btrim(name)) between 1 and 120),
  location          text check (location is null or char_length(location) <= 200),
  -- Environment-specific guidance and examples for the resident form (Phase 04
  -- shows it together with the template's texts). Not versioned: it describes the place.
  resident_guidance text check (resident_guidance is null or char_length(resident_guidance) <= 2000),
  sort_order        integer not null default 0,
  is_active         boolean not null default true,
  archived_at       timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  created_by        uuid references public.profiles (id) on delete set null,

  constraint environments_archive_consistent check (is_active = (archived_at is null)),
  constraint environments_condominium_id_key unique (condominium_id, id)
);

comment on table public.environments is
  'A permanent place inside one condominium (hall, garage, pool, ...). QR Codes identify '
  'environments (BR-08). Names are free text (never a fixed list). Archived, never deleted.';

create unique index environments_name_key
  on public.environments (condominium_id, lower(btrim(name)));
create index environments_condominium_order_idx
  on public.environments (condominium_id, sort_order, name);

create trigger environments_set_updated_at
  before update on public.environments
  for each row execute function private.set_updated_at();

-- An environment never moves to another condominium (its QR Codes mean that place).
create function private.environments_guard()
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
  return new;
end;
$$;

revoke all on function private.environments_guard() from public;

create trigger environments_guard
  before insert or update on public.environments
  for each row execute function private.environments_guard();

create trigger environments_audit
  after insert or update or delete on public.environments
  for each row execute function private.audit_row_change('id', 'condominium_id');

-- Grants: no DELETE (archive instead).
revoke all on table public.environments from anon, authenticated;
grant select on table public.environments to authenticated;
grant insert (condominium_id, name, location, resident_guidance, sort_order, created_by)
  on table public.environments to authenticated;
grant update (name, location, resident_guidance, sort_order, is_active, archived_at)
  on table public.environments to authenticated;

alter table public.environments enable row level security;

create policy environments_select_accessible
  on public.environments for select to authenticated
  using (private.can_access_condominium(condominium_id));

create policy environments_insert_admin
  on public.environments for insert to authenticated
  with check ((select private.is_admin()));

create policy environments_update_admin
  on public.environments for update to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));
