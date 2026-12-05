-- =============================================================================
-- Phase 05 — Occurrences: two independent status flows, append-only history,
-- staff evidence, internal notifications and the Web Push outbox.
--
-- Owner decisions (Phase 05):
--   * every manifestation, in any of the 4 categories, becomes ONE occurrence,
--     created in the same transaction as the manifestation (trigger);
--   * strict order: ASSUMIDO → EXECUÇÃO → CONCLUÍDO and
--     CIENTE → MONITORAMENTO → CONCLUSÃO VALIDADA; EXECUÇÃO needs CIENTE (BR-12);
--     validation only after CONCLUÍDO;
--   * after ASSUMIDO only the encarregado who assumed continues (no transfer);
--   * ADM is read-only on both flows but may add observations; coordinators
--     never change the encarregado flow;
--   * reopen (coordinator, mandatory reason) once the encarregado flow is
--     CONCLUÍDO: encarregado → EXECUÇÃO, coordinator → MONITORAMENTO, cycle + 1;
--   * staff media per action: same limits as residents (own settings row);
--     files kept indefinitely; video duration is a browser-only check;
--   * notification matrix: see private.occurrence_notify().
--
-- Everything is additive. Clients get SELECT (RLS) only; every change goes
-- through SECURITY DEFINER functions that check role, condominium access,
-- ownership and the current state, and write occurrence_events in the same
-- transaction (BR-28, BR-42).
-- =============================================================================

create extension if not exists pg_net with schema extensions;

-- -----------------------------------------------------------------------------
-- Status types (labels are displayed exactly in pt-BR, BUSINESS_RULES § 4.2)
-- -----------------------------------------------------------------------------
create type public.supervisor_status as enum ('notified', 'assumed', 'in_execution', 'completed');
create type public.coordinator_status as enum ('notified', 'acknowledged', 'monitoring', 'completion_validated');

comment on type public.supervisor_status is
  'Encarregado flow: NOTIFICADO, ASSUMIDO, EXECUÇÃO, CONCLUÍDO (BR-11).';
comment on type public.coordinator_status is
  'Coordinator flow: NOTIFICADO, CIENTE, MONITORAMENTO, CONCLUSÃO VALIDADA (BR-11).';

-- -----------------------------------------------------------------------------
-- occurrences
-- -----------------------------------------------------------------------------
create table public.occurrences (
  id                 uuid primary key default gen_random_uuid(),
  manifestation_id   uuid not null,
  condominium_id     uuid not null,
  environment_id     uuid not null,
  -- Copied from the manifestation for lists and filters (the manifestation is immutable).
  protocol           text not null,
  category           public.manifestation_category not null,
  supervisor_status  public.supervisor_status not null default 'notified',
  coordinator_status public.coordinator_status not null default 'notified',
  -- The encarregado who registered ASSUMIDO; only this person continues the flow.
  assigned_to        uuid references public.profiles (id) on delete restrict,
  cycle              integer not null default 1 check (cycle >= 1),
  opened_at          timestamptz not null default now(),
  closed_at          timestamptz,
  last_event_at      timestamptz not null default now(),

  constraint occurrences_manifestation_key unique (manifestation_id),
  constraint occurrences_condominium_id_key unique (condominium_id, id),
  constraint occurrences_manifestation_fkey foreign key (condominium_id, manifestation_id)
    references public.manifestations (condominium_id, id) on delete restrict,
  constraint occurrences_environment_fkey foreign key (condominium_id, environment_id)
    references public.environments (condominium_id, id) on delete restrict,
  -- BR-27: EXECUÇÃO / CONCLUÍDO only after the coordinator's CIENTE (or later).
  constraint occurrences_execution_needs_ack check (
    supervisor_status not in ('in_execution', 'completed') or coordinator_status <> 'notified'
  ),
  -- Someone assumed ⇔ the encarregado flow left NOTIFICADO.
  constraint occurrences_assignee_consistent check (
    (supervisor_status = 'notified') = (assigned_to is null)
  ),
  -- Validation only after CONCLUÍDO.
  constraint occurrences_validation_after_completion check (
    coordinator_status <> 'completion_validated' or supervisor_status = 'completed'
  ),
  -- BR-13 / BR-29: closed ⇔ CONCLUÍDO and CONCLUSÃO VALIDADA.
  constraint occurrences_closed_consistent check (
    (closed_at is not null) = (supervisor_status = 'completed' and coordinator_status = 'completion_validated')
  )
);

comment on table public.occurrences is
  'One per manifestation (Phase 05). Status columns change only through the occurrence_* functions.';

create index occurrences_condominium_idx on public.occurrences (condominium_id, closed_at nulls first, opened_at desc);
create index occurrences_open_idx on public.occurrences (condominium_id) where closed_at is null;
create index occurrences_environment_idx on public.occurrences (environment_id);
create index occurrences_assigned_idx on public.occurrences (assigned_to) where assigned_to is not null;

-- The identity of an occurrence never changes; status columns change only inside the
-- workflow functions (clients have no UPDATE grant at all).
create function private.occurrences_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'occurrences are never deleted' using errcode = '42501';
  end if;
  if new.id <> old.id or new.manifestation_id <> old.manifestation_id
     or new.condominium_id <> old.condominium_id or new.environment_id <> old.environment_id
     or new.protocol <> old.protocol or new.category <> old.category or new.opened_at <> old.opened_at
     or new.cycle < old.cycle then
    raise exception 'occurrence identity is immutable' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.occurrences_guard() from public;

create trigger occurrences_guard
  before update or delete on public.occurrences
  for each row execute function private.occurrences_guard();
