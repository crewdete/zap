-- =============================================================================
-- Zap Pro Connect — migration 20261217100000 (1.4.0): floor numbering (BR-108),
-- Elogios e Sugestões (BR-109), feedback notifications (BR-110), ADM-only system logs (BR-111).
-- Everything runs in one transaction that is rolled back.
-- =============================================================================
begin;
select no_plan();

-- a1 admin · c1 coordinator TODOS · c2 coordinator of A · s1 encarregado of A · s3 encarregado of B
insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-000000000fa1', 'f-a1@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000fc1', 'f-c1@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000fc2', 'f-c2@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000fb1', 'f-s1@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000fb3', 'f-s3@test.local', 'authenticated', 'authenticated');
insert into public.condominiums (id, name) values
  ('88880000-0000-4000-8000-00000000000a', 'F Condo A'),
  ('88880000-0000-4000-8000-00000000000b', 'F Condo B');
insert into public.profiles (id, full_name, username, role) values
  ('00000000-0000-4000-8000-000000000fa1', 'F Admin', 'f-a1', 'admin'),
  ('00000000-0000-4000-8000-000000000fc1', 'F Coord Todos', 'f-c1', 'coordinator');
insert into public.profiles (id, full_name, username, role, condominium_scope) values
  ('00000000-0000-4000-8000-000000000fc2', 'F Coord A', 'f-c2', 'coordinator', 'assigned'),
  ('00000000-0000-4000-8000-000000000fb1', 'F Sup A', 'f-s1', 'supervisor', 'assigned'),
  ('00000000-0000-4000-8000-000000000fb3', 'F Sup B', 'f-s3', 'supervisor', 'assigned');
insert into public.user_condominiums (user_id, condominium_id) values
  ('00000000-0000-4000-8000-000000000fc2', '88880000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-000000000fb1', '88880000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-000000000fb3', '88880000-0000-4000-8000-00000000000b');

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
create function pg_temp.submit(p_condo uuid, p_cat text, p_obs text) returns uuid language plpgsql security definer as $$
declare v_tok text; v_key uuid := gen_random_uuid();
begin
  select q.public_token into v_tok from public.qr_codes q join public.environments e on e.id = q.environment_id
   where e.condominium_id = p_condo and q.is_active order by e.name limit 1;
  perform public.public_form_submit(v_tok, p_cat, p_obs, v_key, null);
  return (select m.id from public.manifestations m where m.submission_key = v_key);
end;
$$;
-- Labels top → bottom (leisure last).
create function pg_temp.stack(p uuid) returns text[] language sql as $$
  select array_agg(case kind when 'ground' then 'ground' when 'leisure' then 'leisure:' || name
                             else kind || ':' || number end
                   order by (kind = 'leisure'), position desc, sort_order)
  from public.condominium_level_labels where condominium_id = p;
$$;
create function pg_temp.lid(p uuid, lbl text) returns uuid language sql as $$
  select id from public.condominium_level_labels
  where condominium_id = p
    and case kind when 'ground' then 'ground' when 'leisure' then 'leisure:' || name
                  else kind || ':' || number end = lbl;
$$;
create function pg_temp.env(p uuid, lbl text) returns text language sql as $$
  select e.name from public.environments e where e.level_id = pg_temp.lid(p, lbl) and e.is_default and e.is_active;
$$;
create function pg_temp.dash(p_cat public.manifestation_category default null, p_status text default null) returns jsonb
language sql as $$
  select public.dashboard_summary(now() - interval '1 hour', now() + interval '1 hour',
    '88880000-0000-4000-8000-00000000000a', null, p_cat, null, null, p_status, 'UTC');
$$;
grant execute on function pg_temp.stack(uuid), pg_temp.lid(uuid, text), pg_temp.env(uuid, text) to authenticated;
create temp table t (k text primary key, v uuid);
grant all on t to authenticated, service_role;

