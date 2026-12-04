-- =============================================================================
-- Zap Pro Connect — Phase 03: fixed manifestation categories, reusable QR form
-- templates with immutable versions, template ↔ environment links, permanent QR Codes.
-- See docs/QR_CODE_SYSTEM.md, docs/TEMPLATE_VERSIONING.md, docs/DATABASE_SCHEMA.md.
--
-- Rules: BR-08 (permanent QR identity), BR-09 (reusable templates), BR-10 (apply-mode
-- choice), BR-26 (versions immutable), BR-35 (four fixed categories), BR-57..BR-60.
-- Access: administrators only in Phase 03 (staff visibility of QR Codes is OPEN).
--
-- Non-destructive: CREATE / GRANT only.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Fixed categories (BR-35). An enum in the schema: no table, no write path, so no
-- administrator can create, rename or remove a category.
-- -----------------------------------------------------------------------------
create type public.manifestation_category as enum (
  'cleaning_reinforcement',   -- SOLICITAR REFORÇO NA LIMPEZA
  'caretaking_attention',    -- SOLICITAR ATENÇÃO NA ZELADORIA
  'improvement_suggestion',   -- SUGERIR UMA MELHORIA
  'compliment'                -- REGISTRAR UM ELOGIO
);

comment on type public.manifestation_category is
  'The four fixed resident categories (BR-35). Labels are fixed; templates cannot change them.';

create function public.manifestation_categories()
returns table (code public.manifestation_category, label text, sort_order integer)
language sql
immutable
set search_path = ''
as $$
  values
    ('cleaning_reinforcement'::public.manifestation_category, 'SOLICITAR REFORÇO NA LIMPEZA', 1),
    ('caretaking_attention'::public.manifestation_category,  'SOLICITAR ATENÇÃO NA ZELADORIA', 2),
    ('improvement_suggestion'::public.manifestation_category, 'SUGERIR UMA MELHORIA', 3),
    ('compliment'::public.manifestation_category,             'REGISTRAR UM ELOGIO', 4);
$$;

revoke all on function public.manifestation_categories() from public, anon;
grant execute on function public.manifestation_categories() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Template definition format (schema_version 1). Only presentational text; the
-- categories, the optional observation and the optional photo/video are fixed by
-- BR-35..BR-37 and are deliberately NOT part of the definition.
-- -----------------------------------------------------------------------------
create function private.validate_template_definition(d jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  k text;
  v_max integer;
  v_required text[] := array['title', 'observation_label', 'confirmation_message'];
  v_limits constant jsonb := '{
    "title": 120, "intro": 1000, "instructions": 1000, "contextual_guidance": 2000,
    "observation_label": 80, "observation_help": 300, "attachment_instructions": 500,
    "confirmation_message": 500
  }';
begin
  if d is null or jsonb_typeof(d) <> 'object' then
    raise exception 'Template definition must be a JSON object.' using errcode = 'check_violation';
  end if;
  if d -> 'schema_version' is distinct from '1'::jsonb then
    raise exception 'Unsupported template schema_version.' using errcode = 'check_violation';
  end if;
  for k in select jsonb_object_keys(d) loop
    if k = 'schema_version' then
      continue;
    end if;
    if not v_limits ? k then
      raise exception 'Unknown template field "%". Categories and fixed form fields cannot be configured.', k
        using errcode = 'check_violation';
    end if;
    if jsonb_typeof(d -> k) = 'null' then
      continue;
    end if;
    if jsonb_typeof(d -> k) <> 'string' then
      raise exception 'Template field "%" must be text.', k using errcode = 'check_violation';
    end if;
    v_max := (v_limits ->> k)::integer;
    if char_length(d ->> k) > v_max then
      raise exception 'Template field "%" exceeds % characters.', k, v_max using errcode = 'check_violation';
    end if;
  end loop;
  foreach k in array v_required loop
    if char_length(btrim(coalesce(d ->> k, ''))) = 0 then
      raise exception 'Template field "%" is required.', k using errcode = 'check_violation';
    end if;
  end loop;
  return true;
end;
$$;

