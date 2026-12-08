-- =============================================================================
-- Zap Pro Connect — Phase 05 database tests (pgTAP)
-- Occurrences: creation, the two status flows, ownership, ADM read-only,
-- reopen, append-only history, evidence slots, notifications (matrix, scope,
-- dedup, read state), push subscriptions and outbox, revoked/deactivated
-- accounts, TODOS with future condominiums, direct-API bypass attempts.
-- Everything runs in one transaction that is rolled back.
-- =============================================================================
begin;
select no_plan();

-- ---------------------------------------------------------------- fixtures --
-- a1 admin · c1 coordinator TODOS · c2 coordinator only B · s1, s2 encarregados of A ·
-- s3 encarregado of B · s4 encarregado TODOS
insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-0000000005a1', 'p5-adm@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000005c1', 'p5-c1@test.local',  'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000005c2', 'p5-c2@test.local',  'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000005b1', 'p5-s1@test.local',  'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000005b2', 'p5-s2@test.local',  'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000005b3', 'p5-s3@test.local',  'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000005b4', 'p5-s4@test.local',  'authenticated', 'authenticated');

insert into public.condominiums (id, name) values
  ('55550000-0000-4000-8000-00000000000a', 'P5 Condo A'),
  ('55550000-0000-4000-8000-00000000000b', 'P5 Condo B');

insert into public.profiles (id, full_name, email, role) values
  ('00000000-0000-4000-8000-0000000005a1', 'P5 Admin', 'p5-adm@test.local', 'admin'),
  ('00000000-0000-4000-8000-0000000005c1', 'P5 Coord Todos', 'p5-c1@test.local', 'coordinator');
insert into public.profiles (id, full_name, email, role, condominium_scope) values
  ('00000000-0000-4000-8000-0000000005c2', 'P5 Coord B', 'p5-c2@test.local', 'coordinator', 'assigned'),
  ('00000000-0000-4000-8000-0000000005b1', 'P5 Sup One', 'p5-s1@test.local', 'supervisor', 'assigned'),
  ('00000000-0000-4000-8000-0000000005b2', 'P5 Sup Two', 'p5-s2@test.local', 'supervisor', 'assigned'),
  ('00000000-0000-4000-8000-0000000005b3', 'P5 Sup B',   'p5-s3@test.local', 'supervisor', 'assigned');
insert into public.user_condominiums (user_id, condominium_id) values
  ('00000000-0000-4000-8000-0000000005c2', '55550000-0000-4000-8000-00000000000b'),
  ('00000000-0000-4000-8000-0000000005b1', '55550000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-0000000005b2', '55550000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-0000000005b3', '55550000-0000-4000-8000-00000000000b');
-- s4: encarregado with TODOS (Phase 04 A3)
insert into public.profiles (id, full_name, email, role, condominium_scope) values
  ('00000000-0000-4000-8000-0000000005b4', 'P5 Sup Todos', 'p5-s4@test.local', 'supervisor', 'all');

insert into public.environments (condominium_id, name, level_id) values
  ('55550000-0000-4000-8000-00000000000a', 'Hall A', (select id from public.condominium_levels where condominium_id = '55550000-0000-4000-8000-00000000000a' and kind = 'ground')),
  ('55550000-0000-4000-8000-00000000000b', 'Hall B', (select id from public.condominium_levels where condominium_id = '55550000-0000-4000-8000-00000000000b' and kind = 'ground'));
insert into public.qr_codes (environment_id, label)
  select id, 'P5 ' || name from public.environments where name in ('Hall A', 'Hall B');
select set_config('p5.tok_a', (select public_token from public.qr_codes where label = 'P5 Hall A'), true);
select set_config('p5.tok_b', (select public_token from public.qr_codes where label = 'P5 Hall B'), true);

create function pg_temp.login_as(uid uuid) returns void language plpgsql as $$
declare sid uuid;
begin
  select s.id into sid from auth.sessions s where s.user_id = uid limit 1;
  if sid is null then
    sid := gen_random_uuid();
    insert into auth.sessions (id, user_id, created_at) values (sid, uid, now());
  end if;
  perform set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'session_id', sid)::text, true);
end;
$$;

-- Notifications of one type for the current occurrence, as "name" list. Only this file's users
-- ("P5 …") are compared, so pre-existing all-scope staff (e.g. the E2E seed) do not matter.
create function pg_temp.notified(p_type text) returns text[] language sql as $$
  select coalesce(array_agg(p.full_name order by p.full_name), '{}')
  from public.notifications n join public.profiles p on p.id = n.recipient_id
  where n.occurrence_id = current_setting('p5.occ')::uuid and n.type = p_type
    and p.full_name like 'P5 %';
$$;
create function pg_temp.occ() returns public.occurrences language sql as $$
  select * from public.occurrences where id = current_setting('p5.occ')::uuid;