-- ===================================================================== 1. numbering ==
select pg_temp.login_as('00000000-0000-4000-8000-000000000fa1');
set local role authenticated;
-- Production-like: a garage section above TÉRREO, three floors above it.
insert into t values ('n1', public.admin_create_condominium('F Num 1', null,
  '[{"kind":"floor"},{"kind":"floor"},{"kind":"floor"},{"kind":"garage"},{"kind":"ground"},{"kind":"leisure","name":"Piscina"}]'::jsonb,
  array['floor','garage','ground','leisure']));
select is(pg_temp.stack((select v from t where k = 'n1')),
  array['floor:3','floor:2','floor:1','garage:1','ground','leisure:Piscina'],
  'test 1: floors above TÉRREO start at 1 even with a garage between them and TÉRREO');
-- Several garages below, several floors above.
insert into t values ('n2', public.admin_create_condominium('F Num 2', null,
  '[{"kind":"floor"},{"kind":"floor"},{"kind":"ground"},{"kind":"garage"},{"kind":"garage"},{"kind":"garage"}]'::jsonb,
  array['floor','ground','garage','leisure']));
select is(pg_temp.stack((select v from t where k = 'n2')),
  array['floor:2','floor:1','ground','garage:-1','garage:-2','garage:-3'],
  'test 2: several garages below TÉRREO are GARAGEM -1, -2, -3; floors 1, 2 above');
select is(array[pg_temp.env((select v from t where k = 'n2'), 'floor:1'), pg_temp.env((select v from t where k = 'n2'), 'garage:-3')],
  array['Andar 1', 'Estacionamento G3'], 'test 3: default environment names follow the numbers');
-- Garages above with floors above them (garages first, then floors, then TÉRREO).
insert into t values ('n3', public.admin_create_condominium('F Num 3', null,
  '[{"kind":"garage"},{"kind":"garage"},{"kind":"floor"},{"kind":"floor"},{"kind":"ground"}]'::jsonb,
  array['garage','floor','ground','leisure']));
select is(pg_temp.stack((select v from t where k = 'n3')),
  array['garage:2','garage:1','floor:2','floor:1','ground'],
  'test 4: garages and floors are numbered separately (no garage takes a floor number)');

-- Custom name kept, then the floors move below TÉRREO (SUBSOLO) and back.
update public.environments set name = 'Sala de reuniões'
 where id = (select e.id from public.environments e where e.level_id = pg_temp.lid((select v from t where k = 'n2'), 'floor:2') and e.is_default);
insert into t values
  ('n2f2', pg_temp.lid((select v from t where k = 'n2'), 'floor:2')),
  ('n2f1', pg_temp.lid((select v from t where k = 'n2'), 'floor:1')),
  ('n2g1', pg_temp.lid((select v from t where k = 'n2'), 'garage:-1')),
  ('n2g2', pg_temp.lid((select v from t where k = 'n2'), 'garage:-2')),
  ('n2g3', pg_temp.lid((select v from t where k = 'n2'), 'garage:-3'));
select ok(public.admin_save_condominium_layout((select v from t where k = 'n2'),
  format('[{"kind":"ground"},{"id":"%s","kind":"garage"},{"id":"%s","kind":"garage"},{"id":"%s","kind":"garage"},{"id":"%s","kind":"floor"},{"id":"%s","kind":"floor"}]',
         (select v from t where k = 'n2g1'), (select v from t where k = 'n2g2'), (select v from t where k = 'n2g3'),
         (select v from t where k = 'n2f2'), (select v from t where k = 'n2f1'))::jsonb,
  array['ground','garage','floor','leisure'], 1) = 2, 'floors moved below TÉRREO (save layout)');
select is(pg_temp.stack((select v from t where k = 'n2')),
  array['ground','garage:-1','garage:-2','garage:-3','floor:-1','floor:-2'],
  'test 5: floors moved below TÉRREO are numbered -1, -2 (1º/2º SUBSOLO); garages unchanged');
select is((select array_agg(e.name order by e.name) from public.environments e
            where e.level_id in ((select v from t where k = 'n2f1'), (select v from t where k = 'n2f2')) and e.is_default),
  array['Sala de reuniões', 'Subsolo 2'],
  'test 6: auto-named defaults become Subsolo N; the custom name is preserved');
