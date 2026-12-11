-- =============================================================================
-- ZAP PRO | CONNECT 1.6.0 — Condominium Master QR Code (BR-114)
--
-- One permanent QR Code per condominium that belongs to the condominium itself, in addition
-- to the environment QR Codes (which are unchanged):
--   * qr_codes.scope: 'environment' (every existing row, default) or 'condominium' (Master).
--     A Master QR Code has environment_id NULL; an environment QR Code always has one
--     (CHECK qr_codes_scope_target). At most one Master per condominium (unique index).
--   * Created by a trigger in the same transaction as the condominium (a condominium is never
--     left without it); existing condominiums are backfilled idempotently.
--   * Resolver: a Master token resolves to its condominium only; the public form shows the
--     condominium's name and asks nothing more. Environment tokens resolve exactly as before.
--   * Submissions through it belong to the condominium: manifestation / occurrence with
--     environment_id NULL and no environment name (nothing invented). Views and the dashboard
--     show such rows under the condominium's name (condominium_level = true).
--
-- Additive and backward compatible: no existing QR Code, manifestation, occurrence or
-- environment row is updated or deleted. Existing QR identity protections stay in force
-- (token, condominium, environment and now scope can never change).
-- =============================================================================

-- ------------------------------------------------------------------ 1. qr_codes.scope
alter table public.qr_codes
  add column scope text not null default 'environment'
    constraint qr_codes_scope_check check (scope in ('environment', 'condominium'));
comment on column public.qr_codes.scope is
  'environment: QR Code of one environment (environment_id set). condominium: the condominium''s Master QR Code (environment_id NULL), at most one per condominium (BR-114).';

alter table public.qr_codes alter column environment_id drop not null;
alter table public.qr_codes add constraint qr_codes_scope_target
  check ((scope = 'environment') = (environment_id is not null));
-- The composite (condominium_id, environment_id) key does not check a NULL environment:
-- a Master QR Code references its condominium directly.
alter table public.qr_codes add constraint qr_codes_condominium_fkey
  foreign key (condominium_id) references public.condominiums (id) on delete restrict;
create unique index qr_codes_one_master_per_condominium
  on public.qr_codes (condominium_id) where scope = 'condominium';

grant select (scope) on public.qr_codes to authenticated;

-- Guard: environment QR Codes exactly as before; Master QR Codes need only their condominium.
-- The identity (token, condominium, environment, scope) never changes.
create or replace function private.qr_codes_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.template_id := null;
    new.template_version_id := null;
    if new.scope = 'condominium' then
      if new.environment_id is not null then
        raise exception 'A condominium Master QR Code has no environment.' using errcode = 'check_violation';
      end if;
      if not exists (select 1 from public.condominiums c where c.id = new.condominium_id) then
        raise exception 'Condominium not found.' using errcode = 'check_violation';
      end if;
    else
      select e.condominium_id into new.condominium_id
      from public.environments e where e.id = new.environment_id;
      if not exists (
        select 1 from public.environments e join public.condominiums c on c.id = e.condominium_id
        where e.id = new.environment_id and e.is_active and c.is_active
      ) then
        raise exception 'QR Codes can only be created for an active environment of an active condominium.'
          using errcode = 'check_violation';
      end if;
    end if;
  else
    if new.public_token   is distinct from old.public_token
    or new.condominium_id is distinct from old.condominium_id
    or new.environment_id is distinct from old.environment_id
    or new.scope          is distinct from old.scope then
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

-- System log of QR Codes: always with the condominium (a Master QR Code has no environment).
create or replace function private.system_log_qr_code()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.log_event('qr_code', 'qr_created', new.condominium_id, null, null, new.environment_id,
      new.id, coalesce(new.label, case when new.scope = 'condominium' then
        (select c.name from public.condominiums c where c.id = new.condominium_id) end),
      case when new.scope = 'condominium' then '{"scope":"condominium"}'::jsonb else '{}'::jsonb end,
      coalesce(auth.uid(), new.created_by), new.created_at);
    return null;
  end if;
  if new.is_active is distinct from old.is_active then
    perform private.log_event('qr_code', case when new.is_active then 'qr_reactivated' else 'qr_deactivated' end,
      new.condominium_id, null, null, new.environment_id, new.id, new.label,
      jsonb_strip_nulls(jsonb_build_object('reason', new.deactivation_reason)));
  end if;
  if new.environment_id is distinct from old.environment_id or new.label is distinct from old.label
     or new.template_id is distinct from old.template_id then
    perform private.log_event('qr_code', 'qr_changed', new.condominium_id, null, null, new.environment_id, new.id, new.label,
      jsonb_strip_nulls(jsonb_build_object(
        'environment_changed', nullif(new.environment_id is distinct from old.environment_id, false),
        'label_changed', nullif(new.label is distinct from old.label, false),
        'template_changed', nullif(new.template_id is distinct from old.template_id, false))));
  end if;
  return null;
