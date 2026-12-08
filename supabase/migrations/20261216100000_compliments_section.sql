-- =============================================================================
-- ZAP PRO | CONNECT — compliments are their own read-only section, without any workflow
-- (BR-107; replaces BR-102).
--
-- A compliment ("REGISTRAR UM ELOGIO") is resident feedback, not an operational task:
--  1. It is the manifestation itself (public.manifestations, category = 'compliment'): text,
--     condominium, location, submission date and resident attachments. No occurrence is created
--     for it any more, so it has no status, no assignee, no history steps and no notifications.
--  2. Compliments created before this migration had a workflow wrapper (an occurrence row with
--     its events and notifications). The manifestations (the compliments themselves) and their
--     attachments are kept untouched; the wrappers are moved, whole, into the private archive
--     private.compliment_workflow_archive (JSON copies of every row) and removed from the
--     occurrence tables. The audit log is not touched.
--  3. The database refuses any compliment occurrence from now on (CHECK), and the encarregado
--     "CIENTE" step introduced for compliments is retired (the enum value stays, unused).
--  4. public.compliments: read-only view (security invoker: the RLS of manifestations,
--     condominiums, environments and levels applies, i.e. the caller's condominiums only) used
--     by the Elogios section for ADM, coordinators and encarregados alike.
--  5. public.dashboard_summary counts compliments from the manifestations, so every compliment
--     indicator (total, share by category, per-environment column, volume) stays exact.
-- Additive for compliments and for every other occurrence: no manifestation, attachment,
-- regular occurrence or audit row is changed or deleted.
-- =============================================================================

-- ------------------------------------------------------------------ 2. archive wrappers
create table private.compliment_workflow_archive (
  occurrence_id    uuid primary key,
  manifestation_id uuid not null,
  condominium_id   uuid not null,
  archived_at      timestamptz not null default now(),
  occurrence       jsonb not null,
  events           jsonb not null default '[]',
  notifications    jsonb not null default '[]',
  push_deliveries  jsonb not null default '[]',
  attachments      jsonb not null default '[]',
  upload_slots     jsonb not null default '[]'
);
alter table private.compliment_workflow_archive enable row level security;
revoke all on private.compliment_workflow_archive from public, anon, authenticated;

insert into private.compliment_workflow_archive
  (occurrence_id, manifestation_id, condominium_id, occurrence, events, notifications,
   push_deliveries, attachments, upload_slots)
select o.id, o.manifestation_id, o.condominium_id, to_jsonb(o),
  coalesce((select jsonb_agg(to_jsonb(e) order by e.id) from public.occurrence_events e where e.occurrence_id = o.id), '[]'),
  coalesce((select jsonb_agg(to_jsonb(n)) from public.notifications n where n.occurrence_id = o.id), '[]'),
  coalesce((select jsonb_agg(to_jsonb(d)) from private.push_deliveries d
             join public.notifications n on n.id = d.notification_id where n.occurrence_id = o.id), '[]'),
  coalesce((select jsonb_agg(to_jsonb(a)) from public.occurrence_attachments a where a.occurrence_id = o.id), '[]'),
  coalesce((select jsonb_agg(to_jsonb(s)) from private.occurrence_upload_slots s where s.occurrence_id = o.id), '[]')
from public.occurrences o
where o.category = 'compliment';

-- Remove the archived wrappers (history guards are switched off for this transaction only;
-- storage files, if any, are left in place: their paths are in the archive).
select private.purge_triggers(false);
delete from private.push_deliveries d using public.notifications n, private.compliment_workflow_archive a
 where n.id = d.notification_id and n.occurrence_id = a.occurrence_id;
delete from public.notifications n using private.compliment_workflow_archive a where n.occurrence_id = a.occurrence_id;
delete from public.occurrence_attachments x using private.compliment_workflow_archive a where x.occurrence_id = a.occurrence_id;
delete from private.occurrence_upload_slots x using private.compliment_workflow_archive a where x.occurrence_id = a.occurrence_id;
delete from public.occurrence_events x using private.compliment_workflow_archive a where x.occurrence_id = a.occurrence_id;
delete from public.occurrences x using private.compliment_workflow_archive a where x.id = a.occurrence_id;
select private.purge_triggers(true);

-- ------------------------------------------------------------------ 1/3. no workflow
-- New compliments: the manifestation only (no occurrence, no notification).
create or replace function private.manifestations_create_occurrence()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.occurrences;
  v_event bigint;
begin
  if new.category = 'compliment' then
    return null; -- compliments have no workflow (BR-107)
  end if;
  insert into public.occurrences (manifestation_id, condominium_id, environment_id, protocol, category, opened_at, last_event_at)
  values (new.id, new.condominium_id, new.environment_id, new.protocol, new.category, new.submitted_at, new.submitted_at)
  on conflict (manifestation_id) do nothing
  returning * into o;
  if o.id is null then
    return null; -- never a second occurrence for the same manifestation
  end if;
  v_event := private.occurrence_log(o, null, 'created');
  perform private.occurrence_notify(v_event, 'created', private.occurrence_recipients(o, 'created'));
  return null;
end;
$$;

drop trigger occurrences_category_flow on public.occurrences;
drop function private.occurrences_category_flow();

alter table public.occurrences add constraint occurrences_not_compliment
  check (category <> 'compliment');
alter table public.occurrences add constraint occurrences_no_supervisor_ack
  check (supervisor_status::text <> 'acknowledged');
alter table public.occurrences drop constraint occurrences_closed_consistent;
alter table public.occurrences add constraint occurrences_closed_consistent
  check ((closed_at is not null) = (supervisor_status = 'completed' and coordinator_status = 'completion_validated'));

-- CIENTE is again a coordinator step only (as before the compliment flow).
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
  if v_role <> 'coordinator' then
    raise exception 'only a coordinator can acknowledge' using errcode = '42501';
  end if;
  if o.coordinator_status <> 'notified' then
    raise exception 'occurrence already acknowledged' using errcode = 'ZP409';
  end if;
  update public.occurrences set coordinator_status = 'acknowledged', last_event_at = now()
   where id = p_occurrence_id returning * into o;
  v_event := private.occurrence_log(o, v_actor, 'coordinator_status', 'coordinator', 'notified', 'acknowledged',
                                    private.occurrence_note(p_note));
  perform private.occurrence_after_change(p_occurrence_id, v_actor, v_event, 'acknowledged');
end;
$$;

-- ------------------------------------------------------------------ 4. read-only view
create view public.compliments with (security_invoker = true) as
select m.id,
       m.protocol,
       m.condominium_id,
       c.name as condominium_name,
       m.environment_id,
       m.submitted_at,
       m.observation,
       m.environment_name as original_environment_name,
       m.level_kind as original_level_kind,
       m.level_number as original_level_number,
       m.level_name as original_level_name,
       e.name as current_environment_name,
       e.is_active as current_environment_active,
       l.kind as current_level_kind,
       l.number as current_level_number,
       l.name as current_level_name,
       (m.environment_name is distinct from e.name or m.level_kind is distinct from l.kind
        or m.level_number is distinct from l.number or m.level_name is distinct from l.name) as location_changed,
       (select count(*) from public.manifestation_attachments a where a.manifestation_id = m.id)::integer as attachment_count
  from public.manifestations m
  join public.condominiums c on c.id = m.condominium_id
  join public.environments e on e.id = m.environment_id
  left join public.condominium_level_labels l on l.id = e.level_id
 where m.category = 'compliment';
revoke all on public.compliments from public, anon, authenticated;
grant select on public.compliments to authenticated;

-- ------------------------------------------------------------------ 5. dashboard
-- Same function as before; compliments come from the manifestations (cm) and are added to
-- the total, the category breakdown (no open/closed: they have no status), the environment
-- table and the received volume. Status, encarregado and coordinator filters exclude them.
create or replace function public.dashboard_summary(p_from timestamp with time zone, p_to timestamp with time zone, p_condominium_id uuid DEFAULT NULL::uuid, p_environment_id uuid DEFAULT NULL::uuid, p_category public.manifestation_category DEFAULT NULL::public.manifestation_category, p_supervisor_id uuid DEFAULT NULL::uuid, p_coordinator_id uuid DEFAULT NULL::uuid, p_status text DEFAULT NULL::text, p_time_zone text DEFAULT 'America/Sao_Paulo'::text)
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
  -- Compliments (BR-107): manifestations without workflow.
  cm as (
    select m.id, m.condominium_id, m.environment_id, m.category, m.submitted_at
    from public.manifestations m
    where m.category = 'compliment'
      and m.submitted_at >= p_from and m.submitted_at < p_to
      and (p_condominium_id is null or m.condominium_id = p_condominium_id)
      and (p_environment_id is null or m.environment_id = p_environment_id)
      and (p_category is null or p_category = 'compliment')
      and p_supervisor_id is null and p_coordinator_id is null and p_status is null
  ),
  -- Every received manifestation: occurrences and compliments.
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
                 select 'compliment'::public.manifestation_category, count(*), 0, 0
                 from cm having count(*) > 0) x on x.category = k.code),
    'by_environment', coalesce((
      select jsonb_agg(row_to_json(r)::jsonb order by r.total desc, r.environment)
      from (
        select u.environment_id, e.name as environment, c.name as condominium, u.condominium_id,
               l.kind as level_kind, l.number as level_number, l.name as level_name,
               count(*) as total,
               count(*) filter (where u.is_open) as open,
               count(*) filter (where u.category = 'cleaning_reinforcement') as cleaning_reinforcement,
               count(*) filter (where u.category = 'caretaking_attention') as caretaking_attention,
               count(*) filter (where u.category = 'improvement_suggestion') as improvement_suggestion,
               count(*) filter (where u.category = 'compliment') as compliment,
               max(u.at) as last_at
        from u
        join public.environments e on e.id = u.environment_id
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
