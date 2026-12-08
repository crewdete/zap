-- =============================================================================
-- ZAP PRO | CONNECT — one current name per person, compliment workflow, forced completion,
-- permanent deletion of accounts and condominiums (BR-101..BR-105).
--
-- 1. Names (BR-101). Every history row already carries the stable actor id. The copied names
--    (occurrence_events.actor_name, occurrence_attachments.uploaded_by_name) are now kept equal
--    to the profile's current full_name: a rename rewrites them in the same transaction (only
--    those columns; history rows stay otherwise immutable) and existing stale copies are
--    corrected here. Dashboards, history, evidence and notifications all show the current name.
-- 2. Compliments (BR-102). category = 'compliment' follows NOTIFICADO → CIENTE on both flows
--    (encarregado and coordination) and nothing else. Enforced by a trigger on occurrences for
--    every path; the occurrence closes when both flows are CIENTE (no execution/completion event).
--    Every other category keeps its workflow unchanged.
-- 3. Forced completion (BR-103). public.occurrence_force_complete: ADM or coordinator with
--    access, mandatory justification, any open non-compliment occurrence. Final statuses
--    CONCLUÍDO / CONCLUSÃO VALIDADA, closed_at, a 'force_completed' history event (who, when,
--    why) followed by 'closed'. Previous history untouched.
-- 4. Permanent deletion (BR-104, BR-105). public.admin_delete_staff and
--    public.admin_delete_condominium: ADM only, typed confirmation, one transaction. Storage
--    files are queued in private.storage_purge and removed through the Storage API by the
--    admin-users Edge Function (retried on every later call). Backups are never touched.
--
-- Additive for existing data: no occurrence, history row or structure changes except the
-- correction of stale name copies.
-- =============================================================================

-- ------------------------------------------------------------------ 1. current names
-- History rows stay immutable, except that the system may refresh the copied display name
-- (and nothing else) while zpc.name_sync = 'on' (set only inside the functions below).
create or replace function private.reject_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and coalesce(current_setting('zpc.name_sync', true), '') = 'on'
     and (to_jsonb(new) - 'actor_name' - 'uploaded_by_name')
       = (to_jsonb(old) - 'actor_name' - 'uploaded_by_name') then
    return new;
  end if;
  raise exception '% rows are immutable (% rejected).', tg_table_name, tg_op
    using errcode = 'insufficient_privilege';
end;
$$;

