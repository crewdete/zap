-- Phase 06 — supervision dashboard (server-side aggregation) and retirement of environment
-- guidance. Additive and non-destructive: no table, column or row is dropped.
--
-- Dashboard access (owner decision, Phase 06): ADM and coordinators with TODOS (scope 'all').
-- Coordinators restricted to specific condominiums and encarregados are refused (42501).
-- The functions run as the CALLER (security invoker), so every row they read is still filtered
-- by the existing RLS policies; the role check is an additional gate, not the only one.

-- ------------------------------------------------------------------- environment guidance
-- Retired as a product feature (owner decision, Phase 06). The stored text is kept (history,
-- audit_log) but is no longer readable or writable through the API.
revoke insert (resident_guidance), update (resident_guidance) on table public.environments from authenticated;
revoke select on table public.environments from authenticated;
grant select (id, condominium_id, name, location, sort_order, is_active, archived_at,
              created_at, updated_at, created_by, level_id)
  on table public.environments to authenticated;
comment on column public.environments.resident_guidance is
  'RETIRED in Phase 06 (owner decision): kept for history only; not readable or writable by API roles; never shown.';

-- ---------------------------------------------------------------------------- indexes
create index if not exists occurrences_opened_idx on public.occurrences (opened_at desc);
create index if not exists occurrence_events_type_idx
  on public.occurrence_events (occurrence_id, event_type, created_at);

-- ------------------------------------------------------------------------------- access
create function public.dashboard_can_view()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(
    private.current_app_role() = 'admin'
    or (private.current_app_role() = 'coordinator' and private.has_all_condominiums()),
    false);
$$;

create function private.dashboard_require()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not public.dashboard_can_view() then
    raise exception 'dashboard not available for this user' using errcode = '42501';
  end if;
end;
$$;

-- ------------------------------------------------------------------------ filter options
-- Condominiums and environments the caller can read, and the staff who acted on occurrences
-- (names as recorded on history events, BR-81 — no profile data).
create function public.dashboard_filter_options()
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
                                          'condominium_id', e.condominium_id, 'active', e.is_active)
                       order by e.name)
      from public.environments e), '[]'::jsonb),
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
create function public.dashboard_summary(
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
        group by s.environment_id, e.name, c.name, s.condominium_id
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

revoke all on function public.dashboard_can_view() from public, anon;
revoke all on function private.dashboard_require() from public, anon;
revoke all on function public.dashboard_filter_options() from public, anon;
revoke all on function public.dashboard_summary(timestamptz, timestamptz, uuid, uuid,
  public.manifestation_category, uuid, uuid, text, text) from public, anon;
grant execute on function public.dashboard_can_view() to authenticated;
grant execute on function private.dashboard_require() to authenticated;
grant execute on function public.dashboard_filter_options() to authenticated;
grant execute on function public.dashboard_summary(timestamptz, timestamptz, uuid, uuid,
  public.manifestation_category, uuid, uuid, text, text) to authenticated;

-- ------------------------------------------------- reliability: push retries (audit fix)
-- Phase 05 woke dispatch-push only when new deliveries were inserted, so a delivery waiting
-- for its backoff retry was sent only if some later event happened. A pg_cron job now wakes
-- the dispatcher once a minute when (and only when) deliveries are due.
create extension if not exists pg_cron with schema pg_catalog;

create function private.push_retry_wake()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  st private.push_settings;
begin
  select * into st from private.push_settings;
  if st.dispatch_url is null then
    return;
  end if;
  if exists (select 1 from private.push_deliveries d
             where d.status in ('queued', 'sending') and d.next_attempt_at <= now()) then
    perform net.http_post(
      url := st.dispatch_url,
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-dispatch-secret', st.dispatch_secret),
      timeout_milliseconds := 5000
    );
  end if;
end;
$$;
revoke all on function private.push_retry_wake() from public, anon, authenticated;
select cron.schedule('zap-push-retry', '* * * * *', 'select private.push_retry_wake()');

-- ------------------------------------- reliability: abandoned staff uploads (audit fix)
-- Phase 05 removed resident uploads abandoned for more than the slot lifetime, but not staff
-- evidence slots. occurrence-media now removes a few per request (files first, then rows).
create function public.occurrence_expired_uploads(p_limit integer)
returns table (id uuid, storage_path text)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.storage_path from private.occurrence_upload_slots u
  where u.used_at is null
    and u.created_at < now() - make_interval(hours => (select upload_slot_hours from private.occurrence_media_settings))
  order by u.created_at
  limit least(greatest(p_limit, 1), 100);
$$;

create function public.occurrence_forget_uploads(p_ids uuid[])
returns void
language sql
security definer
set search_path = ''
as $$
  delete from private.occurrence_upload_slots
  where id = any (p_ids) and used_at is null
    and created_at < now() - make_interval(hours => (select upload_slot_hours from private.occurrence_media_settings));
$$;
revoke all on function public.occurrence_expired_uploads(integer), public.occurrence_forget_uploads(uuid[])
  from public, anon, authenticated;
grant execute on function public.occurrence_expired_uploads(integer), public.occurrence_forget_uploads(uuid[])
  to service_role;
