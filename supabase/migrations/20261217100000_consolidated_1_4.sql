-- =============================================================================
-- ZAP PRO | CONNECT 1.4.0 — floor numbering, Elogios e Sugestões, feedback notifications,
-- ADM-only system logs
--
--  1. Numbering (BR-108). TÉRREO is 0. Floors and garages are numbered separately, each by its
--     actual position: floors above TÉRREO 1, 2, … (garages never shift them), floors below
--     -1, -2, … (shown as 1º SUBSOLO, 2º SUBSOLO, …); garages keep GARAGEM 1, 2, … above and
--     GARAGEM -1, -2, … below. Auto-named default environments follow (custom names are kept).
--  2. Elogios e Sugestões (BR-109). Resident suggestions (improvement_suggestion) join the
--     compliments: the manifestation itself is the record, with no occurrence, status,
--     assignment, acknowledgment or transition. Any legacy suggestion workflow wrapper is
--     archived exactly like the 1.3.0 compliment wrappers. public.feedback: read-only view.
--  3. Feedback notifications (BR-110). Every compliment or suggestion notifies the active
--     ADM, Coordenador and Encarregado with access to its condominium (notification centre,
--     push, per-user read state). Occurrence unread counters count occurrences only.
--  4. Dashboard: suggestions are counted like compliments (received, by category, by
--     environment, volume) and never as open or closed.
--  5. System logs (BR-111). public.system_logs: append-only, written only by the database,
--     readable only by administrators (public.admin_system_logs). Entries keep the names
--     they had, so deleting an account or condominium never erases them.
--
-- Additive: no manifestation, attachment, regular occurrence, QR Code, account or audit row
-- is changed or deleted. Only default environment names (auto_name) are renamed.
-- =============================================================================

-- ------------------------------------------------------------------ 1. numbering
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
      row_number() over (partition by l.condominium_id, l.kind, sign(l.position) order by l.position)
    when l.kind in ('floor', 'garage') and l.position < 0 then
      -row_number() over (partition by l.condominium_id, l.kind, sign(l.position) order by l.position desc)
  end::integer as number,
  l.sort_order
from public.condominium_levels l
where l.is_active;

comment on view public.condominium_level_labels is
  'Active levels. TÉRREO is 0. Floors and garages are numbered separately by actual position: 1..n upward above TÉRREO, -1..-n downward below it (BR-108). Leisure areas are unnumbered.';

create or replace function private.default_environment_name(p_level_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when l.kind = 'ground' then 'Hall'
           when l.kind = 'floor' and l.number < 0 then 'Subsolo ' || abs(l.number)::text
           when l.kind = 'floor' then 'Andar ' || coalesce(l.number::text, '')
           when l.kind = 'garage' then 'Estacionamento G' || coalesce(abs(l.number)::text, '')
           else 'Área comum'
         end
    from public.condominium_level_labels l
   where l.id = p_level_id;
$$;

revoke all on function private.default_environment_name(uuid) from public, anon, authenticated;

-- Default environments of every condominium follow the corrected numbers (custom names kept).
select private.sync_default_environment_names(c.id) from public.condominiums c;

-- ------------------------------------------------------------------ 2. feedback
-- Legacy suggestion wrappers (occurrence + events + notifications) are archived, then removed;
-- the suggestion itself (manifestation, attachments, date, condominium, location) stays.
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
where o.category = 'improvement_suggestion'
on conflict (occurrence_id) do nothing;

comment on table private.compliment_workflow_archive is
  'Workflow wrappers (occurrence, events, notifications, deliveries, attachments, slots) of compliments (1.3.0) and suggestions (1.4.0), archived as JSON before removal.';

select private.purge_triggers(false);
delete from private.push_deliveries d using public.notifications n, private.compliment_workflow_archive a
 where n.id = d.notification_id and n.occurrence_id = a.occurrence_id;
delete from public.notifications n using private.compliment_workflow_archive a where n.occurrence_id = a.occurrence_id;
delete from public.occurrence_attachments x using private.compliment_workflow_archive a where x.occurrence_id = a.occurrence_id;
delete from private.occurrence_upload_slots x using private.compliment_workflow_archive a where x.occurrence_id = a.occurrence_id;
delete from public.occurrence_events x using private.compliment_workflow_archive a where x.occurrence_id = a.occurrence_id;
delete from public.occurrences x using private.compliment_workflow_archive a where x.id = a.occurrence_id;
select private.purge_triggers(true);

-- No suggestion or compliment can ever become an occurrence again.
alter table public.occurrences add constraint occurrences_not_feedback
  check (category not in ('compliment', 'improvement_suggestion'));

-- Notifications: an occurrence event, or a feedback manifestation.
alter table public.notifications alter column occurrence_id drop not null;
alter table public.notifications alter column event_id drop not null;
alter table public.notifications
  add column manifestation_id uuid references public.manifestations (id) on delete restrict;
alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in ('created', 'assumed', 'in_execution', 'completed', 'acknowledged', 'closed',
                  'reopened', 'feedback'));