create function private.sync_person_name(p_user_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('zpc.name_sync', 'on', true);
  update public.occurrence_events set actor_name = p_name
   where actor_id = p_user_id and actor_name is distinct from p_name;
  update public.occurrence_attachments set uploaded_by_name = p_name
   where uploaded_by = p_user_id and uploaded_by_name is distinct from p_name;
  perform set_config('zpc.name_sync', '', true);
end;
$$;
revoke all on function private.sync_person_name(uuid, text) from public, anon, authenticated;

create function private.profiles_sync_name()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.sync_person_name(new.id, new.full_name);
  return null;
end;
$$;
revoke all on function private.profiles_sync_name() from public;

create trigger profiles_sync_name
  after update of full_name on public.profiles
  for each row when (new.full_name is distinct from old.full_name)
  execute function private.profiles_sync_name();

-- Correct the copies made before this migration (e.g. a coordinator renamed after acting).
do $$
declare r record;
begin
  for r in
    select distinct p.id, p.full_name from public.profiles p
    where exists (select 1 from public.occurrence_events e where e.actor_id = p.id and e.actor_name is distinct from p.full_name)
       or exists (select 1 from public.occurrence_attachments a where a.uploaded_by = p.id and a.uploaded_by_name is distinct from p.full_name)
  loop
    perform private.sync_person_name(r.id, r.full_name);
  end loop;
end $$;

-- A deleted person keeps their role in history but no name (BR-104).
alter table public.occurrence_attachments
  alter column uploaded_by drop not null,
  alter column uploaded_by_name drop not null;

-- ------------------------------------------------------------- 2/3. history event types
alter table public.occurrence_events drop constraint occurrence_events_event_type_check;
alter table public.occurrence_events add constraint occurrence_events_event_type_check
  check (event_type in ('created', 'supervisor_status', 'coordinator_status',
                        'observation', 'closed', 'reopened', 'force_completed'));

-- ------------------------------------------------------------------ 2. compliments
-- Consistency rules, extended:
--  * an occurrence may be past NOTIFICADO without an assignee (forced completion of a
--    never-assumed occurrence; the assignee's account permanently deleted); NOTIFICADO still
--    never has one;
--  * a compliment is closed exactly when both flows are CIENTE; any other occurrence exactly
--    when CONCLUÍDO + CONCLUSÃO VALIDADA (unchanged).
alter table public.occurrences drop constraint occurrences_assignee_consistent;
alter table public.occurrences add constraint occurrences_assignee_consistent
  check (supervisor_status <> 'notified' or assigned_to is null);
alter table public.occurrences drop constraint occurrences_closed_consistent;
alter table public.occurrences add constraint occurrences_closed_consistent
  check ((closed_at is not null) = case when category = 'compliment'
           then supervisor_status::text = 'acknowledged' and coordinator_status = 'acknowledged'
           else supervisor_status = 'completed' and coordinator_status = 'completion_validated' end);

-- Allowed statuses per category, for every path (workflow functions, forced completion,
-- direct API attempts are already impossible: clients have no UPDATE grant).
create function private.occurrences_category_flow()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.category = 'compliment' then
    if (new.supervisor_status is distinct from old.supervisor_status
          and new.supervisor_status::text not in ('notified', 'acknowledged'))
       or (new.coordinator_status is distinct from old.coordinator_status
          and new.coordinator_status::text not in ('notified', 'acknowledged')) then
      raise exception 'a compliment is only acknowledged' using errcode = 'ZP409';
    end if;
  elsif new.supervisor_status::text = 'acknowledged' then
    raise exception 'CIENTE is not a step of the encarregado flow for this occurrence' using errcode = 'ZP409';
  end if;
  return new;
end;
$$;
revoke all on function private.occurrences_category_flow() from public;

create trigger occurrences_category_flow
  before update on public.occurrences
  for each row execute function private.occurrences_category_flow();

-- NOTIFICADO → CIENTE. Coordinators: every category (unchanged). Encarregados: compliments only.
-- A compliment closes when both flows are CIENTE.
create or replace function public.occurrence_acknowledge(p_occurrence_id uuid, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.app_role := private.occurrence_actor_role();
  v_actor uuid := private.effective_user_id();
  o public.occurrences;
  v_event bigint;
begin
  o := private.occurrence_lock(p_occurrence_id);
  if v_role = 'supervisor' and o.category = 'compliment' then
    if o.supervisor_status <> 'notified' then
      raise exception 'occurrence already acknowledged' using errcode = 'ZP409';
    end if;
    update public.occurrences set supervisor_status = 'acknowledged', assigned_to = v_actor, last_event_at = now(),
           closed_at = case when coordinator_status = 'acknowledged' then now() end
     where id = p_occurrence_id returning * into o;
    v_event := private.occurrence_log(o, v_actor, 'supervisor_status', 'supervisor', 'notified', 'acknowledged',
                                      private.occurrence_note(p_note));
  elsif v_role = 'coordinator' then
    if o.coordinator_status <> 'notified' then
      raise exception 'occurrence already acknowledged' using errcode = 'ZP409';
    end if;
    update public.occurrences set coordinator_status = 'acknowledged', last_event_at = now(),
           closed_at = case when category = 'compliment' and supervisor_status::text = 'acknowledged' then now() end
     where id = p_occurrence_id returning * into o;
    v_event := private.occurrence_log(o, v_actor, 'coordinator_status', 'coordinator', 'notified', 'acknowledged',
                                      private.occurrence_note(p_note));
    if o.category <> 'compliment' then
      perform private.occurrence_after_change(p_occurrence_id, v_actor, v_event, 'acknowledged');
    end if;
  else
    raise exception 'not allowed to acknowledge' using errcode = '42501';
  end if;

  if o.category = 'compliment' and o.closed_at is not null then
    perform private.occurrence_log(o, v_actor, 'closed');
  end if;
end;
$$;

-- ------------------------------------------------------------- 3. forced completion
create function public.occurrence_force_complete(p_occurrence_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.app_role := private.occurrence_actor_role();
  v_actor uuid := private.effective_user_id();
  v_reason text := private.occurrence_note(p_reason);
  o public.occurrences;
  v_from text;
  v_closed bigint;
begin
  if v_role not in ('admin', 'coordinator') then
    raise exception 'only an administrator or a coordinator can force completion' using errcode = '42501';
  end if;
  o := private.occurrence_lock(p_occurrence_id);
  if v_reason is null then
    raise exception 'a justification is required to force completion' using errcode = '23514';
  end if;
  if o.category = 'compliment' then
    raise exception 'a compliment is only acknowledged' using errcode = 'ZP409';
  end if;
  if o.closed_at is not null then
    raise exception 'occurrence already closed' using errcode = 'ZP409';
  end if;
  v_from := o.supervisor_status::text || '/' || o.coordinator_status::text;
  update public.occurrences
     set supervisor_status = 'completed', coordinator_status = 'completion_validated',
         closed_at = now(), last_event_at = now()
   where id = p_occurrence_id returning * into o;
  perform private.occurrence_log(o, v_actor, 'force_completed', null, v_from, null, v_reason);
  v_closed := private.occurrence_log(o, v_actor, 'closed');
  perform private.occurrence_after_change(p_occurrence_id, v_actor, v_closed, 'closed');
end;
$$;
revoke all on function public.occurrence_force_complete(uuid, text) from public, anon;
grant execute on function public.occurrence_force_complete(uuid, text) to authenticated;

-- ------------------------------------------------------------ 4. permanent deletion
-- Storage files to remove through the Storage API (admin-users Edge Function).
create table private.storage_purge (
  id        bigint generated always as identity primary key,
  bucket_id text not null,
  name      text not null,
  reason    text not null,
  queued_at timestamptz not null default now(),
  unique (bucket_id, name)
);
alter table private.storage_purge enable row level security;
revoke all on private.storage_purge from public, anon, authenticated;

create function public.storage_purge_claim(p_limit integer default 500)
returns table (id bigint, bucket_id text, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.bucket_id, s.name from private.storage_purge s
  order by s.id limit least(greatest(p_limit, 1), 1000);
$$;

create function public.storage_purge_done(p_ids bigint[])
returns void
language sql
security definer
set search_path = ''
as $$
  delete from private.storage_purge where id = any (p_ids);
$$;
revoke all on function public.storage_purge_claim(integer), public.storage_purge_done(bigint[])
  from public, anon, authenticated;
grant execute on function public.storage_purge_claim(integer), public.storage_purge_done(bigint[])
  to service_role;

-- The calling administrator, or 42501.
create function private.require_admin()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if private.current_app_role() is distinct from 'admin' then
    raise exception 'Administrators only.' using errcode = '42501';
  end if;
  return private.effective_user_id();
end;
$$;
revoke all on function private.require_admin() from public, anon, authenticated;

-- Guard triggers (immutable history, audit protection, assignment rules) are switched off for
-- the deleting transaction only: ALTER TABLE is transactional, the tables stay locked until
-- commit and the triggers are switched on again before it (or by the rollback).
create function private.purge_triggers(p_enable boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare t text;
begin
  -- Deferred checks already queued in this transaction run now (ALTER TABLE needs none pending).
  set constraints all immediate;
  foreach t in array array['public.profiles', 'public.user_condominiums', 'public.condominiums',
    'public.condominium_levels', 'public.environments', 'public.qr_codes', 'public.qr_templates',
    'public.qr_template_versions', 'public.qr_template_environments', 'public.manifestations',
    'public.manifestation_attachments', 'public.occurrences', 'public.occurrence_events',
    'public.occurrence_attachments', 'public.notifications', 'public.audit_log'] loop
    execute format('alter table %s %s trigger user', t, case when p_enable then 'enable' else 'disable' end);
  end loop;
end;
$$;
revoke all on function private.purge_triggers(boolean) from public, anon, authenticated;

create function private.confirm_matches(p_typed text, variadic p_names text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(lower(btrim(p_typed)), '') <> ''
     and lower(btrim(p_typed)) = any (select lower(btrim(n)) from unnest(p_names) n where n is not null);
$$;

-- One summary line in the audit log (no personal data).
create function private.audit_deletion(p_actor uuid, p_table text, p_record uuid, p_condominium uuid, p_data jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_log (actor_id, actor_app_role, request_role, action, table_name, record_id, condominium_id, old_data, new_data)
  values (p_actor, 'admin', 'authenticated', 'delete', p_table, p_record::text, p_condominium,
          jsonb_build_object('permanently_deleted', true) || p_data, null);
$$;
revoke all on function private.audit_deletion(uuid, text, uuid, uuid, jsonb) from public, anon, authenticated;

-- PERMANENT deletion of a team account (BR-104). Removes the Auth user (sessions, refresh
-- tokens, identities), the profile, assignments, notifications, push subscriptions, pending
-- uploads and personal audit data. History keeps the event with the actor's ROLE but no id and
-- no name; open occurrences the person had assumed lose the assignment (ADM/coordinator can
-- force their completion). Not recoverable. Deactivation is unchanged and reversible.
create or replace function public.admin_delete_staff(p_user_id uuid, p_confirm text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_admin();
  p public.profiles;
  v_files integer;
begin
  select * into p from public.profiles where id = p_user_id for update;
  if not found then
    raise exception 'Account not found.' using errcode = 'P0002';
  end if;
  if p.id = v_actor then
    raise exception 'You cannot delete your own account.' using errcode = '23514';
  end if;
  if p.role = 'admin' and not exists (
       select 1 from public.profiles a
       where a.role = 'admin' and a.is_active and a.suspended_at is null and a.id <> p.id) then
    raise exception 'Cannot delete the last active administrator.' using errcode = '23514';
  end if;
  if not private.confirm_matches(p_confirm, p.full_name, p.username) then
    raise exception 'Confirmation does not match the account name.' using errcode = '23514';
  end if;

  perform private.purge_triggers(false);

  -- Pending (never attached) uploads of this person: files removed, slots deleted.
  insert into private.storage_purge (bucket_id, name, reason)
  select 'occurrence-evidence', s.storage_path, 'account ' || p.id
    from private.occurrence_upload_slots s where s.uploaded_by = p.id and s.used_at is null
  on conflict do nothing;
  get diagnostics v_files = row_count;
  delete from private.occurrence_upload_slots where uploaded_by = p.id;

  delete from private.push_deliveries d
   using public.push_subscriptions s where s.id = d.subscription_id and s.user_id = p.id;
  delete from private.push_deliveries d
   using public.notifications n where n.id = d.notification_id and n.recipient_id = p.id;
  delete from public.push_subscriptions where user_id = p.id;
  delete from public.notifications where recipient_id = p.id;

  -- Operational history: keep the record and the role, drop the identity.
  update public.occurrence_events set actor_id = null, actor_name = null where actor_id = p.id;
  update public.occurrence_attachments set uploaded_by = null, uploaded_by_name = null where uploaded_by = p.id;
  update public.occurrences set assigned_to = null where assigned_to = p.id;

  -- Personal data in the audit log of this profile (name, username, phone, e-mail).
  update public.audit_log
     set old_data = case when old_data is null then null else jsonb_build_object('id', p.id, 'redacted', true) end,
         new_data = case when new_data is null then null else jsonb_build_object('id', p.id, 'redacted', true) end
   where table_name = 'profiles' and record_id = p.id::text;

  delete from private.login_attempts where lower(username) = lower(p.username);
  delete from public.user_condominiums where user_id = p.id;
  delete from public.profiles where id = p.id;       -- created_by references → null
  delete from auth.users where id = p.id;             -- sessions, refresh tokens, identities

  perform private.audit_deletion(v_actor, 'profiles', p.id, null, jsonb_build_object('role', p.role));
  perform private.purge_triggers(true);
  return jsonb_build_object('deleted', true, 'files_queued', v_files);
end;
$$;
revoke all on function public.admin_delete_staff(uuid, text) from public, anon;
grant execute on function public.admin_delete_staff(uuid, text) to authenticated;

-- PERMANENT deletion of a condominium and everything that belongs only to it (BR-105):
-- assignments, levels, environments, QR Codes, manifestations, occurrences, history,
-- attachments, notifications, pending uploads, its audit trail and every Storage file under its
-- prefixes (queued for the Storage API). Accounts are kept (they may serve other condominiums).
create or replace function public.admin_delete_condominium(p_condominium_id uuid, p_confirm text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.require_admin();
  c public.condominiums;
  v_counts jsonb;
  v_files integer;
begin
  select * into c from public.condominiums where id = p_condominium_id for update;
  if not found then
    raise exception 'Condominium not found.' using errcode = 'P0002';
  end if;
  if not private.confirm_matches(p_confirm, c.name) then
    raise exception 'Confirmation does not match the condominium name.' using errcode = '23514';
  end if;

  v_counts := jsonb_build_object(
    'levels', (select count(*) from public.condominium_levels where condominium_id = c.id),
    'environments', (select count(*) from public.environments where condominium_id = c.id),
    'qr_codes', (select count(*) from public.qr_codes q join public.environments e on e.id = q.environment_id where e.condominium_id = c.id),
    'occurrences', (select count(*) from public.occurrences where condominium_id = c.id));

  -- Every file of this condominium: by database row and by storage prefix (also orphans).
  insert into private.storage_purge (bucket_id, name, reason)
  select bucket_id, name, 'condominium ' || c.id from (
    select 'manifestation-attachments' as bucket_id, a.storage_path as name
      from public.manifestation_attachments a where a.condominium_id = c.id
    union select 'occurrence-evidence', a.storage_path
      from public.occurrence_attachments a where a.condominium_id = c.id
    union select 'occurrence-evidence', s.storage_path
      from private.occurrence_upload_slots s join public.occurrences o on o.id = s.occurrence_id
     where o.condominium_id = c.id
    union select 'manifestation-attachments', s.storage_path
      from private.public_upload_slots s join public.qr_codes q on q.id = s.qr_code_id
      join public.environments e on e.id = q.environment_id where e.condominium_id = c.id
    union select o.bucket_id, o.name from storage.objects o
     where o.bucket_id = 'occurrence-evidence' and o.name like c.id::text || '/%'
    union select o.bucket_id, o.name from storage.objects o
     where o.bucket_id = 'manifestation-attachments'
       and split_part(o.name, '/', 1) in (
         select q.id::text from public.qr_codes q join public.environments e on e.id = q.environment_id
          where e.condominium_id = c.id)
  ) f
  on conflict do nothing;
  get diagnostics v_files = row_count;

  perform private.purge_triggers(false);

  delete from private.push_deliveries d using public.notifications n
   where n.id = d.notification_id and n.condominium_id = c.id;
  delete from public.notifications where condominium_id = c.id;
  delete from public.occurrence_attachments where condominium_id = c.id;
  delete from private.occurrence_upload_slots s using public.occurrences o
   where o.id = s.occurrence_id and o.condominium_id = c.id;
  delete from public.occurrence_events where condominium_id = c.id;
  delete from public.occurrences where condominium_id = c.id;
  delete from public.manifestation_attachments where condominium_id = c.id;
  delete from private.public_upload_slots s using public.qr_codes q, public.environments e
   where q.id = s.qr_code_id and e.id = q.environment_id and e.condominium_id = c.id;
  delete from public.manifestations where condominium_id = c.id;
  delete from public.qr_codes q using public.environments e
   where e.id = q.environment_id and e.condominium_id = c.id;
  delete from public.qr_template_environments where condominium_id = c.id;
  delete from public.environments where condominium_id = c.id;
  delete from public.condominium_levels where condominium_id = c.id;
  delete from public.user_condominiums where condominium_id = c.id;
  delete from public.audit_log where condominium_id = c.id
     or (table_name = 'condominiums' and record_id = c.id::text);
  delete from public.condominiums where id = c.id;

  perform private.audit_deletion(v_actor, 'condominiums', c.id, null, v_counts);
  perform private.purge_triggers(true);
  return v_counts || jsonb_build_object('deleted', true, 'files_queued', v_files);
end;
$$;
revoke all on function public.admin_delete_condominium(uuid, text) from public, anon;
grant execute on function public.admin_delete_condominium(uuid, text) to authenticated;