$$;
create function pg_temp.vis() returns int language sql as $$
  select count(*)::int from public.occurrences where id = current_setting('p5.occ')::uuid;
$$;
grant execute on function pg_temp.vis() to authenticated;

-- ========================================================= creation (§ 4) ==
set local role service_role;
select lives_ok($$select public.public_form_submit(current_setting('p5.tok_a'), 'caretaking_attention',
  'Lâmpada queimada', '55550000-0000-4000-8000-0000000000f1', null)$$, 'a resident submits a manifestation');
reset role;
select set_config('p5.occ', (select o.id::text from public.occurrences o
  join public.manifestations m on m.id = o.manifestation_id
  where m.submission_key = '55550000-0000-4000-8000-0000000000f1'), true);

select ok(current_setting('p5.occ', true) <> '', 'every manifestation becomes an occurrence (same transaction)');
select ok((select o.supervisor_status = 'notified' and o.coordinator_status = 'notified' and o.cycle = 1
             and o.closed_at is null and o.assigned_to is null and o.category = 'caretaking_attention'
             and o.protocol = m.protocol and o.condominium_id = m.condominium_id
           from public.occurrences o join public.manifestations m on m.id = o.manifestation_id
           where o.id = current_setting('p5.occ')::uuid),
  'the occurrence starts NOTIFICADO / NOTIFICADO with the manifestation protocol and category');
select is((select array_agg(event_type || ':' || coalesce(actor_id::text, 'resident'))
           from public.occurrence_events where occurrence_id = current_setting('p5.occ')::uuid),
  array['created:resident'], 'history starts with a "created" event without staff actor');
select is(pg_temp.notified('created'), array['P5 Admin', 'P5 Coord Todos', 'P5 Sup One', 'P5 Sup Todos', 'P5 Sup Two'],
  'new manifestation: ADM, coordinators and encarregados with access are notified (not those of B)');

set local role service_role;
select lives_ok($$select public.public_form_submit(current_setting('p5.tok_a'), 'caretaking_attention',
  'Lâmpada queimada', '55550000-0000-4000-8000-0000000000f1', null)$$, 'a retried submission is idempotent');
reset role;
select is((select count(*)::int from public.occurrences o join public.manifestations m on m.id = o.manifestation_id
           where m.submission_key = '55550000-0000-4000-8000-0000000000f1'), 1,
  'a retry never creates a second occurrence');
select throws_ok($$insert into public.occurrences (manifestation_id, condominium_id, environment_id, protocol, category)
  select manifestation_id, condominium_id, environment_id, protocol, category from public.occurrences
  where id = current_setting('p5.occ')::uuid$$, '23505', null,
  'the database refuses a second occurrence for the same manifestation');

-- Every category creates an occurrence, except compliments (BR-107: no workflow).
set local role service_role;
select lives_ok($$select public.public_form_submit(current_setting('p5.tok_b'), 'compliment', null, gen_random_uuid(), null)$$,
  'a compliment is submitted in B');
reset role;
select is((select count(*)::int from public.occurrences o where o.condominium_id = '55550000-0000-4000-8000-00000000000b'
           and o.category = 'compliment'), 0, 'a compliment never becomes an occurrence (BR-107)');

-- ============================================================ isolation ==
select pg_temp.login_as('00000000-0000-4000-8000-0000000005b3');
set local role authenticated;
select is(pg_temp.vis(), 0, 'an encarregado of B cannot see an occurrence of A');
select is((select count(*)::int from public.occurrence_events where occurrence_id = current_setting('p5.occ')::uuid), 0,
  'nor its history');
select is((select count(*)::int from public.notifications where occurrence_id = current_setting('p5.occ')::uuid), 0,
  'nor any notification about it');
select throws_ok($$select public.occurrence_assume(current_setting('p5.occ')::uuid)$$, 'P0002', null,
  'acting on an occurrence of another condominium answers "not found"');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000005c2');
set local role authenticated;
select is(pg_temp.vis(), 0, 'a coordinator restricted to B cannot see it either');
select throws_ok($$select public.occurrence_acknowledge(current_setting('p5.occ')::uuid)$$, 'P0002', null,
  'nor acknowledge it');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000005b4');
set local role authenticated;
select is(pg_temp.vis(), 1, 'an encarregado with TODOS sees it');
reset role;
set local role anon;
select throws_ok($$select count(*) from public.occurrences$$, '42501', null, 'anon cannot read occurrences');
select throws_ok($$select count(*) from public.notifications$$, '42501', null, 'anon cannot read notifications');
select throws_ok($$select public.occurrence_assume(current_setting('p5.occ')::uuid)$$, '42501', null,
  'anon cannot call workflow functions');
reset role;

-- ====================================================== direct bypasses ==
select pg_temp.login_as('00000000-0000-4000-8000-0000000005b1');
set local role authenticated;
select throws_ok($$update public.occurrences set supervisor_status = 'completed' where id = current_setting('p5.occ')::uuid$$,
  '42501', null, 'no client can update status columns directly');