revoke all on function private.validate_template_definition(jsonb) from public;
grant execute on function private.validate_template_definition(jsonb) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- qr_templates / qr_template_versions
-- -----------------------------------------------------------------------------
create table public.qr_templates (
  id                 uuid primary key default gen_random_uuid(),
  name               text not null check (char_length(btrim(name)) between 1 and 120),
  description        text check (description is null or char_length(description) <= 500),
  current_version_id uuid,
  is_active          boolean not null default true,
  archived_at        timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  created_by         uuid references public.profiles (id) on delete set null,
  constraint qr_templates_archive_consistent check (is_active = (archived_at is null))
);

comment on table public.qr_templates is
  'Reusable form template (BR-09). Global, not per condominium. Content lives in immutable versions.';

create unique index qr_templates_name_key on public.qr_templates (lower(btrim(name)));

create table public.qr_template_versions (
  id               uuid primary key default gen_random_uuid(),
  template_id      uuid not null references public.qr_templates (id) on delete restrict,
  version_number   integer not null check (version_number > 0),
  definition       jsonb not null check (private.validate_template_definition(definition)),
  -- How this version was introduced (BR-10): first version, or the administrator's choice.
  apply_mode       text not null check (apply_mode in ('initial', 'all_existing', 'new_only')),
  qr_codes_updated integer not null default 0 check (qr_codes_updated >= 0),
  created_at       timestamptz not null default now(),
  created_by       uuid references public.profiles (id) on delete set null,
  constraint qr_template_versions_number_key unique (template_id, version_number),
  constraint qr_template_versions_template_id_key unique (template_id, id)
);

comment on table public.qr_template_versions is
  'Immutable snapshot of a template''s content (BR-26). QR Codes pin one version.';

alter table public.qr_templates
  add constraint qr_templates_current_version_fkey
  foreign key (id, current_version_id)
  references public.qr_template_versions (template_id, id)
  deferrable initially deferred;

create trigger qr_templates_set_updated_at
  before update on public.qr_templates
  for each row execute function private.set_updated_at();

create function private.reject_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% rows are immutable (% rejected).', tg_table_name, tg_op
    using errcode = 'insufficient_privilege';
end;
$$;

revoke all on function private.reject_mutation() from public;

create trigger qr_template_versions_immutable
  before update or delete on public.qr_template_versions
  for each row execute function private.reject_mutation();

-- -----------------------------------------------------------------------------
-- Template ↔ environment links. A QR Code may only use a template linked to its
-- environment (enforced by a foreign key from qr_codes).
-- -----------------------------------------------------------------------------
create table public.qr_template_environments (
  template_id    uuid not null references public.qr_templates (id) on delete restrict,
  environment_id uuid not null,
  condominium_id uuid not null,
  created_at     timestamptz not null default now(),
  created_by     uuid references public.profiles (id) on delete set null,
  primary key (template_id, environment_id),
  foreign key (condominium_id, environment_id)
    references public.environments (condominium_id, id) on delete restrict
);

create index qr_template_environments_environment_idx
  on public.qr_template_environments (environment_id);

create function private.qr_template_environments_validate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select e.condominium_id into new.condominium_id
  from public.environments e where e.id = new.environment_id;
  if not exists (select 1 from public.qr_templates t where t.id = new.template_id and t.is_active) then
    raise exception 'Cannot link an inactive template.' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

revoke all on function private.qr_template_environments_validate() from public;

create trigger qr_template_environments_validate
  before insert on public.qr_template_environments
  for each row execute function private.qr_template_environments_validate();

-- -----------------------------------------------------------------------------
-- qr_codes — permanent identity (BR-08)
-- -----------------------------------------------------------------------------
-- 122 random bits (UUIDv4) encoded URL-safe, 22 characters. Not derived from any id.
create function private.new_qr_token()
returns text
language sql
volatile
set search_path = ''
as $$
  select rtrim(translate(encode(uuid_send(gen_random_uuid()), 'base64'), '+/', '-_'), '=');
$$;

revoke all on function private.new_qr_token() from public;
grant execute on function private.new_qr_token() to authenticated, service_role;