create trigger occurrences_audit
  after insert or update on public.occurrences
  for each row execute function private.audit_row_change('id', 'condominium_id');

-- -----------------------------------------------------------------------------
-- occurrence_events — append-only history (BR-14, BR-15, BR-33, BR-42)
-- -----------------------------------------------------------------------------
create table public.occurrence_events (
  id             bigint generated always as identity primary key,
  occurrence_id  uuid not null,
  condominium_id uuid not null,
  cycle          integer not null,
  event_type     text not null check (event_type in (
                   'created', 'supervisor_status', 'coordinator_status',
                   'observation', 'closed', 'reopened')),
  flow           text check (flow in ('supervisor', 'coordinator')),
  from_status    text,
  to_status      text,
  -- Null actor = the resident (anonymous) / the system.
  actor_id       uuid references public.profiles (id) on delete restrict,
  actor_role     public.app_role,
  actor_name     text,
  note           text check (note is null or char_length(note) between 1 and 2000),
  created_at     timestamptz not null default now(),

  constraint occurrence_events_occurrence_fkey foreign key (condominium_id, occurrence_id)
    references public.occurrences (condominium_id, id) on delete restrict,
  constraint occurrence_events_condominium_id_key unique (condominium_id, id),
  constraint occurrence_events_status_shape check (
    (event_type in ('supervisor_status', 'coordinator_status')) = (flow is not null and to_status is not null)
  )
);

comment on table public.occurrence_events is
  'Append-only occurrence history (Phase 05). Written only by the workflow functions; never updated or deleted.';

create index occurrence_events_occurrence_idx on public.occurrence_events (occurrence_id, id);
create index occurrence_events_condominium_idx on public.occurrence_events (condominium_id, created_at desc);

create trigger occurrence_events_immutable
  before update or delete on public.occurrence_events
  for each row execute function private.reject_mutation();
create trigger occurrence_events_no_truncate
  before truncate on public.occurrence_events
  for each statement execute function private.reject_mutation();

-- -----------------------------------------------------------------------------
-- Staff evidence (photos / videos) — private bucket 'occurrence-evidence'
-- -----------------------------------------------------------------------------
create table private.occurrence_media_settings (
  id              boolean primary key default true check (id),
  max_photos      integer not null default 5         check (max_photos between 0 and 10),
  max_photo_bytes bigint  not null default 10485760  check (max_photo_bytes between 1 and 104857600),
  max_videos      integer not null default 1         check (max_videos between 0 and 3),
  max_video_bytes bigint  not null default 104857600 check (max_video_bytes between 1 and 104857600),
  max_video_seconds integer not null default 120     check (max_video_seconds between 1 and 600),
  upload_slot_hours integer not null default 24      check (upload_slot_hours between 1 and 168),
  updated_at      timestamptz not null default now()
);
insert into private.occurrence_media_settings default values;
comment on table private.occurrence_media_settings is
  'Staff evidence limits per action (owner decision Phase 05: same as residents). Change with SQL.';

create table public.occurrence_attachments (
  id               uuid primary key default gen_random_uuid(),
  occurrence_id    uuid not null,
  condominium_id   uuid not null,
  event_id         bigint not null,
  stage            text not null check (stage in ('execution', 'completion')),
  kind             text not null check (kind in ('photo', 'video')),
  mime_type        text not null,
  size_bytes       bigint not null check (size_bytes > 0),
  storage_path     text not null,
  uploaded_by      uuid not null references public.profiles (id) on delete restrict,
  uploaded_by_name text not null,
  created_at       timestamptz not null default now(),

  constraint occurrence_attachments_path_key unique (storage_path),
  constraint occurrence_attachments_occurrence_fkey foreign key (condominium_id, occurrence_id)
    references public.occurrences (condominium_id, id) on delete restrict,
  constraint occurrence_attachments_event_fkey foreign key (condominium_id, event_id)
    references public.occurrence_events (condominium_id, id) on delete restrict
);
create index occurrence_attachments_occurrence_idx on public.occurrence_attachments (occurrence_id);

create trigger occurrence_attachments_immutable
  before update or delete on public.occurrence_attachments
  for each row execute function private.reject_mutation();
create trigger occurrence_attachments_audit
  after insert on public.occurrence_attachments
  for each row execute function private.audit_row_change('id', 'condominium_id');

-- One signed-upload slot per file. verified_at/verified_bytes are set by the
-- occurrence-media Edge Function (service role) after it checked the stored size and the
-- file signature; only verified slots can be attached.
create table private.occurrence_upload_slots (
  id             uuid primary key default gen_random_uuid(),
  occurrence_id  uuid not null references public.occurrences (id) on delete restrict,
  uploaded_by    uuid not null references public.profiles (id) on delete restrict,
  kind           text not null check (kind in ('photo', 'video')),
  mime_type      text not null,
  declared_bytes bigint not null check (declared_bytes > 0),
  storage_path   text not null unique,
  created_at     timestamptz not null default now(),
  verified_at    timestamptz,
  verified_bytes bigint,
  used_at        timestamptz
);
create index occurrence_upload_slots_unused_idx on private.occurrence_upload_slots (created_at) where used_at is null;