select throws_ok($$insert into public.occurrence_events (occurrence_id, condominium_id, cycle, event_type)
  values (current_setting('p5.occ')::uuid, '55550000-0000-4000-8000-00000000000a', 1, 'observation')$$,
  '42501', null, 'no client can write history directly');
select throws_ok($$delete from public.occurrence_events where occurrence_id = current_setting('p5.occ')::uuid$$,
  '42501', null, 'no client can delete history');
select throws_ok($$insert into public.notifications (recipient_id, condominium_id, occurrence_id, event_id, type)
  select '00000000-0000-4000-8000-0000000005b1', condominium_id, occurrence_id, id, 'created'
  from public.occurrence_events where occurrence_id = current_setting('p5.occ')::uuid$$,
  '42501', null, 'no client can create notifications');
select throws_ok($$update public.notifications set read_at = now()$$, '42501', null,
  'no client can update notifications directly');
select throws_ok($$select public.push_claim_deliveries(10)$$, '42501', null, 'staff cannot read the push outbox');
select throws_ok($$select public.occurrence_verify_upload(gen_random_uuid(), auth.uid(), 10)$$, '42501', null,
  'staff cannot mark their own upload as verified');
select throws_ok($$select public.push_dispatch_secret()$$, '42501', null, 'staff cannot read the dispatch secret');
reset role;
select throws_ok($$update public.occurrence_events set note = 'x' where occurrence_id = current_setting('p5.occ')::uuid$$,
  null, null, 'history is append-only even for the database owner');
select throws_ok($$update public.occurrences set supervisor_status = 'in_execution', assigned_to = '00000000-0000-4000-8000-0000000005b1'
  where id = current_setting('p5.occ')::uuid$$, '23514', null,
  'BR-27: the database itself rejects EXECUÇÃO while the coordinator flow is NOTIFICADO');

-- ===================================================== encarregado flow ==
select pg_temp.login_as('00000000-0000-4000-8000-0000000005b1');
set local role authenticated;
select throws_ok($$select public.occurrence_start_execution(current_setting('p5.occ')::uuid)$$, '42501', null,
  'EXECUÇÃO is refused before anyone assumed (only the assignee may continue)');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000005c1');
set local role authenticated;
select throws_ok($$select public.occurrence_assume(current_setting('p5.occ')::uuid)$$, '42501', null,
  'a coordinator cannot change the encarregado flow');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000005a1');
set local role authenticated;
select throws_ok($$select public.occurrence_assume(current_setting('p5.occ')::uuid)$$, '42501', null,
  'ADM is read-only on the encarregado flow');
select throws_ok($$select public.occurrence_acknowledge(current_setting('p5.occ')::uuid)$$, '42501', null,
  'ADM is read-only on the coordinator flow');
reset role;

select pg_temp.login_as('00000000-0000-4000-8000-0000000005b1');
set local role authenticated;
select lives_ok($$select public.occurrence_assume(current_setting('p5.occ')::uuid)$$,
  'ASSUMIDO does not need CIENTE (BR-41)');
reset role;
select ok((pg_temp.occ()).supervisor_status = 'assumed' and (pg_temp.occ()).assigned_to = '00000000-0000-4000-8000-0000000005b1',
  'the encarregado who assumed is recorded');
select is(pg_temp.notified('assumed'), array['P5 Coord Todos'], 'ASSUMIDO notifies the coordinators with access');

select pg_temp.login_as('00000000-0000-4000-8000-0000000005b2');
set local role authenticated;
select throws_ok($$select public.occurrence_assume(current_setting('p5.occ')::uuid)$$, 'ZP409', null,
  'a second encarregado cannot assume an assumed occurrence');
select throws_ok($$select public.occurrence_start_execution(current_setting('p5.occ')::uuid)$$, '42501', null,
  'only the encarregado who assumed can start the execution');
select throws_ok($$select public.occurrence_add_observation(current_setting('p5.occ')::uuid, 'oi')$$, '42501', null,
  'other encarregados cannot add observations');
select is(pg_temp.vis(), 1, 'other encarregados can still view it');
reset role;

select pg_temp.login_as('00000000-0000-4000-8000-0000000005b1');
set local role authenticated;
select throws_ok($$select public.occurrence_start_execution(current_setting('p5.occ')::uuid)$$, 'ZP409',
  'coordinator acknowledgment required', 'BR-12: EXECUÇÃO requires the coordinator''s CIENTE');
select throws_ok($$select public.occurrence_acknowledge(current_setting('p5.occ')::uuid)$$, '42501', null,
  'an encarregado cannot change the coordinator flow');
reset role;

-- ===================================================== coordinator flow ==
select pg_temp.login_as('00000000-0000-4000-8000-0000000005c1');
set local role authenticated;
select throws_ok($$select public.occurrence_monitor(current_setting('p5.occ')::uuid)$$, 'ZP409', null,
  'MONITORAMENTO only after CIENTE (strict order)');