create table public.qr_codes (
  id                  uuid primary key default gen_random_uuid(),
  public_token        text not null default private.new_qr_token()
                      check (public_token ~ '^[A-Za-z0-9_-]{22}$'),
  condominium_id      uuid not null,
  environment_id      uuid not null,
  template_id         uuid not null,
  template_version_id uuid not null,
  label               text check (label is null or char_length(label) <= 120),
  is_active           boolean not null default true,
  deactivated_at      timestamptz,
  deactivation_reason text check (deactivation_reason is null or char_length(deactivation_reason) <= 500),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  created_by          uuid references public.profiles (id) on delete set null,

  constraint qr_codes_public_token_key unique (public_token),
  constraint qr_codes_deactivation_consistent check (is_active = (deactivated_at is null)),
  constraint qr_codes_environment_fkey foreign key (condominium_id, environment_id)
    references public.environments (condominium_id, id) on delete restrict,
  constraint qr_codes_template_link_fkey foreign key (template_id, environment_id)
    references public.qr_template_environments (template_id, environment_id) on delete restrict,
  constraint qr_codes_template_version_fkey foreign key (template_id, template_version_id)
    references public.qr_template_versions (template_id, id) on delete restrict
);

comment on table public.qr_codes is
  'Permanent physical QR Code (BR-08). Token, condominium and environment never change; '
  'never deleted; deactivated instead. Pins one template version (BR-10).';

create index qr_codes_condominium_idx on public.qr_codes (condominium_id, created_at desc);
create index qr_codes_environment_idx on public.qr_codes (environment_id);
create index qr_codes_template_idx    on public.qr_codes (template_id);

create trigger qr_codes_set_updated_at
  before update on public.qr_codes
  for each row execute function private.set_updated_at();

create function private.qr_codes_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    -- The condominium always comes from the environment; the version from the template.
    select e.condominium_id into new.condominium_id
    from public.environments e where e.id = new.environment_id;
    if new.template_version_id is null then
      select t.current_version_id into new.template_version_id
      from public.qr_templates t where t.id = new.template_id;
    end if;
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
  end if;
  if (tg_op = 'INSERT' or new.template_id is distinct from old.template_id)
     and not exists (select 1 from public.qr_templates t where t.id = new.template_id and t.is_active) then
    raise exception 'The template is inactive.' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

revoke all on function private.qr_codes_guard() from public;

create trigger qr_codes_guard
  before insert or update on public.qr_codes
  for each row execute function private.qr_codes_guard();

-- -----------------------------------------------------------------------------
-- Audit (BR-14a)
-- -----------------------------------------------------------------------------
create trigger qr_templates_audit
  after insert or update or delete on public.qr_templates
  for each row execute function private.audit_row_change('id', '');
create trigger qr_template_versions_audit
  after insert or update or delete on public.qr_template_versions
  for each row execute function private.audit_row_change('id', '');
create trigger qr_template_environments_audit
  after insert or update or delete on public.qr_template_environments
  for each row execute function private.audit_row_change('environment_id', 'condominium_id');
create trigger qr_codes_audit
  after insert or update or delete on public.qr_codes
  for each row execute function private.audit_row_change('id', 'condominium_id');