revoke all on table private.occurrence_media_settings, private.occurrence_upload_slots
  from public, anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('occurrence-evidence', 'occurrence-evidence', false, 104857600,
        array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif',
              'video/mp4', 'video/quicktime', 'video/webm'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- -----------------------------------------------------------------------------
-- Notifications, push subscriptions, push outbox
-- -----------------------------------------------------------------------------
create table public.notifications (
  id             uuid primary key default gen_random_uuid(),
  recipient_id   uuid not null references public.profiles (id) on delete restrict,
  condominium_id uuid not null references public.condominiums (id) on delete restrict,
  occurrence_id  uuid not null references public.occurrences (id) on delete restrict,
  event_id       bigint not null references public.occurrence_events (id) on delete restrict,
  -- created | assumed | in_execution | completed | acknowledged | closed | reopened
  type           text not null check (type in (
                   'created', 'assumed', 'in_execution', 'completed', 'acknowledged', 'closed', 'reopened')),
  created_at     timestamptz not null default now(),
  read_at        timestamptz,
  -- Deduplication: one notification per event and recipient.
  constraint notifications_event_recipient_key unique (event_id, recipient_id)
);
create index notifications_recipient_idx on public.notifications (recipient_id, created_at desc);
create index notifications_unread_idx on public.notifications (recipient_id, condominium_id) where read_at is null;
create index notifications_occurrence_idx on public.notifications (occurrence_id);

create table public.push_subscriptions (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles (id) on delete restrict,
  endpoint        text not null check (endpoint ~ '^https?://' and char_length(endpoint) <= 2000),
  p256dh          text not null check (char_length(p256dh) between 20 and 200),
  auth_secret     text not null check (char_length(auth_secret) between 8 and 100),
  user_agent      text check (user_agent is null or char_length(user_agent) <= 500),
  created_at      timestamptz not null default now(),
  last_success_at timestamptz,
  revoked_at      timestamptz,
  constraint push_subscriptions_endpoint_key unique (endpoint)
);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id) where revoked_at is null;

create table private.push_deliveries (
  id              bigint generated always as identity primary key,
  notification_id uuid not null references public.notifications (id) on delete restrict,
  subscription_id uuid not null references public.push_subscriptions (id) on delete restrict,
  status          text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'expired', 'skipped')),
  attempts        integer not null default 0,
  last_status     integer,
  last_error      text,
  created_at      timestamptz not null default now(),
  next_attempt_at timestamptz not null default now(),
  sent_at         timestamptz,
  constraint push_deliveries_once unique (notification_id, subscription_id)
);
create index push_deliveries_pending_idx on private.push_deliveries (next_attempt_at) where status in ('queued', 'sending');

-- Where the database asks the dispatch-push function to run (pg_net). Null URL ⇒ deliveries
-- stay queued (recorded) until a dispatcher is configured for the environment.
create table private.push_settings (
  id              boolean primary key default true check (id),
  dispatch_url    text,
  dispatch_secret text not null default encode(extensions.gen_random_bytes(32), 'hex'),
  max_attempts    integer not null default 5 check (max_attempts between 1 and 20),
  ttl_seconds     integer not null default 86400 check (ttl_seconds between 60 and 2419200)
);
insert into private.push_settings default values;

revoke all on table private.push_deliveries, private.push_settings from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Grants + RLS (SELECT only; no client writes on any of these tables)
-- -----------------------------------------------------------------------------
revoke all on table public.occurrences, public.occurrence_events, public.occurrence_attachments,
  public.notifications, public.push_subscriptions from anon, authenticated;
grant select on table public.occurrences, public.occurrence_events, public.occurrence_attachments,
  public.notifications to authenticated;
grant select (id, user_id, endpoint, user_agent, created_at, last_success_at, revoked_at)
  on table public.push_subscriptions to authenticated;

alter table public.occurrences enable row level security;
alter table public.occurrence_events enable row level security;
alter table public.occurrence_attachments enable row level security;
alter table public.notifications enable row level security;
alter table public.push_subscriptions enable row level security;

create policy occurrences_select_accessible on public.occurrences
  for select to authenticated using (private.can_access_condominium(condominium_id));
create policy occurrence_events_select_accessible on public.occurrence_events
  for select to authenticated using (private.can_access_condominium(condominium_id));
create policy occurrence_attachments_select_accessible on public.occurrence_attachments
  for select to authenticated using (private.can_access_condominium(condominium_id));
-- Own notifications, and only while the condominium is still accessible.
create policy notifications_select_own on public.notifications
  for select to authenticated
  using (recipient_id = private.effective_user_id() and private.can_access_condominium(condominium_id));
create policy push_subscriptions_select_own on public.push_subscriptions
  for select to authenticated using (user_id = private.effective_user_id());

-- Realtime (postgres_changes honours RLS for each subscriber).
alter publication supabase_realtime add table public.occurrences, public.occurrence_events, public.notifications;

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------
-- Active, unsuspended staff of the given roles who can access the condominium.
create function private.occurrence_staff(p_condominium_id uuid, p_roles public.app_role[])
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.id
  from public.profiles p
  where p.is_active and p.suspended_at is null
    and p.role = any (p_roles)
    and (p.condominium_scope = 'all'
         or exists (select 1 from public.user_condominiums uc
                    where uc.user_id = p.id and uc.condominium_id = p_condominium_id));
$$;