select lives_ok($$select public.occurrence_acknowledge(current_setting('p5.occ')::uuid, 'Ciente')$$, 'CIENTE');
select throws_ok($$select public.occurrence_validate(current_setting('p5.occ')::uuid)$$, 'ZP409', null,
  'CONCLUSÃO VALIDADA only after MONITORAMENTO');
select throws_ok($$select public.occurrence_complete(current_setting('p5.occ')::uuid)$$, '42501', null,
  'a coordinator cannot complete the encarregado flow');
reset role;
select is(pg_temp.notified('acknowledged'), array['P5 Sup One'],
  'CIENTE notifies the encarregado who assumed (only)');

select pg_temp.login_as('00000000-0000-4000-8000-0000000005b1');
set local role authenticated;
select throws_ok($$select public.occurrence_complete(current_setting('p5.occ')::uuid)$$, 'ZP409', null,
  'CONCLUÍDO only after EXECUÇÃO (strict order)');
select throws_ok($$select public.occurrence_create_upload(current_setting('p5.occ')::uuid, 'photo', 'image/jpeg', 'jpg', 1000)$$,
  'ZP409', null, 'evidence cannot be uploaded before EXECUÇÃO');
select lives_ok($$select public.occurrence_start_execution(current_setting('p5.occ')::uuid, 'Indo trocar')$$,
  'EXECUÇÃO after CIENTE');
reset role;
select is(pg_temp.notified('in_execution'), array['P5 Coord Todos'], 'EXECUÇÃO notifies the coordinators');

select pg_temp.login_as('00000000-0000-4000-8000-0000000005c1');
set local role authenticated;
select lives_ok($$select public.occurrence_monitor(current_setting('p5.occ')::uuid)$$, 'MONITORAMENTO');
select throws_ok($$select public.occurrence_validate(current_setting('p5.occ')::uuid)$$, 'ZP409',
  'encarregado flow is not completed', 'validation only after CONCLUÍDO');
select throws_ok($$select public.occurrence_reopen(current_setting('p5.occ')::uuid, 'x')$$, 'ZP409', null,
  'reopen only after CONCLUÍDO');
select lives_ok($$select public.occurrence_add_observation(current_setting('p5.occ')::uuid, 'Intervenção: verificar o quadro')$$,
  'a coordinator records an intervention');
select throws_ok($$select public.occurrence_create_upload(current_setting('p5.occ')::uuid, 'photo', 'image/jpeg', 'jpg', 1000)$$,
  '42501', null, 'a coordinator cannot upload encarregado evidence');
reset role;
select is((select count(*)::int from public.notifications n join public.occurrence_events e on e.id = n.event_id
           where e.occurrence_id = current_setting('p5.occ')::uuid and (e.to_status = 'monitoring' or e.event_type = 'observation')), 0,
  'MONITORAMENTO and observations notify nobody');

-- ============================================================= evidence ==
select pg_temp.login_as('00000000-0000-4000-8000-0000000005b2');
set local role authenticated;
select throws_ok($$select public.occurrence_create_upload(current_setting('p5.occ')::uuid, 'photo', 'image/jpeg', 'jpg', 1000)$$,
  '42501', null, 'another encarregado cannot upload evidence');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000005b1');
set local role authenticated;
select throws_ok($$select public.occurrence_create_upload(current_setting('p5.occ')::uuid, 'photo', 'application/pdf', 'pdf', 1000)$$,
  '23514', null, 'invalid media type is refused');
select throws_ok($$select public.occurrence_create_upload(current_setting('p5.occ')::uuid, 'photo', 'image/jpeg', 'jpg', 10485761)$$,
  '23514', null, 'a photo above 10 MB is refused');
select throws_ok($$select public.occurrence_create_upload(current_setting('p5.occ')::uuid, 'video', 'video/mp4', 'mp4', 52428801)$$,
  '23514', null, 'a video above 50 MB is refused');
select lives_ok($$select public.occurrence_create_upload(current_setting('p5.occ')::uuid, 'video', 'video/mp4', 'mp4', 52428800)$$,
  'a video of exactly 50 MB is accepted');
select set_config('p5.up1', (public.occurrence_create_upload(current_setting('p5.occ')::uuid, 'photo', 'image/jpeg', 'jpg', 2000) ->> 'upload_id'), true);
select set_config('p5.up2', (public.occurrence_create_upload(current_setting('p5.occ')::uuid, 'photo', 'image/png', 'png', 3000) ->> 'upload_id'), true);
select throws_ok($$select public.occurrence_add_observation(current_setting('p5.occ')::uuid, 'foto', array[current_setting('p5.up1')::uuid])$$,
  '23514', null, 'an upload the server has not verified cannot be attached');