select ok(public.admin_save_condominium_layout((select v from t where k = 'n2'),
  format('[{"id":"%s","kind":"floor"},{"id":"%s","kind":"floor"},{"kind":"ground"},{"id":"%s","kind":"garage"},{"id":"%s","kind":"garage"},{"id":"%s","kind":"garage"}]',
         (select v from t where k = 'n2f2'), (select v from t where k = 'n2f1'),
         (select v from t where k = 'n2g1'), (select v from t where k = 'n2g2'), (select v from t where k = 'n2g3'))::jsonb,
  array['floor','ground','garage','leisure'], 2) = 3, 'floors moved back above TÉRREO');
select is(pg_temp.stack((select v from t where k = 'n2')),
  array['floor:2','floor:1','ground','garage:-1','garage:-2','garage:-3'], 'numbers follow the move back');
select is(pg_temp.env((select v from t where k = 'n2'), 'floor:1'), 'Andar 1', 'auto-named default follows the move back');
select is((select kind::text from public.condominium_levels where id = (select v from t where k = 'n2g1')), 'garage',
  'the category never changes when a level moves');
reset role;

-- ============================================================== 2. elogios e sugestões ==
select set_config('f.occ_before', (select count(*) from public.occurrences)::text, true);
insert into t values
  ('cA', pg_temp.submit('88880000-0000-4000-8000-00000000000a', 'compliment', 'Equipe excelente')),
  ('sA', pg_temp.submit('88880000-0000-4000-8000-00000000000a', 'improvement_suggestion', 'Instalar bicicletário')),
  ('sB', pg_temp.submit('88880000-0000-4000-8000-00000000000b', 'improvement_suggestion', 'Mais bancos')),
  ('rA', pg_temp.submit('88880000-0000-4000-8000-00000000000a', 'caretaking_attention', 'Lâmpada'));

select is((select count(*)::int from public.occurrences where manifestation_id in (select v from t where k in ('cA','sA','sB'))), 0,
  'test 15: compliments and suggestions never become occurrences (no status, assignment or workflow)');
select is((select count(*)::int from public.occurrences) - current_setting('f.occ_before')::int, 1,
  'an ordinary manifestation still becomes exactly one occurrence');
select throws_ok($$insert into public.occurrences (manifestation_id, condominium_id, environment_id, protocol, category)
  select m.id, m.condominium_id, m.environment_id, m.protocol, m.category from public.manifestations m
   where m.id = (select v from t where k = 'sA')$$, '23514', null,
  'test 16: the database refuses a suggestion occurrence on any path');
select is((select reloptions from pg_class where oid = 'public.feedback'::regclass), array['security_invoker=true'],
  'feedback view runs with the caller''s rights');
select is((select count(*)::int from information_schema.role_table_grants
            where table_schema = 'public' and table_name = 'feedback' and grantee = 'authenticated'
              and privilege_type <> 'SELECT'), 0, 'feedback: SELECT is the only grant');
select ok(not has_table_privilege('anon', 'public.feedback', 'select'), 'anonymous visitors cannot read feedback');

select pg_temp.login_as('00000000-0000-4000-8000-000000000fa1');
set local role authenticated;
select is((select array_agg(kind || ':' || observation order by kind) from public.feedback
            where condominium_id = '88880000-0000-4000-8000-00000000000a'),
  array['compliment:Equipe excelente', 'suggestion:Instalar bicicletário'], 'test 17: ADM reads both kinds, each identified');
select throws_ok($$update public.feedback set observation = 'x'$$, '55000', null, 'test 18: read-only view');
select throws_ok($$update public.manifestations set observation = 'x' where id = (select v from t where k = 'sA')$$,
  '42501', null, 'test 18: the suggestion itself cannot be edited');
select throws_ok($$delete from public.manifestations where id = (select v from t where k = 'sA')$$,
  '42501', null, 'test 18: nor deleted');
reset role;