-- -----------------------------------------------------------------------------
-- RPCs (SECURITY DEFINER with an explicit administrator check: they write versions
-- and re-point QR Codes, which clients cannot do directly). auth.uid() remains the
-- administrator, so audit rows are attributed correctly.
-- -----------------------------------------------------------------------------
create function public.admin_create_template(p_name text, p_description text, p_definition jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_template uuid := gen_random_uuid();
  v_version  uuid := gen_random_uuid();
begin
  if not private.is_admin() then
    raise exception 'Administrators only.' using errcode = 'insufficient_privilege';
  end if;
  insert into public.qr_templates (id, name, description, current_version_id, created_by)
  values (v_template, btrim(p_name), nullif(btrim(p_description), ''), v_version, auth.uid());
  insert into public.qr_template_versions (id, template_id, version_number, definition, apply_mode, created_by)
  values (v_version, v_template, 1, p_definition, 'initial', auth.uid());
  return v_template;
end;
$$;

-- BR-10: saving new content creates version N+1. When QR Codes use the template the
-- administrator must choose: 'all_existing' (re-point every QR Code of the template)
-- or 'new_only' (existing QR Codes keep their pinned version).
create function public.admin_save_template_version(
  p_template_id uuid,
  p_definition  jsonb,
  p_apply_mode  text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current  jsonb;
  v_linked   integer;
  v_number   integer;
  v_mode     text := p_apply_mode;
  v_version  uuid := gen_random_uuid();
begin
  if not private.is_admin() then
    raise exception 'Administrators only.' using errcode = 'insufficient_privilege';
  end if;

  perform 1 from public.qr_templates t where t.id = p_template_id and t.is_active for update;
  if not found then
    raise exception 'Template not found or inactive.' using errcode = 'no_data_found';
  end if;

  select v.definition into v_current
  from public.qr_templates t join public.qr_template_versions v on v.id = t.current_version_id
  where t.id = p_template_id;
  if v_current = p_definition then
    raise exception 'The content did not change.' using errcode = 'check_violation';
  end if;

  select count(*) into v_linked from public.qr_codes q where q.template_id = p_template_id;
  if v_linked > 0 and (v_mode is null or v_mode not in ('all_existing', 'new_only')) then
    raise exception 'Choose whether the new version applies to the % existing QR Code(s) or only to new ones.', v_linked
      using errcode = 'check_violation';
  end if;
  if v_linked = 0 then
    v_mode := 'new_only';
  end if;

  select coalesce(max(v.version_number), 0) + 1 into v_number
  from public.qr_template_versions v where v.template_id = p_template_id;

  insert into public.qr_template_versions
    (id, template_id, version_number, definition, apply_mode, qr_codes_updated, created_by)
  values
    (v_version, p_template_id, v_number, p_definition, v_mode,
     case when v_mode = 'all_existing' then v_linked else 0 end, auth.uid());

  update public.qr_templates set current_version_id = v_version where id = p_template_id;

  if v_mode = 'all_existing' then
    update public.qr_codes set template_version_id = v_version where template_id = p_template_id;
  end if;

  return v_number;
end;
$$;

-- Points one QR Code at a template linked to its environment, using that template's
-- current version (also used to bring a QR Code pinned to an old version up to date).
create function public.admin_set_qr_code_template(p_qr_code_id uuid, p_template_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Administrators only.' using errcode = 'insufficient_privilege';
  end if;
  update public.qr_codes q
     set template_id = p_template_id,
         template_version_id = t.current_version_id
    from public.qr_templates t
   where q.id = p_qr_code_id and t.id = p_template_id;
  if not found then
    raise exception 'QR Code or template not found.' using errcode = 'no_data_found';
  end if;
end;
$$;

revoke all on function
  public.admin_create_template(text, text, jsonb),
  public.admin_save_template_version(uuid, jsonb, text),
  public.admin_set_qr_code_template(uuid, uuid)
from public, anon;
grant execute on function
  public.admin_create_template(text, text, jsonb),
  public.admin_save_template_version(uuid, jsonb, text),
  public.admin_set_qr_code_template(uuid, uuid)
to authenticated;

-- -----------------------------------------------------------------------------
-- Grants and RLS (administrators only in Phase 03; no DELETE except unused links)
-- -----------------------------------------------------------------------------
revoke all on table public.qr_templates, public.qr_template_versions,
  public.qr_template_environments, public.qr_codes from anon, authenticated;

grant select on table public.qr_templates, public.qr_template_versions,
  public.qr_template_environments, public.qr_codes to authenticated;
grant update (name, description, is_active, archived_at) on table public.qr_templates to authenticated;
grant insert (template_id, environment_id, created_by) on table public.qr_template_environments to authenticated;
grant delete on table public.qr_template_environments to authenticated;
grant insert (environment_id, template_id, label, created_by) on table public.qr_codes to authenticated;
grant update (label, is_active, deactivated_at, deactivation_reason) on table public.qr_codes to authenticated;

alter table public.qr_templates             enable row level security;
alter table public.qr_template_versions     enable row level security;
alter table public.qr_template_environments enable row level security;
alter table public.qr_codes                 enable row level security;

create policy qr_templates_select_admin on public.qr_templates
  for select to authenticated using ((select private.is_admin()));
create policy qr_templates_update_admin on public.qr_templates
  for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

create policy qr_template_versions_select_admin on public.qr_template_versions
  for select to authenticated using ((select private.is_admin()));

create policy qr_template_environments_select_admin on public.qr_template_environments
  for select to authenticated using ((select private.is_admin()));
create policy qr_template_environments_insert_admin on public.qr_template_environments
  for insert to authenticated with check ((select private.is_admin()));
create policy qr_template_environments_delete_admin on public.qr_template_environments
  for delete to authenticated using ((select private.is_admin()));

create policy qr_codes_select_admin on public.qr_codes
  for select to authenticated using ((select private.is_admin()));
create policy qr_codes_insert_admin on public.qr_codes
  for insert to authenticated with check ((select private.is_admin()));
create policy qr_codes_update_admin on public.qr_codes
  for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