reset role;
select ok((select storage_path like '55550000-0000-4000-8000-00000000000a/' || current_setting('p5.occ') || '/%'
           from private.occurrence_upload_slots where id = current_setting('p5.up1')::uuid),
  'evidence paths are <condominium>/<occurrence>/<slot> in the private bucket');
set local role service_role;
select lives_ok($$select public.occurrence_verify_upload(current_setting('p5.up1')::uuid, '00000000-0000-4000-8000-0000000005b1', 1999)$$,
  'the Edge Function records the verified size');
select throws_ok($$select public.occurrence_verify_upload(current_setting('p5.up2')::uuid, '00000000-0000-4000-8000-0000000005b2', 3000)$$,
  '23514', null, 'a slot cannot be verified for another user');
select lives_ok($$select public.occurrence_verify_upload(current_setting('p5.up2')::uuid, '00000000-0000-4000-8000-0000000005b1', 3000)$$,
  'second slot verified');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000005b1');
set local role authenticated;
select lives_ok($$select public.occurrence_add_observation(current_setting('p5.occ')::uuid, 'Lâmpada trocada no hall',
  array[current_setting('p5.up1')::uuid])$$, 'evidence is attached during EXECUÇÃO');
select throws_ok($$select public.occurrence_add_observation(current_setting('p5.occ')::uuid, 'de novo', array[current_setting('p5.up1')::uuid])$$,
  '23514', null, 'an upload is attached only once');
reset role;
select ok((select a.uploaded_by = '00000000-0000-4000-8000-0000000005b1' and a.uploaded_by_name = 'P5 Sup One'
             and a.stage = 'execution' and a.size_bytes = 1999 and a.created_at is not null
           from public.occurrence_attachments a where a.occurrence_id = current_setting('p5.occ')::uuid),
  'who uploaded each file, and when, is recorded with the server-measured size');
select pg_temp.login_as('00000000-0000-4000-8000-0000000005b3');
set local role authenticated;
select is((select count(*)::int from public.occurrence_attachments where occurrence_id = current_setting('p5.occ')::uuid), 0,
  'evidence rows are invisible outside the condominium');
reset role;
select throws_ok($$update public.occurrence_attachments set uploaded_by_name = 'x'$$, null, null, 'evidence rows are immutable');

select pg_temp.login_as('00000000-0000-4000-8000-0000000005b1');
set local role authenticated;
select lives_ok($$select public.occurrence_complete(current_setting('p5.occ')::uuid, 'Pronto', array[current_setting('p5.up2')::uuid])$$,
  'CONCLUÍDO with completion evidence');
select throws_ok($$select public.occurrence_create_upload(current_setting('p5.occ')::uuid, 'photo', 'image/jpeg', 'jpg', 1000)$$,
  'ZP409', null, 'no evidence after CONCLUÍDO');
reset role;
select is((select array_agg(stage order by stage) from public.occurrence_attachments where occurrence_id = current_setting('p5.occ')::uuid),
  array['completion', 'execution'], 'execution and completion evidence are kept apart');
select is(pg_temp.notified('completed'), array['P5 Coord Todos'], 'CONCLUÍDO notifies the coordinators');
select ok((pg_temp.occ()).closed_at is null, 'CONCLUÍDO alone does not close the occurrence (BR-13)');

-- ======================================================= closure / reopen ==
select pg_temp.login_as('00000000-0000-4000-8000-0000000005c1');
set local role authenticated;
select lives_ok($$select public.occurrence_validate(current_setting('p5.occ')::uuid, 'Conferido')$$, 'CONCLUSÃO VALIDADA');
reset role;
select ok((pg_temp.occ()).closed_at is not null, 'both final states close the occurrence (BR-13, BR-29)');
select is((select event_type from public.occurrence_events where occurrence_id = current_setting('p5.occ')::uuid order by id desc limit 1),
  'closed', 'a "closed" event is written');
select is(pg_temp.notified('closed'), array['P5 Sup One'],
  'closure notifies the encarregado who assumed and the coordinators (never the actor)');
select throws_ok($$update public.occurrences set closed_at = null where id = current_setting('p5.occ')::uuid$$, '23514', null,
  'closed ⇔ CONCLUÍDO and CONCLUSÃO VALIDADA, enforced by the database');

select set_config('p5.events_before', (select count(*)::text from public.occurrence_events where occurrence_id = current_setting('p5.occ')::uuid), true);
select pg_temp.login_as('00000000-0000-4000-8000-0000000005b1');
set local role authenticated;
select throws_ok($$select public.occurrence_reopen(current_setting('p5.occ')::uuid, 'não ficou bom')$$, '42501', null,
  'an encarregado cannot reopen');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000005a1');
set local role authenticated;
select throws_ok($$select public.occurrence_reopen(current_setting('p5.occ')::uuid, 'não ficou bom')$$, '42501', null,
  'ADM cannot reopen');
select lives_ok($$select public.occurrence_add_observation(current_setting('p5.occ')::uuid, 'ADM: acompanhando')$$,
  'ADM may add observations');