select pg_temp.login_as('00000000-0000-4000-8000-000000000fc2');
set local role authenticated;
select is((select count(*)::int from public.feedback where condominium_id in
            ('88880000-0000-4000-8000-00000000000a', '88880000-0000-4000-8000-00000000000b')), 2,
  'test 19: coordinator of A reads the feedback of A only');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-000000000fb3');
set local role authenticated;
select is((select array_agg(observation) from public.feedback where condominium_id in
            ('88880000-0000-4000-8000-00000000000a', '88880000-0000-4000-8000-00000000000b')), array['Mais bancos'],
  'test 20: encarregado of B reads only the suggestion of B (isolation)');
select is((select count(*)::int from public.feedback_condominium_summary()
            where condominium_id = '88880000-0000-4000-8000-00000000000a'), 0,
  'feedback condominium summary lists only accessible condominiums');
reset role;

-- ==================================================================== 3. notifications ==
select is((select array_agg(p.full_name order by p.full_name) from public.notifications n
            join public.profiles p on p.id = n.recipient_id
           where n.manifestation_id = (select v from t where k = 'sA') and p.full_name like 'F %'),
  array['F Admin', 'F Coord A', 'F Coord Todos', 'F Sup A'],
  'test 24: a suggestion of A notifies ADM, Coordenadores and Encarregados with access to A');
select is((select array_agg(p.full_name order by p.full_name) from public.notifications n
            join public.profiles p on p.id = n.recipient_id
           where n.manifestation_id = (select v from t where k = 'cA') and p.full_name like 'F %'),
  array['F Admin', 'F Coord A', 'F Coord Todos', 'F Sup A'], 'test 25: a compliment notifies the same three roles');
select is((select count(*)::int from public.notifications n where n.manifestation_id = (select v from t where k = 'sB')
            and n.recipient_id in ('00000000-0000-4000-8000-000000000fb1', '00000000-0000-4000-8000-000000000fc2')), 0,
  'test 26: no notification for users without access to the condominium');
select is((select array_agg(distinct type) from public.notifications where manifestation_id in (select v from t where k in ('cA','sA'))),
  array['feedback'], 'feedback notifications carry no occurrence status');
select is((select count(*)::int from public.notifications where manifestation_id is not null and (occurrence_id is not null or event_id is not null)),
  0, 'a feedback notification never points to an occurrence');
select private.feedback_notify(m) from public.manifestations m where m.id = (select v from t where k = 'sA');
select is((select count(*)::int from public.notifications where manifestation_id = (select v from t where k = 'sA')
            and recipient_id::text like '00000000-0000-4000-8000-000000000f%'), 4, 'test 27: no duplicate notifications');
select throws_ok($$insert into public.notifications (recipient_id, condominium_id, type)
  values ('00000000-0000-4000-8000-000000000fa1', '88880000-0000-4000-8000-00000000000a', 'feedback')$$, '23514', null,
  'a feedback notification must name its manifestation');

select pg_temp.login_as('00000000-0000-4000-8000-000000000fb1');
set local role authenticated;
select is((select unread from public.feedback_condominium_summary() where condominium_id = '88880000-0000-4000-8000-00000000000a'), 2,
  'test 28: encarregado of A has 2 unread feedback items on the condominium card');
select is((select unread from public.occurrence_condominium_summary() where condominium_id = '88880000-0000-4000-8000-00000000000a'), 1,
  'test 29: the occurrences card counts only the occurrence notification');
select is((select array_agg(unread order by kind) from public.feedback where condominium_id = '88880000-0000-4000-8000-00000000000a'),
  array[true, true], 'test 30: unread items are flagged (orange highlight)');
select is(public.notifications_mark_read(p_manifestation_id => (select v from t where k = 'sA')), 1,
  'test 31: opening a suggestion marks it read for this user');
select is((select array_agg(kind || ':' || unread order by kind) from public.feedback where condominium_id = '88880000-0000-4000-8000-00000000000a'),
  array['compliment:true', 'suggestion:false'], 'only that item is read');
select is(public.notifications_mark_read(p_manifestation_id => (select v from t where k = 'sB')), 0,
  'no access, nothing marked');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-000000000fc2');