-- Writes notifications (deduplicated per event + recipient) and queues one push delivery
-- per active subscription. The actor never receives their own event.
create function private.occurrence_notify(p_event_id bigint, p_type text, p_recipients uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  e public.occurrence_events;
begin
  select * into e from public.occurrence_events where id = p_event_id;
  insert into public.notifications (recipient_id, condominium_id, occurrence_id, event_id, type)
  select distinct r, e.condominium_id, e.occurrence_id, e.id, p_type
  from unnest(p_recipients) r
  where r is not null and r is distinct from e.actor_id
    -- recipients must still be active and able to access the condominium
    and r in (select private.occurrence_staff(e.condominium_id, array['admin', 'coordinator', 'supervisor']::public.app_role[]))
  on conflict (event_id, recipient_id) do nothing;

  insert into private.push_deliveries (notification_id, subscription_id)
  select n.id, s.id
  from public.notifications n
  join public.push_subscriptions s on s.user_id = n.recipient_id and s.revoked_at is null
  where n.event_id = e.id
  on conflict (notification_id, subscription_id) do nothing;
end;
$$;

-- Notification matrix (owner decision, Phase 05).
create function private.occurrence_recipients(p_occurrence public.occurrences, p_type text)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select case p_type
    when 'created' then array(select private.occurrence_staff(p_occurrence.condominium_id,
                                array['admin', 'coordinator', 'supervisor']::public.app_role[]))
    when 'assumed' then array(select private.occurrence_staff(p_occurrence.condominium_id, array['coordinator']::public.app_role[]))
    when 'in_execution' then array(select private.occurrence_staff(p_occurrence.condominium_id, array['coordinator']::public.app_role[]))
    when 'completed' then array(select private.occurrence_staff(p_occurrence.condominium_id, array['coordinator']::public.app_role[]))
    when 'acknowledged' then
      case when p_occurrence.assigned_to is not null then array[p_occurrence.assigned_to]
           else array(select private.occurrence_staff(p_occurrence.condominium_id, array['supervisor']::public.app_role[])) end
    when 'closed' then array[p_occurrence.assigned_to]
                       || array(select private.occurrence_staff(p_occurrence.condominium_id, array['coordinator']::public.app_role[]))
    when 'reopened' then array[p_occurrence.assigned_to]
                         || array(select private.occurrence_staff(p_occurrence.condominium_id, array['coordinator']::public.app_role[]))
    else '{}'::uuid[]
  end;
$$;

-- Appends one history row with the caller as actor (or the system when p_actor is null).
create function private.occurrence_log(
  p_occurrence public.occurrences, p_actor uuid, p_type text,
  p_flow text default null, p_from text default null, p_to text default null, p_note text default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_role public.app_role;
  v_name text;
begin
  if p_actor is not null then
    select p.role, p.full_name into v_role, v_name from public.profiles p where p.id = p_actor;
  end if;
  insert into public.occurrence_events (occurrence_id, condominium_id, cycle, event_type, flow,
    from_status, to_status, actor_id, actor_role, actor_name, note)
  values (p_occurrence.id, p_occurrence.condominium_id, p_occurrence.cycle, p_type, p_flow,
    p_from, p_to, p_actor, v_role, v_name, p_note)
  returning id into v_id;
  return v_id;
end;
$$;

-- The caller's role for a workflow action; 42501 unless the caller is an active user with a
-- live session.
create function private.occurrence_actor_role()
returns public.app_role
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role public.app_role := private.current_app_role();
begin
  if v_role is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return v_role;
end;
$$;

-- The occurrence, locked for the action. P0002 both when it does not exist and when it is
-- outside the caller's condominium scope (same answer, nothing leaks).
create function private.occurrence_lock(p_occurrence_id uuid)
returns public.occurrences
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.occurrences;
begin
  select * into o from public.occurrences where id = p_occurrence_id for update;
  if not found or not private.can_access_condominium(o.condominium_id) then
    raise exception 'occurrence not found' using errcode = 'P0002';
  end if;
  return o;
end;
$$;

-- Normalised optional note (≤ 2000 characters).
create function private.occurrence_note(p_note text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v is not null and char_length(v) > 2000 then
    raise exception 'note too long' using errcode = '23514';
  end if;
  return v;
end;
$$;

-- Attaches verified upload slots of the caller to an event, enforcing the per-action limits.
create function private.occurrence_attach(p_occurrence public.occurrences, p_event_id bigint,
  p_actor uuid, p_stage text, p_uploads uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  s private.occurrence_media_settings;
  v_slot record;
  v_photos integer := 0;
  v_videos integer := 0;
  v_name text;
begin
  if coalesce(cardinality(p_uploads), 0) = 0 then
    return 0;
  end if;
  if cardinality(p_uploads) <> (select count(distinct u) from unnest(p_uploads) u) then
    raise exception 'invalid attachment' using errcode = '23514';
  end if;
  select * into s from private.occurrence_media_settings;
  select full_name into v_name from public.profiles where id = p_actor;
  for v_slot in
    select u.* from private.occurrence_upload_slots u where u.id = any (p_uploads) for update
  loop
    if v_slot.occurrence_id <> p_occurrence.id or v_slot.uploaded_by <> p_actor
       or v_slot.used_at is not null or v_slot.verified_at is null
       or v_slot.created_at < now() - make_interval(hours => s.upload_slot_hours) then
      raise exception 'invalid attachment' using errcode = '23514';
    end if;
    if v_slot.kind = 'photo' then
      v_photos := v_photos + 1;
      if v_photos > s.max_photos or v_slot.verified_bytes > s.max_photo_bytes then
        raise exception 'attachment limit' using errcode = '23514';
      end if;
    else
      v_videos := v_videos + 1;
      if v_videos > s.max_videos or v_slot.verified_bytes > s.max_video_bytes then
        raise exception 'attachment limit' using errcode = '23514';
      end if;
    end if;
    insert into public.occurrence_attachments (occurrence_id, condominium_id, event_id, stage, kind,
      mime_type, size_bytes, storage_path, uploaded_by, uploaded_by_name)
    values (p_occurrence.id, p_occurrence.condominium_id, p_event_id, p_stage, v_slot.kind,
      v_slot.mime_type, v_slot.verified_bytes, v_slot.storage_path, p_actor, v_name);
    update private.occurrence_upload_slots set used_at = now() where id = v_slot.id;
  end loop;
  if v_photos + v_videos <> cardinality(p_uploads) then
    raise exception 'invalid attachment' using errcode = '23514';
  end if;
  return v_photos + v_videos;
end;
$$;

revoke all on function
  private.occurrence_staff(uuid, public.app_role[]),
  private.occurrence_notify(bigint, text, uuid[]),
  private.occurrence_recipients(public.occurrences, text),
  private.occurrence_log(public.occurrences, uuid, text, text, text, text, text),
  private.occurrence_actor_role(),
  private.occurrence_lock(uuid),
  private.occurrence_note(text),
  private.occurrence_attach(public.occurrences, bigint, uuid, text, uuid[])
from public;

-- -----------------------------------------------------------------------------
-- Occurrence creation: one per manifestation, same transaction (trigger)
-- -----------------------------------------------------------------------------
create function private.manifestations_create_occurrence()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.occurrences;
  v_event bigint;
begin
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
revoke all on function private.manifestations_create_occurrence() from public;

create trigger manifestations_create_occurrence
  after insert on public.manifestations
  for each row execute function private.manifestations_create_occurrence();

-- Occurrences for manifestations submitted before Phase 05 (local / staging data only;
-- production has none yet). History starts with the same 'created' event; no notifications.
insert into public.occurrences (manifestation_id, condominium_id, environment_id, protocol, category, opened_at, last_event_at)
select m.id, m.condominium_id, m.environment_id, m.protocol, m.category, m.submitted_at, m.submitted_at
from public.manifestations m
on conflict (manifestation_id) do nothing;
insert into public.occurrence_events (occurrence_id, condominium_id, cycle, event_type, created_at)
select o.id, o.condominium_id, 1, 'created', o.opened_at
from public.occurrences o
where not exists (select 1 from public.occurrence_events e where e.occurrence_id = o.id);

-- -----------------------------------------------------------------------------
-- Workflow functions (callable by authenticated users; every rule checked here)
-- Errors: 42501 not allowed for this user · P0002 not found / out of scope ·
--         ZP409 the occurrence is not in the state this action needs ·
--         23514 invalid input (note, attachments, missing reason).
-- -----------------------------------------------------------------------------

-- Common tail: notifies the recipients of the event type (none when p_type is null).
create function private.occurrence_after_change(p_occurrence_id uuid, p_actor uuid, p_event_id bigint, p_type text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.occurrences;
begin
  select * into o from public.occurrences where id = p_occurrence_id;
  if p_type is not null then
    perform private.occurrence_notify(p_event_id, p_type, private.occurrence_recipients(o, p_type));
  end if;
end;
$$;
revoke all on function private.occurrence_after_change(uuid, uuid, bigint, text) from public;

-- ENCARREGADO: NOTIFICADO → ASSUMIDO (no CIENTE needed, BR-41).
create function public.occurrence_assume(p_occurrence_id uuid)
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
  if v_role <> 'supervisor' then
    raise exception 'only an encarregado can assume' using errcode = '42501';
  end if;
  if o.supervisor_status <> 'notified' then
    raise exception 'occurrence already assumed' using errcode = 'ZP409';
  end if;
  update public.occurrences
     set supervisor_status = 'assumed', assigned_to = v_actor, last_event_at = now()
   where id = p_occurrence_id
   returning * into o;
  v_event := private.occurrence_log(o, v_actor, 'supervisor_status', 'supervisor', 'notified', 'assumed');
  perform private.occurrence_after_change(p_occurrence_id, v_actor, v_event, 'assumed');
end;
$$;

-- ENCARREGADO who assumed: ASSUMIDO → EXECUÇÃO, only after the coordinator's CIENTE (BR-12).
create function public.occurrence_start_execution(p_occurrence_id uuid, p_note text default null)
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
  if v_role <> 'supervisor' or o.assigned_to is distinct from v_actor then
    raise exception 'only the encarregado who assumed can continue' using errcode = '42501';
  end if;
  if o.supervisor_status <> 'assumed' then
    raise exception 'occurrence is not assumed' using errcode = 'ZP409';
  end if;
  if o.coordinator_status = 'notified' then
    raise exception 'coordinator acknowledgment required' using errcode = 'ZP409';
  end if;
  update public.occurrences set supervisor_status = 'in_execution', last_event_at = now()
   where id = p_occurrence_id returning * into o;
  v_event := private.occurrence_log(o, v_actor, 'supervisor_status', 'supervisor', 'assumed', 'in_execution',
                                    private.occurrence_note(p_note));
  perform private.occurrence_after_change(p_occurrence_id, v_actor, v_event, 'in_execution');
end;
$$;

-- ENCARREGADO who assumed: EXECUÇÃO → CONCLUÍDO, with optional completion evidence.
create function public.occurrence_complete(p_occurrence_id uuid, p_note text default null, p_uploads uuid[] default null)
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
  if v_role <> 'supervisor' or o.assigned_to is distinct from v_actor then
    raise exception 'only the encarregado who assumed can continue' using errcode = '42501';
  end if;
  if o.supervisor_status <> 'in_execution' then
    raise exception 'occurrence is not in execution' using errcode = 'ZP409';
  end if;
  update public.occurrences set supervisor_status = 'completed', last_event_at = now()
   where id = p_occurrence_id returning * into o;
  v_event := private.occurrence_log(o, v_actor, 'supervisor_status', 'supervisor', 'in_execution', 'completed',
                                    private.occurrence_note(p_note));
  perform private.occurrence_attach(o, v_event, v_actor, 'completion', p_uploads);
  perform private.occurrence_after_change(p_occurrence_id, v_actor, v_event, 'completed');
end;
$$;

-- COORDINATOR: NOTIFICADO → CIENTE.
create function public.occurrence_acknowledge(p_occurrence_id uuid, p_note text default null)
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

-- COORDINATOR: CIENTE → MONITORAMENTO (no notification, owner decision).
create function public.occurrence_monitor(p_occurrence_id uuid, p_note text default null)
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
    raise exception 'only a coordinator can monitor' using errcode = '42501';
  end if;
  if o.coordinator_status <> 'acknowledged' then
    raise exception 'occurrence is not acknowledged' using errcode = 'ZP409';
  end if;
  update public.occurrences set coordinator_status = 'monitoring', last_event_at = now()
   where id = p_occurrence_id returning * into o;
  v_event := private.occurrence_log(o, v_actor, 'coordinator_status', 'coordinator', 'acknowledged', 'monitoring',
                                    private.occurrence_note(p_note));
  perform private.occurrence_after_change(p_occurrence_id, v_actor, v_event, null);
end;
$$;

-- COORDINATOR: MONITORAMENTO → CONCLUSÃO VALIDADA, only after CONCLUÍDO; closes the occurrence.
create function public.occurrence_validate(p_occurrence_id uuid, p_note text default null)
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
  v_closed bigint;
begin
  o := private.occurrence_lock(p_occurrence_id);
  if v_role <> 'coordinator' then
    raise exception 'only a coordinator can validate' using errcode = '42501';
  end if;
  if o.coordinator_status <> 'monitoring' then
    raise exception 'occurrence is not in monitoring' using errcode = 'ZP409';
  end if;
  if o.supervisor_status <> 'completed' then
    raise exception 'encarregado flow is not completed' using errcode = 'ZP409';
  end if;
  update public.occurrences
     set coordinator_status = 'completion_validated', closed_at = now(), last_event_at = now()
   where id = p_occurrence_id returning * into o;
  v_event := private.occurrence_log(o, v_actor, 'coordinator_status', 'coordinator', 'monitoring',
                                    'completion_validated', private.occurrence_note(p_note));
  v_closed := private.occurrence_log(o, v_actor, 'closed');
  perform private.occurrence_after_change(p_occurrence_id, v_actor, v_closed, 'closed');
end;
$$;

-- COORDINATOR: reopen once the encarregado flow is CONCLUÍDO (before or after validation).
-- Mandatory reason. Encarregado → EXECUÇÃO, coordinator → MONITORAMENTO, cycle + 1 (BR-30, BR-43).
create function public.occurrence_reopen(p_occurrence_id uuid, p_reason text)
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
  v_reason text := private.occurrence_note(p_reason);
begin
  o := private.occurrence_lock(p_occurrence_id);
  if v_role <> 'coordinator' then
    raise exception 'only a coordinator can reopen' using errcode = '42501';
  end if;
  if v_reason is null then
    raise exception 'a reason is required to reopen' using errcode = '23514';
  end if;
  if o.supervisor_status <> 'completed' then
    raise exception 'encarregado flow is not completed' using errcode = 'ZP409';
  end if;
  update public.occurrences
     set supervisor_status = 'in_execution',
         coordinator_status = 'monitoring',
         closed_at = null,
         cycle = cycle + 1,
         last_event_at = now()
   where id = p_occurrence_id returning * into o;
  v_event := private.occurrence_log(o, v_actor, 'reopened', null, null, null, v_reason);
  perform private.occurrence_after_change(p_occurrence_id, v_actor, v_event, 'reopened');
end;
$$;

-- Observation / intervention. Allowed for: coordinators and ADM with access, and the
-- encarregado who assumed. Evidence (uploads) only from that encarregado during EXECUÇÃO.
-- No notification (owner decision).
create function public.occurrence_add_observation(p_occurrence_id uuid, p_note text, p_uploads uuid[] default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.app_role := private.occurrence_actor_role();
  v_actor uuid := private.effective_user_id();
  o public.occurrences;
  v_event bigint;
  v_note text := private.occurrence_note(p_note);
  v_has_uploads boolean := coalesce(cardinality(p_uploads), 0) > 0;
begin
  o := private.occurrence_lock(p_occurrence_id);
  if v_role = 'supervisor' and o.assigned_to is distinct from v_actor then
    raise exception 'only the encarregado who assumed can continue' using errcode = '42501';
  end if;
  if v_note is null and not v_has_uploads then
    raise exception 'observation is empty' using errcode = '23514';
  end if;
  if v_has_uploads then
    if v_role <> 'supervisor' then
      raise exception 'only the encarregado who assumed can add evidence' using errcode = '42501';
    end if;
    if o.supervisor_status <> 'in_execution' then
      raise exception 'evidence only during execution' using errcode = 'ZP409';
    end if;
  end if;
  update public.occurrences set last_event_at = now() where id = p_occurrence_id returning * into o;
  v_event := private.occurrence_log(o, v_actor, 'observation', null, null, null, v_note);
  perform private.occurrence_attach(o, v_event, v_actor, 'execution', p_uploads);
  return v_event;
end;
$$;

-- -----------------------------------------------------------------------------
-- Staff evidence upload slots
-- -----------------------------------------------------------------------------
-- Called by the occurrence-media Edge Function WITH THE USER'S JWT: checks that the caller is
-- the encarregado who assumed and that the occurrence is in EXECUÇÃO (evidence during
-- execution and at completion), validates type/size, and reserves a storage path.
create function public.occurrence_create_upload(p_occurrence_id uuid, p_kind text, p_mime text, p_ext text, p_bytes bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s private.occurrence_media_settings;
  v_role public.app_role := private.occurrence_actor_role();
  v_actor uuid := private.effective_user_id();
  o public.occurrences;
  v_id uuid := gen_random_uuid();
  v_path text;
begin
  o := private.occurrence_lock(p_occurrence_id);
  if v_role <> 'supervisor' or o.assigned_to is distinct from v_actor then
    raise exception 'only the encarregado who assumed can add evidence' using errcode = '42501';
  end if;
  if o.supervisor_status <> 'in_execution' then
    raise exception 'evidence only during execution' using errcode = 'ZP409';
  end if;
  select * into s from private.occurrence_media_settings;
  if not (
       (p_kind = 'photo' and p_mime in ('image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif')
          and p_ext in ('jpg', 'jpeg', 'png', 'webp', 'heic', 'heif') and s.max_photos > 0
          and p_bytes between 1 and s.max_photo_bytes)
    or (p_kind = 'video' and p_mime in ('video/mp4', 'video/quicktime', 'video/webm')
          and p_ext in ('mp4', 'm4v', 'mov', 'webm') and s.max_videos > 0
          and p_bytes between 1 and s.max_video_bytes)
  ) then
    raise exception 'invalid attachment' using errcode = '23514';
  end if;
  -- <condominium>/<occurrence>/<slot>.<ext>: no personal data in the path.
  v_path := o.condominium_id::text || '/' || p_occurrence_id::text || '/' || v_id::text || '.' || p_ext;
  insert into private.occurrence_upload_slots (id, occurrence_id, uploaded_by, kind, mime_type, declared_bytes, storage_path)
  values (v_id, p_occurrence_id, v_actor, p_kind, p_mime, p_bytes, v_path);
  return jsonb_build_object('upload_id', v_id, 'path', v_path, 'kind', p_kind);
end;
$$;

-- Service role only: the slot an Edge Function call refers to, if it belongs to that user.
create function public.occurrence_upload_slot(p_id uuid, p_user uuid)
returns table (id uuid, kind text, mime_type text, declared_bytes bigint, storage_path text, verified_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.kind, u.mime_type, u.declared_bytes, u.storage_path, u.verified_at
  from private.occurrence_upload_slots u
  where u.id = p_id and u.uploaded_by = p_user and u.used_at is null
    and u.created_at > now() - make_interval(hours => (select upload_slot_hours from private.occurrence_media_settings));
$$;

-- Service role only: records the verified stored size (after the signature check).
create function public.occurrence_verify_upload(p_id uuid, p_user uuid, p_bytes bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s private.occurrence_media_settings;
  v private.occurrence_upload_slots;
begin
  select * into s from private.occurrence_media_settings;
  select * into v from private.occurrence_upload_slots where id = p_id and uploaded_by = p_user and used_at is null for update;
  if not found then
    raise exception 'invalid attachment' using errcode = '23514';
  end if;
  if p_bytes < 1 or (v.kind = 'photo' and p_bytes > s.max_photo_bytes) or (v.kind = 'video' and p_bytes > s.max_video_bytes) then
    raise exception 'invalid attachment' using errcode = '23514';
  end if;
  update private.occurrence_upload_slots set verified_at = now(), verified_bytes = p_bytes where id = p_id;
end;
$$;

-- Limits shown by the staff UI.
create function public.occurrence_media_limits()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('max_photos', s.max_photos, 'max_photo_bytes', s.max_photo_bytes,
    'max_videos', s.max_videos, 'max_video_bytes', s.max_video_bytes, 'max_video_seconds', s.max_video_seconds)
  from private.occurrence_media_settings s
  where private.is_active_staff();
$$;

-- -----------------------------------------------------------------------------
-- Notifications: read state, summaries
-- -----------------------------------------------------------------------------
-- Marks the caller's notifications read: given ids, every notification of an occurrence, or all.
create function public.notifications_mark_read(p_ids uuid[] default null, p_occurrence_id uuid default null)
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
     and (p_occurrence_id is null or n.occurrence_id = p_occurrence_id);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Condominium cards: every active condominium the caller can access, with the caller's unread
-- notifications and the open occurrences.
create function public.occurrence_condominium_summary()
returns table (condominium_id uuid, name text, unread integer, open_occurrences integer)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.name,
    (select count(*)::integer from public.notifications n
      where n.condominium_id = c.id and n.recipient_id = private.effective_user_id() and n.read_at is null),
    (select count(*)::integer from public.occurrences o where o.condominium_id = c.id and o.closed_at is null)
  from public.condominiums c
  where c.is_active and c.id in (select private.accessible_condominium_ids())
  order by c.name;
$$;

-- -----------------------------------------------------------------------------
-- Push subscriptions (own device) and the outbox used by dispatch-push
-- -----------------------------------------------------------------------------
create function public.push_subscribe(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.effective_user_id();
  v_id uuid;
begin
  if v_user is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- A browser endpoint belongs to whoever subscribed last on that device.
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_secret, user_agent)
  values (v_user, p_endpoint, p_p256dh, p_auth, left(p_user_agent, 500))
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth_secret = excluded.auth_secret,
        user_agent = excluded.user_agent, revoked_at = null, created_at = now()
  returning id into v_id;
  return v_id;
end;
$$;

create function public.push_unsubscribe(p_endpoint text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.push_subscriptions set revoked_at = now()
  where endpoint = p_endpoint and user_id = auth.uid() and revoked_at is null;
$$;

-- Blocking or deactivating a user revokes their push subscriptions.
create function private.profiles_revoke_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (not new.is_active or new.suspended_at is not null)
     and (old.is_active and old.suspended_at is null) then
    update public.push_subscriptions set revoked_at = now() where user_id = new.id and revoked_at is null;
  end if;
  return null;
end;
$$;
revoke all on function private.profiles_revoke_push() from public;
create trigger profiles_revoke_push
  after update of is_active, suspended_at on public.profiles
  for each row execute function private.profiles_revoke_push();

-- Service role: claims due deliveries (locks them for 2 minutes) with what the push needs.
-- The payload is minimal: notification type, protocol and the occurrence id (deep link).
create function public.push_claim_deliveries(p_limit integer default 50)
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
  select c.id, s.endpoint, s.p256dh, s.auth_secret, n.id, n.occurrence_id, n.type, o.protocol,
         coalesce(p.preferred_locale::text, 'pt-BR'), st.ttl_seconds
  from claimed c
  join public.push_subscriptions s on s.id = c.subscription_id
  join public.notifications n on n.id = c.notification_id
  join public.occurrences o on o.id = n.occurrence_id
  join public.profiles p on p.id = n.recipient_id;
end;
$$;

-- Service role: records the result of one delivery attempt. 404/410 ⇒ subscription revoked.
create function public.push_report_delivery(p_delivery_id bigint, p_ok boolean, p_status integer, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  st private.push_settings;
  d private.push_deliveries;
begin
  select * into st from private.push_settings;
  select * into d from private.push_deliveries where id = p_delivery_id for update;
  if not found then
    return;
  end if;
  if p_ok then
    update private.push_deliveries set status = 'sent', sent_at = now(), last_status = p_status, last_error = null
     where id = p_delivery_id;
    update public.push_subscriptions set last_success_at = now() where id = d.subscription_id;
  elsif p_status in (404, 410) then
    update private.push_deliveries set status = 'expired', last_status = p_status, last_error = left(p_error, 500)
     where id = p_delivery_id;
    update public.push_subscriptions set revoked_at = now() where id = d.subscription_id and revoked_at is null;
  else
    update private.push_deliveries
       set status = case when d.attempts >= st.max_attempts or p_status between 400 and 499 then 'failed' else 'queued' end,
           last_status = p_status, last_error = left(p_error, 500),
           next_attempt_at = now() + make_interval(secs => least(3600, 30 * power(2, d.attempts)::integer))
     where id = p_delivery_id;
  end if;
end;
$$;

-- Service role: the shared secret dispatch-push expects from the database trigger.
create function public.push_dispatch_secret()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select dispatch_secret from private.push_settings;
$$;

-- Wakes dispatch-push (pg_net, asynchronous, after commit) when deliveries were queued.
create function private.push_deliveries_wake()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  st private.push_settings;
begin
  if not exists (select 1 from inserted) then
    return null;
  end if;
  select * into st from private.push_settings;
  if st.dispatch_url is not null then
    perform net.http_post(
      url := st.dispatch_url,
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-dispatch-secret', st.dispatch_secret),
      timeout_milliseconds := 5000
    );
  end if;
  return null;
end;
$$;
revoke all on function private.push_deliveries_wake() from public;
create trigger push_deliveries_wake
  after insert on private.push_deliveries
  referencing new table as inserted
  for each statement execute function private.push_deliveries_wake();

-- -----------------------------------------------------------------------------
-- Public form: no contextual guidance any more (Phase 05, section 3). The stored
-- environments.resident_guidance text is kept (no data deleted) but no longer served.
-- -----------------------------------------------------------------------------
create or replace function public.public_form_resolve(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'condominium', c.name,
    'environment', e.name,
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
  join public.environments e on e.id = r.environment_id
  left join public.condominium_level_labels l on l.id = r.level_id;
$$;

-- -----------------------------------------------------------------------------
-- Function grants
-- -----------------------------------------------------------------------------
revoke all on function
  public.occurrence_assume(uuid),
  public.occurrence_start_execution(uuid, text),
  public.occurrence_complete(uuid, text, uuid[]),
  public.occurrence_acknowledge(uuid, text),
  public.occurrence_monitor(uuid, text),
  public.occurrence_validate(uuid, text),
  public.occurrence_reopen(uuid, text),
  public.occurrence_add_observation(uuid, text, uuid[]),
  public.occurrence_create_upload(uuid, text, text, text, bigint),
  public.occurrence_upload_slot(uuid, uuid),
  public.occurrence_verify_upload(uuid, uuid, bigint),
  public.occurrence_media_limits(),
  public.notifications_mark_read(uuid[], uuid),
  public.occurrence_condominium_summary(),
  public.push_subscribe(text, text, text, text),
  public.push_unsubscribe(text),
  public.push_claim_deliveries(integer),
  public.push_report_delivery(bigint, boolean, integer, text),
  public.push_dispatch_secret()
from public, anon, authenticated;

grant execute on function
  public.occurrence_assume(uuid),
  public.occurrence_start_execution(uuid, text),
  public.occurrence_complete(uuid, text, uuid[]),
  public.occurrence_acknowledge(uuid, text),
  public.occurrence_monitor(uuid, text),
  public.occurrence_validate(uuid, text),
  public.occurrence_reopen(uuid, text),
  public.occurrence_add_observation(uuid, text, uuid[]),
  public.occurrence_create_upload(uuid, text, text, text, bigint),
  public.occurrence_media_limits(),
  public.notifications_mark_read(uuid[], uuid),
  public.occurrence_condominium_summary(),
  public.push_subscribe(text, text, text, text),
  public.push_unsubscribe(text)
to authenticated;

grant execute on function
  public.occurrence_upload_slot(uuid, uuid),
  public.occurrence_verify_upload(uuid, uuid, bigint),
  public.push_claim_deliveries(integer),
  public.push_report_delivery(bigint, boolean, integer, text),
  public.push_dispatch_secret()
to service_role;