select throws_ok($$select public.occurrence_add_observation(current_setting('p5.occ')::uuid, 'x', array[gen_random_uuid()])$$,
  '42501', null, 'ADM cannot add evidence');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000005c1');
set local role authenticated;
select throws_ok($$select public.occurrence_reopen(current_setting('p5.occ')::uuid, '   ')$$, '23514', null,
  'reopen requires a reason');
select lives_ok($$select public.occurrence_reopen(current_setting('p5.occ')::uuid, 'A lâmpada voltou a falhar')$$, 'reopen');
reset role;
select ok((select supervisor_status = 'in_execution' and coordinator_status = 'monitoring' and cycle = 2
             and closed_at is null and assigned_to = '00000000-0000-4000-8000-0000000005b1' from pg_temp.occ()),
  'reopen: encarregado → EXECUÇÃO, coordinator → MONITORAMENTO, cycle 2, same assignee');
select ok((select count(*) from public.occurrence_events where occurrence_id = current_setting('p5.occ')::uuid)
          = current_setting('p5.events_before')::int + 2,
  'reopen preserves the whole history (only new events are added)');
select is((select note from public.occurrence_events where occurrence_id = current_setting('p5.occ')::uuid
           and event_type = 'reopened'), 'A lâmpada voltou a falhar', 'the reopen reason is recorded');
select is(pg_temp.notified('reopened'), array['P5 Sup One'], 'reopen notifies the assignee and the coordinators');
select is((select count(*)::int from public.occurrence_attachments where occurrence_id = current_setting('p5.occ')::uuid), 2,
  'earlier evidence is kept after reopening');

-- Reopen before validation is also allowed (once the encarregado flow is CONCLUÍDO).
select pg_temp.login_as('00000000-0000-4000-8000-0000000005b1');
set local role authenticated;
select lives_ok($$select public.occurrence_complete(current_setting('p5.occ')::uuid)$$, 'completed again');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000005c1');
set local role authenticated;
select lives_ok($$select public.occurrence_reopen(current_setting('p5.occ')::uuid, 'Ainda falha')$$,
  'reopen before validation');
reset role;
select is((pg_temp.occ()).cycle, 3, 'cycle 3');

select ok((select bool_and(actor_id is not null and actor_name is not null and created_at is not null)
           from public.occurrence_events where occurrence_id = current_setting('p5.occ')::uuid and event_type <> 'created'),
  'every staff action records actor, name and timestamp (BR-42)');
select ok((select count(*) from public.audit_log where table_name = 'occurrences' and record_id = current_setting('p5.occ')) >= 5,
  'occurrence changes are also in audit_log');

-- ======================================================== notifications ==
select is((select count(*)::int from public.notifications n
           where n.occurrence_id = current_setting('p5.occ')::uuid
           group by event_id, recipient_id having count(*) > 1 limit 1), null, 'no duplicate notifications');
select lives_ok($$select private.occurrence_notify((select id from public.occurrence_events
  where occurrence_id = current_setting('p5.occ')::uuid and event_type = 'created'), 'created',
  array['00000000-0000-4000-8000-0000000005c1'::uuid, '00000000-0000-4000-8000-0000000005c1'::uuid])$$,
  'repeating a fan-out is harmless');
select is((select count(*)::int from public.notifications where occurrence_id = current_setting('p5.occ')::uuid
           and type = 'created' and recipient_id = '00000000-0000-4000-8000-0000000005c1'), 1,
  'deduplicated per event and recipient');
select lives_ok($$select private.occurrence_notify((select id from public.occurrence_events
  where occurrence_id = current_setting('p5.occ')::uuid and event_type = 'created'), 'created',
  array['00000000-0000-4000-8000-0000000005b3'::uuid])$$, 'fan-out to someone without access');
select is((select count(*)::int from public.notifications where occurrence_id = current_setting('p5.occ')::uuid
           and recipient_id = '00000000-0000-4000-8000-0000000005b3'), 0,
  'the fan-out never notifies someone without access to the condominium');

select pg_temp.login_as('00000000-0000-4000-8000-0000000005b1');
set local role authenticated;
select ok((select bool_and(recipient_id = auth.uid()) from public.notifications), 'staff read only their own notifications');
select ok((select unread > 0 from public.occurrence_condominium_summary() where name = 'P5 Condo A'),
  'condominium cards show the unread count');
select is((select count(*)::int from public.occurrence_condominium_summary() where name = 'P5 Condo B'), 0,
  'cards list only accessible condominiums');
select ok(public.notifications_mark_read(null, current_setting('p5.occ')::uuid) > 0, 'opening an occurrence marks its notifications read');
select is((select count(*)::int from public.notifications where occurrence_id = current_setting('p5.occ')::uuid and read_at is null), 0,
  'none left unread for this user');