set local role authenticated;
select is((select unread from public.feedback where id = (select v from t where k = 'sA')), true,
  'test 32: read state is per user (still unread for the coordinator)');
select is((select count(*)::int from public.notifications where manifestation_id = (select v from t where k = 'sA')), 1,
  'a user reads only their own notifications');
reset role;

-- Push: feedback deliveries are claimed with the manifestation id and protocol.
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_secret)
values ('00000000-0000-4000-8000-000000000fc2', 'https://push.example.test/f', repeat('k', 40), repeat('a', 16));
insert into t values ('sA2', pg_temp.submit('88880000-0000-4000-8000-00000000000a', 'improvement_suggestion', 'Outra'));
set local role service_role;
select is((select type || '|' || (occurrence_id = (select v from t where k = 'sA2'))::text || '|' ||
                  (protocol = (select protocol from public.manifestations where id = (select v from t where k = 'sA2')))::text
             from public.push_claim_deliveries(200) where endpoint = 'https://push.example.test/f'),
  'feedback|true|true', 'test 33: push delivery for feedback (target and protocol of the manifestation)');
reset role;

-- ======================================================================= dashboard ==
select pg_temp.login_as('00000000-0000-4000-8000-000000000fa1');
set local role authenticated;
select is((select x - 'category' from jsonb_array_elements(pg_temp.dash()->'by_category') x where x->>'category' = 'improvement_suggestion'),
  '{"total": 2, "open": 0, "closed": 0}'::jsonb, 'dashboard: suggestions counted, never open or closed');
select is((pg_temp.dash()->'totals'->>'open')::int, 1, 'dashboard: open counts only the occurrence');
select is((pg_temp.dash()->'totals'->>'manifestations')::int, 4, 'dashboard: received includes compliments and suggestions');
select is((pg_temp.dash('improvement_suggestion', 'open')->'totals'->>'manifestations')::int, 0,
  'dashboard: status filters exclude suggestions');
reset role;

-- ========================================================================= 4. logs ==
select is((select count(*)::int from public.system_logs where subject_id = (select v from t where k = 'sA')
            and event = 'suggestion_received' and condominium_name = 'F Condo A' and protocol is not null
            and environment_name is not null), 1, 'test 39: a received suggestion is logged with condominium, place and protocol');
select is((select count(*)::int from public.system_logs where subject_id = (select v from t where k = 'cA') and event = 'compliment_received'), 1,
  'a received compliment is logged');
select is((select count(*)::int from public.system_logs s join public.occurrences o on o.id = s.occurrence_id
            where o.manifestation_id = (select v from t where k = 'rA') and s.event = 'occurrence_received'), 1,
  'a received occurrence is logged with its occurrence id');

select pg_temp.login_as('00000000-0000-4000-8000-000000000fb1');
set local role authenticated;
select public.occurrence_assume((select id from public.occurrences where manifestation_id = (select v from t where k = 'rA')));
select throws_ok($$select * from public.admin_system_logs()$$, '42501', null, 'test 40: encarregado cannot read logs');
select is((select count(*)::int from public.system_logs), 0, 'encarregado: direct table read returns nothing');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-000000000fc1');
set local role authenticated;
select throws_ok($$select * from public.admin_system_logs()$$, '42501', null, 'test 41: coordinator cannot read logs');
select is((select count(*)::int from public.system_logs), 0, 'coordinator: direct table read returns nothing');
reset role;

select pg_temp.login_as('00000000-0000-4000-8000-000000000fa1');
set local role authenticated;
select public.occurrence_force_complete((select id from public.occurrences where manifestation_id = (select v from t where k = 'rA')), 'Duplicada');
select is((select array_agg(event order by id) from public.admin_system_logs(null, 500) s
            where s.occurrence_id = (select id from public.occurrences where manifestation_id = (select v from t where k = 'rA'))
              and s.category = 'occurrence'),
  array['occurrence_assigned', 'occurrence_force_concluded'],
  'test 42: assignment and forced conclusion logged once each (no duplicate "concluded")');