end;
$$;

-- ------------------------------------------------------------------ 2. creation + backfill
create function private.condominiums_create_master_qr()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Same transaction as the condominium: if this fails, the condominium is not created.
  insert into public.qr_codes (condominium_id, scope, created_by)
  values (new.id, 'condominium', new.created_by)
  on conflict (condominium_id) where scope = 'condominium' do nothing;
  return null;
end;
$$;
revoke all on function private.condominiums_create_master_qr() from public;

create trigger condominiums_master_qr
  after insert on public.condominiums
  for each row execute function private.condominiums_create_master_qr();

-- Existing condominiums (idempotent: never a second Master QR Code).
insert into public.qr_codes (condominium_id, scope, created_by)
select c.id, 'condominium', c.created_by
  from public.condominiums c
 where not exists (select 1 from public.qr_codes q where q.condominium_id = c.id and q.scope = 'condominium')
on conflict (condominium_id) where scope = 'condominium' do nothing;

-- ------------------------------------------------------------------ 3. resolver
-- Environment QR Codes: unchanged (active QR, environment and condominium). Master QR Codes:
-- active QR and condominium; no environment and no level.
create or replace function private.public_qr(p_token text)
returns table (qr_code_id uuid, condominium_id uuid, environment_id uuid, level_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select q.id, q.condominium_id, q.environment_id, e.level_id
  from public.qr_codes q
  left join public.environments e on e.id = q.environment_id
  join public.condominiums c on c.id = q.condominium_id
  where p_token ~ '^[A-Za-z0-9_-]{22}$'
    and q.public_token = p_token
    and q.is_active and c.is_active
    and case when q.scope = 'condominium' then q.environment_id is null
             else coalesce(e.is_active, false) end;
$$;

-- The form shows the environment, or — for a Master QR Code — the condominium's name in its
-- place (scope tells the form there is no environment to show).
create or replace function public.public_form_resolve(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'condominium', c.name,
    'environment', coalesce(e.name, c.name),
    'scope', case when r.environment_id is null then 'condominium' else 'environment' end,
    'level', case when l.id is null then null
                  else jsonb_build_object('kind', l.kind, 'number', l.number, 'name', l.name) end,
    'categories', (select jsonb_agg(jsonb_build_object('code', mc.code, 'label', mc.label) order by mc.sort_order)
                   from public.manifestation_categories() mc),
    'limits', (select jsonb_build_object(
                 'max_photos', s.max_photos, 'max_photo_bytes', s.max_photo_bytes,
                 'max_videos', s.max_videos, 'max_video_bytes', s.max_video_bytes,
                 'max_video_seconds', s.max_video_seconds,
                 'max_observation_chars', s.max_observation_chars)
               from private.public_form_settings s)
  )
  from private.public_qr(p_token) r
  join public.condominiums c on c.id = r.condominium_id
  left join public.environments e on e.id = r.environment_id
  left join public.condominium_level_labels l on l.id = r.level_id;
$$;

-- ------------------------------------------------------------------ 4. condominium-level submissions
-- public_form_submit is unchanged: for a Master QR Code it stores environment_id, level and
-- environment_name as NULL (the snapshot of a place that does not exist), never an invented one.
alter table public.manifestations alter column environment_id drop not null;
alter table public.manifestations alter column environment_name drop not null;
alter table public.manifestations add constraint manifestations_location_consistent
  check ((environment_id is null) = (environment_name is null));
comment on column public.manifestations.environment_id is
  'Environment of the QR Code used; NULL for a submission through the condominium''s Master QR Code (BR-114).';

alter table public.occurrences alter column environment_id drop not null;
comment on column public.occurrences.environment_id is
  'Environment of the submission; NULL for a condominium-level submission (Master QR Code, BR-114).';

create or replace function private.occurrences_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'occurrences are never deleted' using errcode = '42501';
  end if;
  if new.id <> old.id or new.manifestation_id <> old.manifestation_id
     or new.condominium_id <> old.condominium_id
     or new.environment_id is distinct from old.environment_id
     or new.protocol <> old.protocol or new.category <> old.category or new.opened_at <> old.opened_at
     or new.cycle < old.cycle then
    raise exception 'occurrence identity is immutable' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Locations: a condominium-level row shows the condominium's name and is flagged
-- (condominium_level); environment rows are exactly as before.
create or replace view public.occurrence_locations
with (security_invoker = true) as
select
  o.id as occurrence_id,
  o.condominium_id,
  o.environment_id,
  coalesce(m.environment_name, c.name) as original_environment_name,
  m.level_kind as original_level_kind,
  m.level_number as original_level_number,
  m.level_name as original_level_name,
  coalesce(e.name, c.name) as current_environment_name,
  coalesce(e.is_active, true) as current_environment_active,
  l.kind as current_level_kind,
  l.number as current_level_number,
  l.name as current_level_name,
  case when o.environment_id is null then false
       else (m.environment_name is distinct from e.name or m.level_kind is distinct from l.kind
             or m.level_number is distinct from l.number or m.level_name is distinct from l.name) end
    as location_changed,
  (o.environment_id is null) as condominium_level
from public.occurrences o
join public.manifestations m on m.id = o.manifestation_id
join public.condominiums c on c.id = o.condominium_id
left join public.environments e on e.id = o.environment_id
left join public.condominium_level_labels l on l.id = e.level_id;

create or replace view public.compliments
with (security_invoker = true) as
select
  m.id,
  m.protocol,
  m.condominium_id,
  c.name as condominium_name,
  m.environment_id,
  m.submitted_at,
  m.observation,
  coalesce(m.environment_name, c.name) as original_environment_name,
  m.level_kind as original_level_kind,
  m.level_number as original_level_number,
  m.level_name as original_level_name,
  coalesce(e.name, c.name) as current_environment_name,
  coalesce(e.is_active, true) as current_environment_active,
  l.kind as current_level_kind,
  l.number as current_level_number,
  l.name as current_level_name,
  case when m.environment_id is null then false
       else (m.environment_name is distinct from e.name or m.level_kind is distinct from l.kind
             or m.level_number is distinct from l.number or m.level_name is distinct from l.name) end
    as location_changed,
  (select count(*) from public.manifestation_attachments a where a.manifestation_id = m.id)::integer
    as attachment_count,
  (m.environment_id is null) as condominium_level
from public.manifestations m
join public.condominiums c on c.id = m.condominium_id
left join public.environments e on e.id = m.environment_id
left join public.condominium_level_labels l on l.id = e.level_id
where m.category = 'compliment';

create or replace view public.feedback
with (security_invoker = true) as
select
  m.id,
  m.protocol,
  m.category,
  case m.category when 'compliment' then 'compliment' else 'suggestion' end as kind,
  m.condominium_id,
  c.name as condominium_name,
  m.environment_id,
  m.submitted_at,
  m.observation,
  coalesce(m.environment_name, c.name) as original_environment_name,
  m.level_kind as original_level_kind,
  m.level_number as original_level_number,
  m.level_name as original_level_name,
  coalesce(e.name, c.name) as current_environment_name,
  coalesce(e.is_active, true) as current_environment_active,
  l.kind as current_level_kind,
  l.number as current_level_number,
  l.name as current_level_name,
  case when m.environment_id is null then false
       else (m.environment_name is distinct from e.name or m.level_kind is distinct from l.kind
             or m.level_number is distinct from l.number or m.level_name is distinct from l.name) end
    as location_changed,
  (select count(*) from public.manifestation_attachments a where a.manifestation_id = m.id)::integer
    as attachment_count,
  exists (select 1 from public.notifications n
           where n.manifestation_id = m.id and n.read_at is null
             and n.recipient_id = (select private.effective_user_id())) as unread,
  (m.environment_id is null) as condominium_level
from public.manifestations m
join public.condominiums c on c.id = m.condominium_id
left join public.environments e on e.id = m.environment_id
left join public.condominium_level_labels l on l.id = e.level_id
where m.category in ('compliment', 'improvement_suggestion');

-- ------------------------------------------------------------------ 5. permanent deletion
-- A condominium's QR Codes (environment and Master) are found by condominium_id.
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
    'qr_codes', (select count(*) from public.qr_codes q where q.condominium_id = c.id),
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
     where q.condominium_id = c.id
    union select o.bucket_id, o.name from storage.objects o
     where o.bucket_id = 'occurrence-evidence' and o.name like c.id::text || '/%'
    union select o.bucket_id, o.name from storage.objects o
     where o.bucket_id = 'manifestation-attachments'
       and split_part(o.name, '/', 1) in (
         select q.id::text from public.qr_codes q where q.condominium_id = c.id)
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
  delete from private.public_upload_slots s using public.qr_codes q
   where q.id = s.qr_code_id and q.condominium_id = c.id;
  delete from public.manifestations where condominium_id = c.id;
  delete from public.qr_codes q where q.condominium_id = c.id;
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

-- ------------------------------------------------------------------ 6. dashboard
-- by_environment: condominium-level submissions form one row per condominium (named after it,
-- condominium_level = true) instead of being left out. Everything else is unchanged.
CREATE OR REPLACE FUNCTION public.dashboard_summary(p_from timestamp with time zone, p_to timestamp with time zone, p_condominium_id uuid DEFAULT NULL::uuid, p_environment_id uuid DEFAULT NULL::uuid, p_category manifestation_category DEFAULT NULL::manifestation_category, p_supervisor_id uuid DEFAULT NULL::uuid, p_coordinator_id uuid DEFAULT NULL::uuid, p_status text DEFAULT NULL::text, p_time_zone text DEFAULT 'America/Sao_Paulo'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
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
  -- Elogios e Sugestões (BR-107, BR-109): manifestations without workflow.
  cm as (
    select m.id, m.condominium_id, m.environment_id, m.category, m.submitted_at
    from public.manifestations m
    where m.category in ('compliment', 'improvement_suggestion')
      and m.submitted_at >= p_from and m.submitted_at < p_to
      and (p_condominium_id is null or m.condominium_id = p_condominium_id)
      and (p_environment_id is null or m.environment_id = p_environment_id)
      and (p_category is null or p_category = m.category)
      and p_supervisor_id is null and p_coordinator_id is null and p_status is null
  ),
  -- Every received manifestation: occurrences, compliments and suggestions.
  u as (
    select s.environment_id, s.condominium_id, s.category, s.opened_at as at,
           s.closed_at is null as is_open
    from s
    union all
    select cm.environment_id, cm.condominium_id, cm.category, cm.submitted_at, false
    from cm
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
        'manifestations', count(*) + (select count(*) from cm),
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
                 from s group by s.category
                 union all
                 select cm.category, count(*), 0, 0
                 from cm group by cm.category) x on x.category = k.code),
    'by_environment', coalesce((
      select jsonb_agg(row_to_json(r)::jsonb order by r.total desc, r.environment)
      from (
        select u.environment_id, coalesce(e.name, c.name) as environment, c.name as condominium, u.condominium_id,
               (u.environment_id is null) as condominium_level,
               l.kind as level_kind, l.number as level_number, l.name as level_name,
               count(*) as total,
               count(*) filter (where u.is_open) as open,
               count(*) filter (where u.category = 'cleaning_reinforcement') as cleaning_reinforcement,
               count(*) filter (where u.category = 'caretaking_attention') as caretaking_attention,
               count(*) filter (where u.category = 'improvement_suggestion') as improvement_suggestion,
               count(*) filter (where u.category = 'compliment') as compliment,
               max(u.at) as last_at
        from u
        -- Condominium-level submissions (Master QR Code, 1.6.0) have no environment: one row per
        -- condominium, named after it.
        left join public.environments e on e.id = u.environment_id
        join public.condominiums c on c.id = u.condominium_id
        left join public.condominium_level_labels l on l.id = e.level_id
        group by u.environment_id, e.name, c.name, u.condominium_id, l.kind, l.number, l.name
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
               'received', (select count(*) from u
                            where date_trunc(v_bucket, u.at at time zone p_time_zone)::date = b.d),
               'closed', (select count(*) from s
                          where s.closed_at is not null
                            and date_trunc(v_bucket, s.closed_at at time zone p_time_zone)::date = b.d))
             order by b.d)
      from buckets b)
  ) into v_result;

  return v_result;
end;
$function$;