reset role;
select ok((select count(*) from public.notifications where occurrence_id = current_setting('p5.occ')::uuid
           and recipient_id = '00000000-0000-4000-8000-0000000005c1' and read_at is null) > 0,
  'marking read never touches other users'' notifications');

-- Losing access hides earlier notifications.
delete from public.user_condominiums where user_id = '00000000-0000-4000-8000-0000000005b2'
  and condominium_id = '55550000-0000-4000-8000-00000000000a';
insert into public.user_condominiums (user_id, condominium_id) values
  ('00000000-0000-4000-8000-0000000005b2', '55550000-0000-4000-8000-00000000000b');
select pg_temp.login_as('00000000-0000-4000-8000-0000000005b2');
set local role authenticated;
select is((select count(*)::int from public.notifications where occurrence_id = current_setting('p5.occ')::uuid), 0,
  'after losing access to the condominium, its notifications are no longer readable');
select is(pg_temp.vis(), 0, 'nor the occurrence');
reset role;

-- ============================================================ push ==
select pg_temp.login_as('00000000-0000-4000-8000-0000000005c1');
set local role authenticated;
select lives_ok($$select public.push_subscribe('https://push.example.test/ep-c1', 'BPk3r1sA2tqmOJ5Cv8Wq0Vh9eNTbLr0Mg3Kq7xTY3fs', 'authsecret12', 'test')$$,
  'a user stores their push subscription');
select throws_ok($$select p256dh from public.push_subscriptions$$, '42501', null,
  'subscription keys are not readable through the API');
select is((select count(*)::int from public.push_subscriptions), 1, 'users see only their own subscriptions');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000005b1');
set local role authenticated;
select is((select count(*)::int from public.push_subscriptions), 0, 'and never someone else''s');
select lives_ok($$select public.push_subscribe('https://push.example.test/ep-s1', 'BPk3r1sA2tqmOJ5Cv8Wq0Vh9eNTbLr0Mg3Kq7xTY3fs', 'authsecret12')$$,
  's1 subscribes');
select throws_ok($$select public.occurrence_start_execution(current_setting('p5.occ')::uuid)$$, 'ZP409', null,
  'a transition from the wrong state is refused');
select lives_ok($$select public.occurrence_complete(current_setting('p5.occ')::uuid)$$, 'completed (third cycle)');
reset role;
select is((select count(*)::int from private.push_deliveries d join public.notifications n on n.id = d.notification_id
           where n.occurrence_id = current_setting('p5.occ')::uuid and n.type = 'completed' and d.status = 'queued'), 1,
  'each notification queues one push delivery per active subscription of the recipient');
select is((select count(*)::int from private.push_deliveries d join public.push_subscriptions s on s.id = d.subscription_id
           where s.endpoint = 'https://push.example.test/ep-s1'), 0, 'the actor gets no push about their own action');
select set_config('p5.delivery', (select d.id::text from private.push_deliveries d join public.push_subscriptions s
  on s.id = d.subscription_id where s.endpoint = 'https://push.example.test/ep-c1' order by d.id desc limit 1), true);
set local role service_role;
select ok((select type = 'completed' and protocol ~ '^ZP-' and locale = 'pt-BR' and endpoint = 'https://push.example.test/ep-c1'
           from public.push_claim_deliveries(100) where endpoint = 'https://push.example.test/ep-c1' limit 1),
  'the dispatcher claims due deliveries with a minimal payload');
select is((select count(*)::int from public.push_claim_deliveries(10)), 0, 'claimed deliveries are not handed out twice');
select lives_ok($$select public.push_report_delivery(current_setting('p5.delivery')::bigint, false, 410, 'Gone')$$,
  'a 410 from the push service is reported');
reset role;
select ok((select revoked_at is not null from public.push_subscriptions where endpoint = 'https://push.example.test/ep-c1'),
  '404/410 revokes the subscription');
select is((select status || ':' || attempts || ':' || last_status from private.push_deliveries d join public.push_subscriptions s
           on s.id = d.subscription_id where s.endpoint = 'https://push.example.test/ep-c1' order by d.id desc limit 1),
  'expired:1:410', 'delivery attempts and failures are recorded');

-- A temporary failure is retried with backoff.
select pg_temp.login_as('00000000-0000-4000-8000-0000000005c1');
set local role authenticated;
select lives_ok($$select public.push_subscribe('https://push.example.test/ep-c1', 'BPk3r1sA2tqmOJ5Cv8Wq0Vh9eNTbLr0Mg3Kq7xTY3fs', 'authsecret12')$$,
  'subscribing again re-activates the endpoint');
select lives_ok($$select public.occurrence_reopen(current_setting('p5.occ')::uuid, 'Retry test')$$, 'reopen again');
reset role;
set local role service_role;
select lives_ok($$select public.push_report_delivery(d.delivery_id, false, 503, 'Unavailable') from public.push_claim_deliveries(10) d$$,
  'a 503 is reported');