alter table public.notifications add constraint notifications_target
  check ((type = 'feedback' and manifestation_id is not null and occurrence_id is null and event_id is null)
      or (type <> 'feedback' and manifestation_id is null and occurrence_id is not null and event_id is not null));
create unique index notifications_manifestation_recipient_key
  on public.notifications (manifestation_id, recipient_id) where manifestation_id is not null;
create index notifications_recipient_unread_idx
  on public.notifications (recipient_id, condominium_id) where read_at is null;

-- Notifies every active ADM, Coordenador and Encarregado with access to the condominium.
create function private.feedback_notify(p_manifestation public.manifestations)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notifications (recipient_id, condominium_id, manifestation_id, type, created_at)
  select distinct r, p_manifestation.condominium_id, p_manifestation.id, 'feedback', p_manifestation.submitted_at
  from private.occurrence_staff(p_manifestation.condominium_id,
                                array['admin', 'coordinator', 'supervisor']::public.app_role[]) r
  on conflict (manifestation_id, recipient_id) where manifestation_id is not null do nothing;

  insert into private.push_deliveries (notification_id, subscription_id)
  select n.id, s.id
  from public.notifications n
  join public.push_subscriptions s on s.user_id = n.recipient_id and s.revoked_at is null
  where n.manifestation_id = p_manifestation.id
  on conflict (notification_id, subscription_id) do nothing;
end;
$$;

revoke all on function private.feedback_notify(public.manifestations) from public, anon, authenticated;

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
  if new.category in ('compliment', 'improvement_suggestion') then
    -- Elogios e Sugestões: no workflow (BR-107, BR-109); staff are notified (BR-110).
    perform private.feedback_notify(new);
    return null;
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