select is((select actor_name || '|' || subject_name || '|' || protocol from public.system_logs
            where event = 'occurrence_assigned'
              and occurrence_id = (select id from public.occurrences where manifestation_id = (select v from t where k = 'rA'))),
  'F Sup A|F Sup A|' || (select protocol from public.manifestations where id = (select v from t where k = 'rA')),
  'the assignment entry names the responsible user and the protocol');
select is((select details->>'note' from public.system_logs where event = 'occurrence_force_concluded'
            and occurrence_id = (select id from public.occurrences where manifestation_id = (select v from t where k = 'rA'))),
  'Duplicada', 'the forced conclusion keeps its justification');
select throws_ok($$insert into public.system_logs (category, event) values ('account', 'fake_event')$$, '42501', null,
  'test 43: ADM cannot write logs');
select throws_ok($$update public.system_logs set event = 'x'$$, '42501', null, 'ADM cannot rewrite logs');
select throws_ok($$delete from public.system_logs$$, '42501', null, 'ADM cannot delete logs');
reset role;
select throws_ok($$update public.system_logs set event = 'tampered'$$, '42501', 'system logs are append-only',
  'even the database owner cannot rewrite a log entry');
select throws_ok($$delete from public.system_logs$$, '42501', 'system logs are append-only', 'nor delete one');
select throws_ok($$truncate public.system_logs$$, '42501', 'system logs are append-only', 'nor truncate the table');
select ok(not has_table_privilege('anon', 'public.system_logs', 'select'), 'anonymous visitors cannot read logs');

-- Accounts and condominiums: lifecycle, deletion keeps the entries and the names.
select pg_temp.login_as('00000000-0000-4000-8000-000000000fa1');
update public.profiles set is_active = false, deactivated_at = now() where id = '00000000-0000-4000-8000-000000000fb3';
select is((select count(*)::int from public.system_logs where event = 'account_deactivated'
            and subject_id = '00000000-0000-4000-8000-000000000fb3' and subject_name = 'F Sup B'), 1,
  'account deactivation is logged');
set local role authenticated;
select public.admin_delete_staff('00000000-0000-4000-8000-000000000fb3', 'F Sup B');
select public.admin_delete_condominium('88880000-0000-4000-8000-00000000000b', 'F Condo B');
reset role;
select is((select subject_name || '|' || actor_name from public.system_logs where event = 'account_deleted'
            and subject_id = '00000000-0000-4000-8000-000000000fb3'), 'F Sup B|F Admin',
  'test 44: a deleted account is logged with its name and the responsible ADM');
select is((select subject_name || '|' || condominium_name from public.system_logs where event = 'condominium_deleted'
            and subject_id = '88880000-0000-4000-8000-00000000000b'), 'F Condo B|F Condo B',
  'a deleted condominium is logged with its name');
select is((select count(*)::int from public.system_logs where subject_id = (select v from t where k = 'sB')
            and condominium_name = 'F Condo B'), 1, 'earlier entries of a deleted condominium are kept');
select is((select count(*)::int from public.system_logs where subject_id = '00000000-0000-4000-8000-000000000fb3'
            and event = 'account_deactivated'), 1, 'earlier entries of a deleted account are kept');
select ok((select count(*) from public.audit_log where table_name = 'profiles' and action = 'delete'
            and record_id = '00000000-0000-4000-8000-000000000fb3') = 1, 'the audit log still records the deletion');
select is((select count(*)::int from public.system_logs where event = 'qr_created'
            and condominium_name = 'F Num 1' and environment_name is not null), 6,
  'QR Codes created with the structure are logged (one per level)');
select is((select count(*)::int from public.system_logs where event = 'qr_created'
            and condominium_name = 'F Num 1' and environment_name is null and subject_name = 'F Num 1'), 1,
  'the condominium Master QR Code is logged once, named after the condominium');
select is((select count(*)::int from public.system_logs where event = 'structure_changed'
            and condominium_name = 'F Num 2'), 2, 'structure saves are logged');

select * from finish();
rollback;
