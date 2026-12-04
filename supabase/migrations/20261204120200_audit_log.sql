-- =============================================================================
-- Zap Pro Connect — Migration 0003: append-only audit log
-- Phase 01. See docs/DATABASE_SCHEMA.md (§ audit_log) and docs/BUSINESS_RULES.md (BR-14).
--
-- Creates:
--   * public.audit_log              — append-only row-change journal
--   * private.audit_row_change()    — generic AFTER trigger (SECURITY DEFINER)
--   * immutability triggers         — UPDATE / DELETE / TRUNCATE are rejected
--   * audit triggers on profiles, condominiums, user_condominiums
--
-- The audit log is a technical journal of *every* row change made through any
-- path (client, Edge Function, SQL). Operational occurrence history is a
-- separate, domain-level table (occurrence_events, planned for a later phase).
--
-- Non-destructive: only CREATE / GRANT / REVOKE statements.
-- =============================================================================

create table public.audit_log (
  id             bigint generated always as identity primary key,
  occurred_at    timestamptz not null default now(),
  -- auth.uid() of the caller; null for service-role / system changes.
  -- Deliberately NOT a foreign key: audit rows must outlive anything they mention.
  actor_id       uuid,
  -- Snapshot of the actor's app role at the time of the change.
  actor_app_role public.app_role,
  -- Request role from the JWT ('authenticated', 'service_role', ...) or the DB role.
  request_role   text not null,
  action         text not null check (action in ('insert', 'update', 'delete')),
  table_name     text not null,
  record_id      text,
  condominium_id uuid,
  old_data       jsonb,
  new_data       jsonb,
  changed_fields text[]
);

comment on table public.audit_log is
  'Append-only journal of row changes on audited tables. Readable by admins only; '
  'written only by private.audit_row_change(). UPDATE/DELETE/TRUNCATE are rejected.';

create index audit_log_record_idx      on public.audit_log (table_name, record_id, occurred_at desc);
create index audit_log_condominium_idx on public.audit_log (condominium_id, occurred_at desc)
  where condominium_id is not null;
create index audit_log_actor_idx       on public.audit_log (actor_id, occurred_at desc)
  where actor_id is not null;
create index audit_log_occurred_at_idx on public.audit_log (occurred_at desc);

-- -----------------------------------------------------------------------------
-- Generic audit trigger
--   TG_ARGV[0] = column holding the record id        (default 'id')
--   TG_ARGV[1] = column holding the condominium id   (default 'condominium_id')
-- -----------------------------------------------------------------------------
create function private.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id_col    text := coalesce(nullif(tg_argv[0], ''), 'id');
  v_condo_col text := coalesce(nullif(tg_argv[1], ''), 'condominium_id');
  v_old       jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new       jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_row       jsonb := coalesce(v_new, v_old);
  v_changed   text[];
  v_actor     uuid  := auth.uid();
  v_condo     uuid;
begin
  if tg_op = 'UPDATE' then
    select coalesce(array_agg(n.key order by n.key), '{}')
      into v_changed
      from jsonb_each(v_new) n
     where n.value is distinct from v_old -> n.key;

    -- Ignore no-op updates.
    if v_changed = '{}' or v_changed = array['updated_at'] then
      return null;
    end if;
  end if;

  begin
    v_condo := (v_row ->> v_condo_col)::uuid;
  exception when invalid_text_representation then
    v_condo := null;
  end;

  insert into public.audit_log (
    actor_id, actor_app_role, request_role, action, table_name,
    record_id, condominium_id, old_data, new_data, changed_fields
  ) values (
    v_actor,
    (select p.role from public.profiles p where p.id = v_actor),
    coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),
             nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
             session_user::text),
    lower(tg_op),
    tg_table_name,
    v_row ->> v_id_col,
    v_condo,
    v_old,
    v_new,
    v_changed
  );

  return null; -- AFTER trigger
end;
$$;

-- -----------------------------------------------------------------------------
-- Immutability
-- -----------------------------------------------------------------------------
create function private.audit_log_reject_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_log is append-only (% rejected).', tg_op
    using errcode = 'insufficient_privilege';
end;
$$;

create trigger audit_log_no_update_delete
  before update or delete on public.audit_log
  for each row execute function private.audit_log_reject_mutation();

create trigger audit_log_no_truncate
  before truncate on public.audit_log
  for each statement execute function private.audit_log_reject_mutation();

revoke all on function private.audit_row_change(), private.audit_log_reject_mutation() from public;

-- -----------------------------------------------------------------------------
-- Grants and RLS
-- -----------------------------------------------------------------------------
revoke all on table public.audit_log from anon, authenticated, service_role;
grant select on table public.audit_log to authenticated, service_role;
-- No INSERT grant to any API role: rows are written only by the SECURITY DEFINER trigger.

alter table public.audit_log enable row level security;

create policy audit_log_select_admin
  on public.audit_log for select to authenticated
  using ((select private.is_admin()));

-- -----------------------------------------------------------------------------
-- Attach to the Phase 01 tables
-- -----------------------------------------------------------------------------
create trigger profiles_audit
  after insert or update or delete on public.profiles
  for each row execute function private.audit_row_change('id', '');

create trigger condominiums_audit
  after insert or update or delete on public.condominiums
  for each row execute function private.audit_row_change('id', 'id');

create trigger user_condominiums_audit
  after insert or update or delete on public.user_condominiums
  for each row execute function private.audit_row_change('user_id', 'condominium_id');