-- Read state per user: by ids, by occurrence or by manifestation (feedback).
drop function public.notifications_mark_read(uuid[], uuid);
create function public.notifications_mark_read(
  p_ids uuid[] default null, p_occurrence_id uuid default null, p_manifestation_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.effective_user_id();
  v_count integer;
begin
  if v_user is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.notifications n
     set read_at = now()
   where n.recipient_id = v_user and n.read_at is null
     and private.can_access_condominium(n.condominium_id)
     and (p_ids is null or n.id = any (p_ids))
     and (p_occurrence_id is null or n.occurrence_id = p_occurrence_id)
     and (p_manifestation_id is null or n.manifestation_id = p_manifestation_id);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.notifications_mark_read(uuid[], uuid, uuid) from public, anon;
grant execute on function public.notifications_mark_read(uuid[], uuid, uuid) to authenticated, service_role;

-- Occurrence condominium cards count occurrence notifications only.
create or replace function public.occurrence_condominium_summary()
returns table (condominium_id uuid, name text, unread integer, open_occurrences integer)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.name,
    (select count(*)::integer from public.notifications n
      where n.condominium_id = c.id and n.recipient_id = private.effective_user_id()
        and n.read_at is null and n.occurrence_id is not null),
    (select count(*)::integer from public.occurrences o where o.condominium_id = c.id and o.closed_at is null)
  from public.condominiums c
  where c.is_active and c.id in (select private.accessible_condominium_ids())
  order by c.name;
$$;

-- Elogios e Sugestões condominium cards: unread feedback of the current user and totals.
create function public.feedback_condominium_summary()
returns table (condominium_id uuid, name text, unread integer, compliments integer, suggestions integer)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.name,
    (select count(*)::integer from public.notifications n
      where n.condominium_id = c.id and n.recipient_id = private.effective_user_id()
        and n.read_at is null and n.manifestation_id is not null),
    (select count(*)::integer from public.manifestations m
      where m.condominium_id = c.id and m.category = 'compliment'),
    (select count(*)::integer from public.manifestations m
      where m.condominium_id = c.id and m.category = 'improvement_suggestion')
  from public.condominiums c
  where private.effective_user_id() is not null
    and c.is_active and c.id in (select private.accessible_condominium_ids())
  order by c.name;
$$;

revoke all on function public.feedback_condominium_summary() from public, anon;
grant execute on function public.feedback_condominium_summary() to authenticated, service_role;

-- Push: feedback deliveries carry the manifestation id and protocol.
create or replace function public.push_claim_deliveries(p_limit integer default 50)
returns table (delivery_id bigint, endpoint text, p256dh text, auth_secret text, notification_id uuid,
               occurrence_id uuid, type text, protocol text, locale text, ttl_seconds integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  st private.push_settings;
begin
  select * into st from private.push_settings;
  -- Deliveries to users who can no longer receive push are skipped, never sent.
  update private.push_deliveries d set status = 'skipped', last_error = 'recipient inactive or subscription revoked'
   from public.push_subscriptions s, public.notifications n, public.profiles p
   where d.subscription_id = s.id and d.notification_id = n.id and p.id = n.recipient_id
     and d.status in ('queued', 'sending') and d.next_attempt_at <= now()
     and (s.revoked_at is not null or s.user_id <> n.recipient_id or not p.is_active or p.suspended_at is not null);

  return query
  with due as (
    select d.id from private.push_deliveries d
    where d.status in ('queued', 'sending') and d.next_attempt_at <= now()
    order by d.next_attempt_at
    limit least(greatest(p_limit, 1), 200)
    for update skip locked
  ), claimed as (
    update private.push_deliveries d
       set status = 'sending', attempts = d.attempts + 1, next_attempt_at = now() + interval '2 minutes'
      from due where d.id = due.id
    returning d.id, d.notification_id, d.subscription_id
  )
  -- occurrence_id: the occurrence, or for feedback the manifestation (the push target).
  select c.id, s.endpoint, s.p256dh, s.auth_secret, n.id, coalesce(n.occurrence_id, n.manifestation_id),
         n.type, coalesce(o.protocol, m.protocol),
         coalesce(p.preferred_locale::text, 'pt-BR'), st.ttl_seconds
  from claimed c
  join public.push_subscriptions s on s.id = c.subscription_id
  join public.notifications n on n.id = c.notification_id
  left join public.occurrences o on o.id = n.occurrence_id
  left join public.manifestations m on m.id = n.manifestation_id
  join public.profiles p on p.id = n.recipient_id
  where o.id is not null or m.id is not null;
end;
$$;

-- Read-only feedback view (security invoker: RLS of manifestations, condominiums,
-- environments, levels and notifications applies). unread: for the current user only.
create view public.feedback with (security_invoker = true) as
select m.id,
       m.protocol,
       m.category,
       case m.category when 'compliment' then 'compliment' else 'suggestion' end as kind,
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
       (select count(*) from public.manifestation_attachments a where a.manifestation_id = m.id)::integer as attachment_count,
       exists (select 1 from public.notifications n
                where n.manifestation_id = m.id and n.read_at is null
                  and n.recipient_id = (select private.effective_user_id())) as unread
  from public.manifestations m
  join public.condominiums c on c.id = m.condominium_id
  join public.environments e on e.id = m.environment_id
  left join public.condominium_level_labels l on l.id = e.level_id
 where m.category in ('compliment', 'improvement_suggestion');
revoke all on public.feedback from public, anon, authenticated;
grant select on public.feedback to authenticated;

comment on view public.feedback is
  'Elogios e Sugestões (BR-109): read-only, no workflow. kind = compliment | suggestion.';

-- ------------------------------------------------------------------ 4. dashboard
-- Same function as 1.3.0; suggestions are counted like compliments (from the manifestations,
-- in received / by category / by environment / volume), never as open or closed.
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

-- ------------------------------------------------------------------ 5. system logs
-- Append-only. No foreign keys: entries outlive the accounts, condominiums, occurrences and
-- QR Codes they mention and keep the names they had. Written only by the functions below.
create table public.system_logs (
  id               bigint generated always as identity primary key,
  occurred_at      timestamptz not null default clock_timestamp(),
  category         text not null check (category in
                     ('manifestation', 'occurrence', 'account', 'condominium', 'structure', 'qr_code')),
  event            text not null check (event ~ '^[a-z_]{3,60}$'),
  actor_id         uuid,
  actor_name       text,
  actor_role       text,
  condominium_id   uuid,
  condominium_name text,
  occurrence_id    uuid,
  protocol         text,
  environment_name text,
  level_kind       text,
  level_number     integer,
  level_name       text,
  subject_id       uuid,
  subject_name     text,
  details          jsonb not null default '{}'::jsonb
);

comment on table public.system_logs is
  'ADM-only, append-only log of important events (BR-111). Not editable or deletable by anyone through the API; entries survive the deletion of what they mention.';

create index system_logs_occurred_idx on public.system_logs (occurred_at desc, id desc);
create index system_logs_category_idx on public.system_logs (category, occurred_at desc);
create index system_logs_condominium_idx on public.system_logs (condominium_id, occurred_at desc);
create index system_logs_subject_idx on public.system_logs (subject_id) where subject_id is not null;

alter table public.system_logs enable row level security;
revoke all on public.system_logs from public, anon, authenticated;
-- Administrators may read (also via the RPC below); nobody may write through the API.
create policy system_logs_select_admin on public.system_logs
  for select to authenticated using (private.is_admin());
grant select on public.system_logs to authenticated;

create function private.system_logs_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'system logs are append-only' using errcode = '42501';
end;
$$;

create trigger system_logs_no_update before update or delete on public.system_logs
  for each row execute function private.system_logs_immutable();
create trigger system_logs_no_truncate before truncate on public.system_logs
  for each statement execute function private.system_logs_immutable();

-- Writer: fills names and location from the current rows (kept as text from then on).
create function private.log_event(
  p_category text, p_event text,
  p_condominium_id uuid default null, p_occurrence_id uuid default null, p_protocol text default null,
  p_environment_id uuid default null, p_subject_id uuid default null, p_subject_name text default null,
  p_details jsonb default '{}'::jsonb, p_actor uuid default null, p_at timestamptz default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := coalesce(p_actor, auth.uid());
  v_actor_name text;
  v_actor_role text;
  v_condo uuid := p_condominium_id;
  v_condo_name text;
  v_env text;
  v_kind text;
  v_number integer;
  v_level text;
begin
  if v_actor is not null then
    select p.full_name, p.role::text into v_actor_name, v_actor_role from public.profiles p where p.id = v_actor;
    if v_actor_name is null then
      -- Deleted account: the name it had in earlier entries.
      select s.subject_name, s.details ->> 'role' into v_actor_name, v_actor_role
        from public.system_logs s where s.subject_id = v_actor and s.category = 'account'
       order by s.id desc limit 1;
    end if;
  end if;
  if p_environment_id is not null then
    select e.name, l.kind::text, l.number, l.name, e.condominium_id
      into v_env, v_kind, v_number, v_level, v_condo
      from public.environments e left join public.condominium_level_labels l on l.id = e.level_id
     where e.id = p_environment_id;
    v_condo := coalesce(p_condominium_id, v_condo);
  end if;
  if v_condo is not null then
    select c.name into v_condo_name from public.condominiums c where c.id = v_condo;
    if v_condo_name is null then
      select s.condominium_name into v_condo_name from public.system_logs s
       where s.condominium_id = v_condo and s.condominium_name is not null order by s.id desc limit 1;
    end if;
  end if;
  insert into public.system_logs (occurred_at, category, event, actor_id, actor_name, actor_role,
    condominium_id, condominium_name, occurrence_id, protocol, environment_name, level_kind,
    level_number, level_name, subject_id, subject_name, details)
  values (coalesce(p_at, clock_timestamp()), p_category, p_event, v_actor, v_actor_name, v_actor_role,
    v_condo, v_condo_name, p_occurrence_id, p_protocol, v_env, v_kind, v_number, v_level,
    p_subject_id, p_subject_name, coalesce(p_details, '{}'::jsonb));
end;
$$;

revoke all on function private.log_event(text, text, uuid, uuid, text, uuid, uuid, text, jsonb, uuid, timestamptz)
  from public, anon, authenticated;

-- Received manifestations (residents: no actor).
create function private.system_log_manifestation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.log_event('manifestation',
    case new.category when 'compliment' then 'compliment_received'
                      when 'improvement_suggestion' then 'suggestion_received'
                      else 'occurrence_received' end,
    new.condominium_id,
    (select o.id from public.occurrences o where o.manifestation_id = new.id),
    new.protocol, new.environment_id, new.id, null,
    jsonb_build_object('category', new.category), null, new.submitted_at);
  return null;
end;
$$;

-- Runs after manifestations_create_occurrence (trigger names are fired in alphabetical order).
create trigger manifestations_system_log after insert on public.manifestations
  for each row execute function private.system_log_manifestation();

-- Occurrence workflow: assignment, status changes, conclusion, forced conclusion, reopening.
create function private.system_log_occurrence_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.occurrences;
  v_event text;
begin
  if new.event_type in ('created', 'observation') then
    return null;
  end if;
  if new.event_type = 'closed' and exists (
       select 1 from public.occurrence_events f
        where f.occurrence_id = new.occurrence_id and f.cycle = new.cycle
          and f.event_type = 'force_completed' and f.created_at = new.created_at) then
    return null;  -- the forced conclusion is the entry
  end if;
  v_event := case
    when new.event_type = 'supervisor_status' and new.to_status = 'assumed' then 'occurrence_assigned'
    when new.event_type in ('supervisor_status', 'coordinator_status') then 'occurrence_status_changed'
    when new.event_type = 'closed' then 'occurrence_concluded'
    when new.event_type = 'force_completed' then 'occurrence_force_concluded'
    when new.event_type = 'reopened' then 'occurrence_reopened'
  end;
  if v_event is null then
    return null;
  end if;
  select * into o from public.occurrences where id = new.occurrence_id;
  perform private.log_event('occurrence', v_event, new.condominium_id, new.occurrence_id, o.protocol,
    o.environment_id,
    case when v_event = 'occurrence_assigned' then new.actor_id end,
    case when v_event = 'occurrence_assigned' then new.actor_name end,
    jsonb_strip_nulls(jsonb_build_object('flow', new.flow, 'from', new.from_status, 'to', new.to_status,
      'cycle', new.cycle, 'note', case when new.event_type = 'force_completed' then new.note end)),
    new.actor_id, new.created_at);
  return null;
end;
$$;

create trigger occurrence_events_system_log after insert on public.occurrence_events
  for each row execute function private.system_log_occurrence_event();

-- Reassignment (a responsible replaced by another).
create function private.system_log_occurrence_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.assigned_to is not null and new.assigned_to is not null
     and old.assigned_to is distinct from new.assigned_to then
    perform private.log_event('occurrence', 'occurrence_reassigned', new.condominium_id, new.id,
      new.protocol, new.environment_id, new.assigned_to,
      (select p.full_name from public.profiles p where p.id = new.assigned_to),
      jsonb_build_object('previous_id', old.assigned_to,
        'previous_name', (select p.full_name from public.profiles p where p.id = old.assigned_to)));
  end if;
  return null;
end;
$$;

create trigger occurrences_system_log after update of assigned_to on public.occurrences
  for each row execute function private.system_log_occurrence_assignment();

-- Accounts.
create function private.system_log_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  d jsonb := jsonb_build_object('role', new.role, 'username', new.username);
begin
  if tg_op = 'INSERT' then
    perform private.log_event('account', 'account_created', null, null, null, null, new.id, new.full_name,
      d || jsonb_build_object('scope', new.condominium_scope), coalesce(auth.uid(), new.created_by));
    return null;
  end if;
  if new.is_active is distinct from old.is_active then
    perform private.log_event('account', case when new.is_active then 'account_activated' else 'account_deactivated' end,
      null, null, null, null, new.id, new.full_name, d);
  end if;
  if new.suspended_at is distinct from old.suspended_at and (new.suspended_at is null) <> (old.suspended_at is null) then
    perform private.log_event('account', case when new.suspended_at is null then 'account_unsuspended' else 'account_suspended' end,
      null, null, null, null, new.id, new.full_name, d || jsonb_strip_nulls(jsonb_build_object('reason', new.suspension_reason)));
  end if;
  if new.role is distinct from old.role then
    perform private.log_event('account', 'account_role_changed', null, null, null, null, new.id, new.full_name,
      d || jsonb_build_object('previous_role', old.role));
  end if;
  if new.condominium_scope is distinct from old.condominium_scope then
    perform private.log_event('account', 'account_access_changed', null, null, null, null, new.id, new.full_name,
      d || jsonb_build_object('scope', new.condominium_scope, 'previous_scope', old.condominium_scope));
  end if;
  if new.full_name is distinct from old.full_name or new.username is distinct from old.username then
    perform private.log_event('account', 'account_renamed', null, null, null, null, new.id, new.full_name,
      d || jsonb_build_object('previous_name', old.full_name, 'previous_username', old.username));
  end if;
  return null;
end;
$$;

create trigger profiles_system_log after insert or update on public.profiles
  for each row execute function private.system_log_profile();

-- Condominiums and their structure.
create function private.system_log_condominium()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.log_event('condominium', 'condominium_created', new.id, null, null, null, new.id, new.name,
      '{}'::jsonb, coalesce(auth.uid(), new.created_by));
    return null;
  end if;
  if new.name is distinct from old.name then
    perform private.log_event('condominium', 'condominium_renamed', new.id, null, null, null, new.id, new.name,
      jsonb_build_object('previous_name', old.name));
  end if;
  if new.is_active is distinct from old.is_active then
    perform private.log_event('condominium', case when new.is_active then 'condominium_activated' else 'condominium_deactivated' end,
      new.id, null, null, null, new.id, new.name);
  end if;
  if new.structure_version is distinct from old.structure_version then
    perform private.log_event('structure', 'structure_changed', new.id, null, null, null, new.id, new.name,
      jsonb_build_object('version', new.structure_version,
        'levels', (select count(*) from public.condominium_levels l where l.condominium_id = new.id and l.is_active)));
  end if;
  return null;
end;
$$;

create trigger condominiums_system_log after insert or update on public.condominiums
  for each row execute function private.system_log_condominium();

-- Environments created, renamed or archived by an administrator (default environments are
-- part of a structure change and are not logged one by one).
create function private.system_log_environment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('zpc.env_system', true), '') = 'on' then
    return null;
  end if;
  if tg_op = 'INSERT' then
    perform private.log_event('structure', 'environment_created', new.condominium_id, null, null, new.id,
      new.id, new.name, '{}'::jsonb, coalesce(auth.uid(), new.created_by));
    return null;
  end if;
  if new.is_active is distinct from old.is_active then
    perform private.log_event('structure', case when new.is_active then 'environment_reactivated' else 'environment_archived' end,
      new.condominium_id, null, null, new.id, new.id, new.name);
  end if;
  if new.name is distinct from old.name then
    perform private.log_event('structure', 'environment_renamed', new.condominium_id, null, null, new.id,
      new.id, new.name, jsonb_build_object('previous_name', old.name));
  end if;
  return null;
end;
$$;

create trigger environments_system_log after insert or update on public.environments
  for each row execute function private.system_log_environment();

-- QR Codes.
create function private.system_log_qr_code()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.log_event('qr_code', 'qr_created', null, null, null, new.environment_id, new.id, new.label,
      '{}'::jsonb, coalesce(auth.uid(), new.created_by), new.created_at);
    return null;
  end if;
  if new.is_active is distinct from old.is_active then
    perform private.log_event('qr_code', case when new.is_active then 'qr_reactivated' else 'qr_deactivated' end,
      null, null, null, new.environment_id, new.id, new.label,
      jsonb_strip_nulls(jsonb_build_object('reason', new.deactivation_reason)));
  end if;
  if new.environment_id is distinct from old.environment_id or new.label is distinct from old.label
     or new.template_id is distinct from old.template_id then
    perform private.log_event('qr_code', 'qr_changed', null, null, null, new.environment_id, new.id, new.label,
      jsonb_strip_nulls(jsonb_build_object(
        'environment_changed', nullif(new.environment_id is distinct from old.environment_id, false),
        'label_changed', nullif(new.label is distinct from old.label, false),
        'template_changed', nullif(new.template_id is distinct from old.template_id, false))));
  end if;
  return null;
end;
$$;

create trigger qr_codes_system_log after insert or update on public.qr_codes
  for each row execute function private.system_log_qr_code();

-- Permanent deletions (admin_delete_staff / admin_delete_condominium): the audit row as before,
-- plus the log entry with the last known name.
create or replace function private.audit_deletion(p_actor uuid, p_table text, p_record uuid, p_condominium uuid, p_data jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  insert into public.audit_log (actor_id, actor_app_role, request_role, action, table_name, record_id, condominium_id, old_data, new_data)
  values (p_actor, 'admin', 'authenticated', 'delete', p_table, p_record::text, p_condominium,
          jsonb_build_object('permanently_deleted', true) || p_data, null);
  select s.subject_name into v_name from public.system_logs s
   where s.subject_id = p_record and s.subject_name is not null
     and s.category = case p_table when 'profiles' then 'account' else 'condominium' end
   order by s.id desc limit 1;
  if p_table = 'profiles' then
    perform private.log_event('account', 'account_deleted', null, null, null, null, p_record, v_name, p_data, p_actor);
  elsif p_table = 'condominiums' then
    perform private.log_event('condominium', 'condominium_deleted', p_record, null, null, null, p_record, v_name, p_data, p_actor);
  end if;
end;
$$;

revoke all on function private.audit_deletion(uuid, text, uuid, uuid, jsonb) from public, anon, authenticated;

-- ADM-only reader: refuses every other role with 42501 (not just an empty list).
create function public.admin_system_logs(
  p_before_id bigint default null, p_limit integer default 100, p_category text default null)
returns setof public.system_logs
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
  select * from public.system_logs s
   where (p_before_id is null or s.id < p_before_id)
     and (p_category is null or s.category = p_category)
   order by s.occurred_at desc, s.id desc
   limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$$;

revoke all on function public.admin_system_logs(bigint, integer, text) from public, anon;
grant execute on function public.admin_system_logs(bigint, integer, text) to authenticated, service_role;

-- Backfill from what the database already holds (details.backfilled = true).
insert into public.system_logs (occurred_at, category, event, actor_id, actor_name, actor_role,
  subject_id, subject_name, details)
select p.created_at, 'account', 'account_created', p.created_by, c.full_name, c.role::text,
       p.id, p.full_name, jsonb_build_object('role', p.role, 'username', p.username, 'backfilled', true)
  from public.profiles p left join public.profiles c on c.id = p.created_by;

insert into public.system_logs (occurred_at, category, event, actor_id, actor_name, actor_role,
  condominium_id, condominium_name, subject_id, subject_name, details)
select x.created_at, 'condominium', 'condominium_created', x.created_by, c.full_name, c.role::text,
       x.id, x.name, x.id, x.name, jsonb_build_object('backfilled', true)
  from public.condominiums x left join public.profiles c on c.id = x.created_by;

insert into public.system_logs (occurred_at, category, event, actor_id, actor_name, actor_role,
  condominium_id, condominium_name, environment_name, level_kind, level_number, level_name,
  subject_id, subject_name, details)
select q.created_at, 'qr_code', 'qr_created', q.created_by, c.full_name, c.role::text,
       e.condominium_id, k.name, e.name, l.kind::text, l.number, l.name,
       q.id, q.label, jsonb_build_object('backfilled', true)
  from public.qr_codes q
  join public.environments e on e.id = q.environment_id
  join public.condominiums k on k.id = e.condominium_id
  left join public.condominium_level_labels l on l.id = e.level_id
  left join public.profiles c on c.id = q.created_by;

insert into public.system_logs (occurred_at, category, event, condominium_id, condominium_name,
  occurrence_id, protocol, environment_name, level_kind, level_number, level_name, subject_id, details)
select m.submitted_at, 'manifestation',
       case m.category when 'compliment' then 'compliment_received'
                       when 'improvement_suggestion' then 'suggestion_received'
                       else 'occurrence_received' end,
       m.condominium_id, k.name, o.id, m.protocol, m.environment_name, m.level_kind::text, m.level_number,
       m.level_name, m.id, jsonb_build_object('category', m.category, 'backfilled', true)
  from public.manifestations m
  join public.condominiums k on k.id = m.condominium_id
  left join public.occurrences o on o.manifestation_id = m.id;

insert into public.system_logs (occurred_at, category, event, actor_id, actor_name, actor_role,
  condominium_id, condominium_name, occurrence_id, protocol, environment_name, level_kind, level_number,
  level_name, subject_id, subject_name, details)
select ev.created_at, 'occurrence',
       case when ev.event_type = 'supervisor_status' and ev.to_status = 'assumed' then 'occurrence_assigned'
            when ev.event_type in ('supervisor_status', 'coordinator_status') then 'occurrence_status_changed'
            when ev.event_type = 'closed' then 'occurrence_concluded'
            when ev.event_type = 'force_completed' then 'occurrence_force_concluded'
            else 'occurrence_reopened' end,
       ev.actor_id, ev.actor_name, ev.actor_role::text, ev.condominium_id, k.name, ev.occurrence_id,
       o.protocol, m.environment_name, m.level_kind::text, m.level_number, m.level_name,
       case when ev.event_type = 'supervisor_status' and ev.to_status = 'assumed' then ev.actor_id end,
       case when ev.event_type = 'supervisor_status' and ev.to_status = 'assumed' then ev.actor_name end,
       jsonb_strip_nulls(jsonb_build_object('flow', ev.flow, 'from', ev.from_status, 'to', ev.to_status,
         'cycle', ev.cycle, 'note', case when ev.event_type = 'force_completed' then ev.note end,
         'backfilled', true))
  from public.occurrence_events ev
  join public.occurrences o on o.id = ev.occurrence_id
  join public.manifestations m on m.id = o.manifestation_id
  join public.condominiums k on k.id = ev.condominium_id
 where ev.event_type in ('supervisor_status', 'coordinator_status', 'closed', 'force_completed', 'reopened')
   and not (ev.event_type = 'closed' and exists (
         select 1 from public.occurrence_events f
          where f.occurrence_id = ev.occurrence_id and f.cycle = ev.cycle
            and f.event_type = 'force_completed' and f.created_at = ev.created_at));

insert into public.system_logs (occurred_at, category, event, actor_id, actor_name, actor_role,
  condominium_id, subject_id, details)
select a.occurred_at, case a.table_name when 'profiles' then 'account' else 'condominium' end,
       case a.table_name when 'profiles' then 'account_deleted' else 'condominium_deleted' end,
       a.actor_id, c.full_name, a.actor_app_role::text,
       case when a.table_name = 'condominiums' then a.record_id::uuid end,
       a.record_id::uuid, (a.old_data - 'permanently_deleted') || jsonb_build_object('backfilled', true)
  from public.audit_log a left join public.profiles c on c.id = a.actor_id
 where a.action = 'delete' and a.table_name in ('profiles', 'condominiums')
   and coalesce((a.old_data ->> 'permanently_deleted')::boolean, false);