reset role;
select ok((select status = 'queued' and next_attempt_at > now() and last_error = 'Unavailable'
           from private.push_deliveries order by id desc limit 1), 'temporary failures are queued again with backoff');

-- ================================================ blocked / revoked accounts ==
update public.profiles set suspended_at = now(), suspension_reason = 'test' where id = '00000000-0000-4000-8000-0000000005b1';
select ok((select bool_and(revoked_at is not null) from public.push_subscriptions where user_id = '00000000-0000-4000-8000-0000000005b1'),
  'blocking a user revokes their push subscriptions');
select pg_temp.login_as('00000000-0000-4000-8000-0000000005b1');
set local role authenticated;
select throws_ok($$select public.occurrence_complete(current_setting('p5.occ')::uuid)$$, '42501', null,
  'a blocked user cannot act');
select is(pg_temp.vis(), 0, 'nor read occurrences');
reset role;
update public.profiles set is_active = false, deactivated_at = now() where id = '00000000-0000-4000-8000-0000000005b2';
set local role service_role;
select lives_ok($$select public.public_form_submit(current_setting('p5.tok_b'), 'improvement_suggestion', null, '55550000-0000-4000-8000-0000000000f5', null)$$,
  'new manifestation in B');
reset role;
select is((select array_agg(p.full_name order by p.full_name) from public.notifications n
           join public.occurrences o on o.id = n.occurrence_id join public.manifestations m on m.id = o.manifestation_id
           join public.profiles p on p.id = n.recipient_id
           where p.full_name like 'P5 %' and m.submission_key = '55550000-0000-4000-8000-0000000000f5'),
  array['P5 Admin', 'P5 Coord B', 'P5 Coord Todos', 'P5 Sup B', 'P5 Sup Todos'],
  'deactivated users receive no new notifications (s2, now assigned to B, is left out)');
select pg_temp.login_as('00000000-0000-4000-8000-0000000005b2');
set local role authenticated;
select throws_ok($$select public.notifications_mark_read()$$, '42501', null, 'a deactivated user cannot use notifications');
reset role;
-- Revoked session (signed out / revoked by ADM): the JWT stops working immediately.
select pg_temp.login_as('00000000-0000-4000-8000-0000000005c1');
delete from auth.sessions where user_id = '00000000-0000-4000-8000-0000000005c1';
set local role authenticated;
select throws_ok($$select public.occurrence_monitor(current_setting('p5.occ')::uuid)$$, '42501', null,
  'a revoked session cannot act');
select is(pg_temp.vis(), 0, 'nor read');
reset role;

-- ==================================================== TODOS, future condos ==
insert into public.condominiums (id, name) values ('55550000-0000-4000-8000-00000000000d', 'P5 Condo D (new)');
insert into public.environments (condominium_id, name, level_id) values ('55550000-0000-4000-8000-00000000000d', 'Hall D', (select id from public.condominium_levels where condominium_id = '55550000-0000-4000-8000-00000000000d' and kind = 'ground'));
insert into public.qr_codes (environment_id, label)
  select id, 'P5 Hall D' from public.environments where name = 'Hall D';
set local role service_role;
select lives_ok($$select public.public_form_submit((select public_token from public.qr_codes where label = 'P5 Hall D'),
  'cleaning_reinforcement', null, '55550000-0000-4000-8000-0000000000f4', null)$$, 'manifestation in a condominium created later');
reset role;
select set_config('p5.occ', (select o.id::text from public.occurrences o join public.manifestations m on m.id = o.manifestation_id
  where m.submission_key = '55550000-0000-4000-8000-0000000000f4'), true);
select is(pg_temp.notified('created'), array['P5 Admin', 'P5 Coord Todos', 'P5 Sup Todos'],
  'TODOS: users with all condominiums are notified about a condominium created afterwards');
select pg_temp.login_as('00000000-0000-4000-8000-0000000005b4');
set local role authenticated;
select is(pg_temp.vis(), 1, 'TODOS: the encarregado sees it');
select lives_ok($$select public.occurrence_assume(current_setting('p5.occ')::uuid)$$, 'TODOS: and can assume it');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000005c2');
set local role authenticated;
select is(pg_temp.vis(), 0, 'individual scope: a restricted coordinator does not see it');
reset role;

-- ============================================================== storage ==
select ok((select not public from storage.buckets where id = 'occurrence-evidence'), 'the evidence bucket is private');
select ok((select not public from storage.buckets where id = 'manifestation-attachments'), 'the resident bucket stays private');
select is((select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects'
           and (qual like '%occurrence-evidence%' or qual like '%manifestation-attachments%')), 0,
  'no storage policy opens either bucket (downloads only through signed URLs issued after a permission check)');

-- ============================================================ public form ==
set local role service_role;
select ok(not (public.public_form_resolve(current_setting('p5.tok_a')) ? 'guidance'),
  'the public form no longer receives contextual guidance');
reset role;

select * from finish();
rollback;
