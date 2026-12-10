-- =============================================================================
-- Zap Pro Connect — Phase 06 database tests (pgTAP)
-- Supervision dashboard: access (ADM, TODOS coordinators only), every filter,
-- totals, time metrics computed from history timestamps, empty periods, input
-- validation, suspended users; retirement of environment guidance.
-- Data is placed in March 2025 so that other local data cannot affect totals.
-- Everything runs in one transaction that is rolled back.
-- =============================================================================
begin;
select no_plan();

-- ---------------------------------------------------------------- fixtures --
-- a1 admin · c1 coordinator TODOS · c2 coordinator only A · s1 encarregado A ·
-- s3 encarregado B · s4 encarregado TODOS
insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-0000000006a1', 'p6-adm@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000006c1', 'p6-c1@test.local',  'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000006c2', 'p6-c2@test.local',  'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000006b1', 'p6-s1@test.local',  'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000006b3', 'p6-s3@test.local',  'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000006b4', 'p6-s4@test.local',  'authenticated', 'authenticated');

insert into public.condominiums (id, name) values
  ('66660000-0000-4000-8000-00000000000a', 'P6 Condo A'),
  ('66660000-0000-4000-8000-00000000000b', 'P6 Condo B');

insert into public.profiles (id, full_name, email, role) values
  ('00000000-0000-4000-8000-0000000006a1', 'P6 Admin', 'p6-adm@test.local', 'admin'),
  ('00000000-0000-4000-8000-0000000006c1', 'P6 Coord Todos', 'p6-c1@test.local', 'coordinator');
insert into public.profiles (id, full_name, email, role, condominium_scope) values
  ('00000000-0000-4000-8000-0000000006c2', 'P6 Coord A', 'p6-c2@test.local', 'coordinator', 'assigned'),
  ('00000000-0000-4000-8000-0000000006b1', 'P6 Sup A',   'p6-s1@test.local', 'supervisor', 'assigned'),
  ('00000000-0000-4000-8000-0000000006b3', 'P6 Sup B',   'p6-s3@test.local', 'supervisor', 'assigned'),
  ('00000000-0000-4000-8000-0000000006b4', 'P6 Sup Todos', 'p6-s4@test.local', 'supervisor', 'all');
insert into public.user_condominiums (user_id, condominium_id) values
  ('00000000-0000-4000-8000-0000000006c2', '66660000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-0000000006b1', '66660000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-0000000006b3', '66660000-0000-4000-8000-00000000000b');

insert into public.environments (condominium_id, name, resident_guidance, level_id) values
  ('66660000-0000-4000-8000-00000000000a', 'P6 Hall A', 'texto antigo de orientação', (select id from public.condominium_levels where condominium_id = '66660000-0000-4000-8000-00000000000a' and kind = 'ground')),
  ('66660000-0000-4000-8000-00000000000a', 'P6 Elevador A', null, (select id from public.condominium_levels where condominium_id = '66660000-0000-4000-8000-00000000000a' and kind = 'ground')),
  ('66660000-0000-4000-8000-00000000000b', 'P6 Hall B', null, (select id from public.condominium_levels where condominium_id = '66660000-0000-4000-8000-00000000000b' and kind = 'ground'));
insert into public.qr_codes (environment_id, label)
  select id, name from public.environments where name like 'P6 %';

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
create function pg_temp.tok(env text) returns text language sql as $$
  select q.public_token from public.qr_codes q where q.label = env;
$$;
create function pg_temp.occ(k text) returns uuid language sql as $$
  select o.id from public.occurrences o join public.manifestations m on m.id = o.manifestation_id
  where m.submission_key = ('66660000-0000-4000-8000-0000000000' || k)::uuid;
$$;
-- Dashboard for the March 2025 window, with optional extra JSON arguments.
create function pg_temp.dash(extra jsonb default '{}') returns jsonb language plpgsql as $$
declare r jsonb;
begin
  execute 'select public.dashboard_summary(p_from => $1, p_to => $2, p_condominium_id => $3, '
          'p_environment_id => $4, p_category => $5, p_supervisor_id => $6, p_coordinator_id => $7, '
          'p_status => $8, p_time_zone => $9)'
    into r
    using coalesce((extra->>'from')::timestamptz, '2025-03-02 00:00Z'),
          coalesce((extra->>'to')::timestamptz, '2025-03-13 00:00Z'),
          (extra->>'condo')::uuid, (extra->>'env')::uuid,
          (extra->>'category')::public.manifestation_category,
          (extra->>'sup')::uuid, (extra->>'coord')::uuid, extra->>'status',
          coalesce(extra->>'tz', 'UTC');
  return r;
end;
$$;

-- ------------------------------------------------------- data: 4 submissions --
set local role service_role;
select public.public_form_submit(pg_temp.tok('P6 Hall A'), 'caretaking_attention', 'O1', '66660000-0000-4000-8000-000000000001', null);
select public.public_form_submit(pg_temp.tok('P6 Elevador A'), 'cleaning_reinforcement', 'O2', '66660000-0000-4000-8000-000000000002', null);
select public.public_form_submit(pg_temp.tok('P6 Hall B'), 'compliment', null, '66660000-0000-4000-8000-000000000003', null);
select public.public_form_submit(pg_temp.tok('P6 Hall A'), 'improvement_suggestion', null, '66660000-0000-4000-8000-000000000004', null);
reset role;
select set_config('p6.o1', pg_temp.occ('01')::text, true);
select set_config('p6.o2', pg_temp.occ('02')::text, true);

-- O1: full cycle (s1 assumes, c1 CIENTE, execution, completion, monitoring, validation).
select pg_temp.login_as('00000000-0000-4000-8000-0000000006b1');
set local role authenticated;
select public.occurrence_assume(current_setting('p6.o1')::uuid);
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000006c1');
set local role authenticated;
select public.occurrence_acknowledge(current_setting('p6.o1')::uuid, null);
select public.occurrence_monitor(current_setting('p6.o1')::uuid, null);
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000006b1');
set local role authenticated;
select public.occurrence_start_execution(current_setting('p6.o1')::uuid, null);
select public.occurrence_complete(current_setting('p6.o1')::uuid, null, '{}');
select public.occurrence_assume(current_setting('p6.o2')::uuid);
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000006c1');
set local role authenticated;
select public.occurrence_validate(current_setting('p6.o1')::uuid, null);
reset role;

-- Place the history at known instants (T = 2025-03-03 12:00 UTC). Test-only: replica mode
-- bypasses the append-only triggers inside this rolled-back transaction.
set local session_replication_role = replica;
update public.occurrences set opened_at = '2025-03-03 12:00Z' where id = current_setting('p6.o1')::uuid;
update public.occurrences set opened_at = '2025-03-04 12:00Z' where id = current_setting('p6.o2')::uuid;
-- O3 is a compliment: a manifestation without workflow (BR-107), counted from manifestations.
update public.manifestations set submitted_at = '2025-03-05 12:00Z'
 where submission_key = '66660000-0000-4000-8000-000000000003';
-- O4 is a suggestion: also a manifestation without workflow (BR-109), outside the period.
update public.manifestations set submitted_at = '2025-01-20 12:00Z'
 where submission_key = '66660000-0000-4000-8000-000000000004';
update public.occurrence_events e set created_at = o.opened_at
  from public.occurrences o where o.id = e.occurrence_id and e.event_type = 'created'
  and o.id in (current_setting('p6.o1')::uuid, current_setting('p6.o2')::uuid);
update public.occurrence_events set created_at = '2025-03-03 13:00Z'
  where occurrence_id = current_setting('p6.o1')::uuid and to_status = 'assumed';
update public.occurrence_events set created_at = '2025-03-03 14:00Z'
  where occurrence_id = current_setting('p6.o1')::uuid and to_status = 'acknowledged';
update public.occurrence_events set created_at = '2025-03-03 14:30Z'
  where occurrence_id = current_setting('p6.o1')::uuid and to_status = 'monitoring';
update public.occurrence_events set created_at = '2025-03-03 15:00Z'
  where occurrence_id = current_setting('p6.o1')::uuid and to_status = 'in_execution';
update public.occurrence_events set created_at = '2025-03-03 17:00Z'
  where occurrence_id = current_setting('p6.o1')::uuid and to_status = 'completed';
update public.occurrence_events set created_at = '2025-03-03 19:00Z'
  where occurrence_id = current_setting('p6.o1')::uuid and (to_status = 'completion_validated' or event_type = 'closed');
update public.occurrences set closed_at = '2025-03-03 19:00Z' where id = current_setting('p6.o1')::uuid;
update public.occurrence_events set created_at = '2025-03-04 15:00Z'
  where occurrence_id = current_setting('p6.o2')::uuid and to_status = 'assumed';
set local session_replication_role = origin;

-- ------------------------------------------------------------------ access --
select pg_temp.login_as('00000000-0000-4000-8000-0000000006a1');
set local role authenticated;
select ok(public.dashboard_can_view(), 'ADM can view the dashboard');
select lives_ok($$select pg_temp.dash()$$, 'ADM gets the summary');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000006c1');
set local role authenticated;
select ok(public.dashboard_can_view(), 'general coordinator (TODOS) can view the dashboard');
select lives_ok($$select public.dashboard_filter_options()$$, 'general coordinator gets the filter options');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000006c2');
set local role authenticated;
select ok(not public.dashboard_can_view(), 'coordinator restricted to specific condominiums cannot view it');
select throws_ok($$select pg_temp.dash()$$, '42501', null, 'restricted coordinator: summary refused');
select throws_ok($$select public.dashboard_filter_options()$$, '42501', null, 'restricted coordinator: filter options refused');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000006b1');
set local role authenticated;
select throws_ok($$select pg_temp.dash()$$, '42501', null, 'encarregado: refused');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000006b4');
set local role authenticated;
select ok(not public.dashboard_can_view(), 'encarregado with TODOS cannot view it either');
select throws_ok($$select pg_temp.dash()$$, '42501', null, 'encarregado with TODOS: refused');
reset role;
set local role anon;
select throws_ok($$select public.dashboard_summary(now() - interval '1 day', now())$$, '42501', null,
  'anon cannot execute the dashboard');
reset role;

-- --------------------------------------------------------------- totals --
select pg_temp.login_as('00000000-0000-4000-8000-0000000006c1');
set local role authenticated;
select is(pg_temp.dash()->'totals',
  '{"manifestations": 3, "open": 1, "closed": 1, "awaiting_ack": 1, "awaiting_field": 0, "awaiting_validation": 0, "reopened": 0}'::jsonb,
  'totals for the period (O4 is outside it; the compliment O3 is received but neither open nor closed); assumed-but-waiting-for-CIENTE counts as awaiting CIENTE only');
select is((select jsonb_agg(x->>'category' || ':' || (x->>'total')) from jsonb_array_elements(pg_temp.dash()->'by_category') x),
  '["cleaning_reinforcement:1", "caretaking_attention:1", "improvement_suggestion:0", "compliment:1"]'::jsonb,
  'all four categories are always listed, zeros included');
select is((select sum((x->>'total')::int) from jsonb_array_elements(pg_temp.dash()->'by_category') x), 3::bigint,
  'category totals add up to the manifestation total');

-- ---------------------------------------------------------- time metrics --
select is(pg_temp.dash()->'times'->'to_assume', '{"avg": 7200, "median": 7200, "n": 2}'::jsonb,
  'average time to ASSUMIDO = (1 h + 3 h) / 2');
select is(pg_temp.dash()->'times'->'to_ack', '{"avg": 7200, "median": 7200, "n": 1}'::jsonb, 'time to CIENTE = 2 h');
select is(pg_temp.dash()->'times'->'to_completion', '{"avg": 18000, "median": 18000, "n": 1}'::jsonb,
  'time from submission to CONCLUÍDO = 5 h');
select is(pg_temp.dash()->'times'->'execution', '{"avg": 7200, "median": 7200, "n": 1}'::jsonb,
  'execution time EXECUÇÃO → CONCLUÍDO = 2 h');
select is(pg_temp.dash()->'times'->'awaiting_validation', '{"avg": 7200, "median": 7200, "n": 1}'::jsonb,
  'time waiting for validation CONCLUÍDO → CONCLUSÃO VALIDADA = 2 h');

-- ---------------------------------------------------------------- filters --
select is((pg_temp.dash('{"condo": "66660000-0000-4000-8000-00000000000a"}')->'totals'->>'manifestations')::int, 2, 'condominium filter');
select is((pg_temp.dash(jsonb_build_object('env', (select id from public.environments where name = 'P6 Elevador A')))->'totals'->>'manifestations')::int, 1, 'environment filter');
select is((pg_temp.dash('{"category": "compliment"}')->'totals'->>'manifestations')::int, 1, 'category filter');
select is((pg_temp.dash('{"sup": "00000000-0000-4000-8000-0000000006b1"}')->'totals'->>'manifestations')::int, 2, 'field worker filter');
select is((pg_temp.dash('{"coord": "00000000-0000-4000-8000-0000000006c1"}')->'totals'->>'manifestations')::int, 1, 'coordinator filter');
select is((pg_temp.dash('{"status": "closed"}')->'totals'->>'manifestations')::int, 1, 'status filter: closed');
select is((pg_temp.dash('{"status": "awaiting_ack"}')->'totals'->>'manifestations')::int, 1, 'status filter: awaiting CIENTE (compliments have no status)');
select is((pg_temp.dash('{"status": "awaiting_field"}')->'totals'->>'manifestations')::int, 0, 'status filter: awaiting the field worker (compliments have no status)');
select is((pg_temp.dash('{"condo": "66660000-0000-4000-8000-00000000000a", "status": "open", "category": "cleaning_reinforcement"}')->'totals'->>'manifestations')::int, 1, 'filters combine');
select is((pg_temp.dash('{"from": "2025-01-19T00:00Z", "to": "2025-01-21T00:00Z"}')->'totals'->>'manifestations')::int, 1, 'date filter: only O4');

-- ------------------------------------------------------------- breakdowns --
select is((select x from jsonb_array_elements(pg_temp.dash()->'by_supervisor') x),
  '{"id": "00000000-0000-4000-8000-0000000006b1", "name": "P6 Sup A", "assumed": 2, "in_progress": 1, "completed": 1, "reopened": 0, "avg_assume": 7200, "n_assume": 2, "avg_execution": 7200, "n_execution": 1}'::jsonb,
  'per field worker: workload, completions and times, with sample sizes');
select is((select x from jsonb_array_elements(pg_temp.dash()->'by_coordinator') x),
  '{"id": "00000000-0000-4000-8000-0000000006c1", "name": "P6 Coord Todos", "acknowledged": 1, "monitoring": 1, "validated": 1, "reopened": 0, "avg_ack": 7200, "n_ack": 1, "avg_validation": 7200, "n_validation": 1}'::jsonb,
  'per coordinator: actions and times');
select is((select jsonb_agg(x->>'environment' || ':' || (x->>'total')) from jsonb_array_elements(pg_temp.dash()->'by_environment') x),
  '["P6 Elevador A:1", "P6 Hall A:1", "P6 Hall B:1"]'::jsonb, 'by environment (current names)');
select is((select count(*) from jsonb_array_elements(pg_temp.dash()->'volume')), 11::bigint, 'one volume bucket per day of the period');
select is((select jsonb_agg((x->>'received') || '/' || (x->>'closed')) from jsonb_array_elements(pg_temp.dash()->'volume') x where (x->>'bucket')::date between '2025-03-03' and '2025-03-05'),
  '["1/1", "1/0", "1/0"]'::jsonb, 'volume: received and closed per day');
select is(pg_temp.dash('{"from": "2024-01-01T00:00Z", "to": "2024-12-31T00:00Z"}')->'period'->>'bucket', 'week', 'long periods use weekly buckets');
select is((pg_temp.dash('{"tz": "America/Sao_Paulo"}')->'period'->>'time_zone'), 'America/Sao_Paulo', 'time zone accepted');

-- ------------------------------------------------------------ empty period --
select is(pg_temp.dash('{"from": "2024-06-01T00:00Z", "to": "2024-06-08T00:00Z"}')->'totals',
  '{"manifestations": 0, "open": 0, "closed": 0, "awaiting_ack": 0, "awaiting_field": 0, "awaiting_validation": 0, "reopened": 0}'::jsonb,
  'empty period: zeros');
select is(pg_temp.dash('{"from": "2024-06-01T00:00Z", "to": "2024-06-08T00:00Z"}')->'times'->'to_assume',
  '{"avg": null, "median": null, "n": 0}'::jsonb, 'empty period: no averages are invented');
select is(pg_temp.dash('{"from": "2024-06-01T00:00Z", "to": "2024-06-08T00:00Z"}')->'by_supervisor', '[]'::jsonb, 'empty period: no staff rows');

-- -------------------------------------------------------------- validation --
select throws_ok($$select pg_temp.dash('{"from": "2025-03-05T00:00Z", "to": "2025-03-01T00:00Z"}')$$, '22023', null, 'from must be before to');
select throws_ok($$select pg_temp.dash('{"status": "drop table"}')$$, '22023', null, 'unknown status refused');
select throws_ok($$select pg_temp.dash('{"tz": "Mars/Base''; select 1"}')$$, '22023', null, 'unknown time zone refused');
select throws_ok($$select pg_temp.dash('{"from": "2000-01-01T00:00Z"}')$$, '22023', null, 'periods over ~10 years refused');
reset role;

-- -------------------------------------------------- suspended and isolation --
update public.profiles set suspended_at = now(), suspension_reason = 'P6 test'
  where id = '00000000-0000-4000-8000-0000000006c1';
select pg_temp.login_as('00000000-0000-4000-8000-0000000006c1');
set local role authenticated;
select ok(not public.dashboard_can_view(), 'a suspended general coordinator loses the dashboard immediately');
select throws_ok($$select pg_temp.dash()$$, '42501', null, 'suspended: summary refused');
reset role;
update public.profiles set suspended_at = null, suspension_reason = null
  where id = '00000000-0000-4000-8000-0000000006c1';

-- The functions run with the caller's rights: a direct read by a restricted coordinator is
-- still limited by RLS (no dashboard bypass through the tables).
select pg_temp.login_as('00000000-0000-4000-8000-0000000006c2');
set local role authenticated;
select is((select count(*)::int from public.occurrences where id in
            (current_setting('p6.o1')::uuid, current_setting('p6.o2')::uuid)),
  2, 'restricted coordinator reads only condominium A rows directly');
reset role;
select is((select prosecdef from pg_proc where proname = 'dashboard_summary'), false,
  'dashboard_summary runs as the caller (RLS applies)');

-- ------------------------------------------------ environment guidance retired --
select pg_temp.login_as('00000000-0000-4000-8000-0000000006a1');
set local role authenticated;
select throws_ok($$select resident_guidance from public.environments limit 1$$, '42501', null,
  'environment guidance can no longer be read through the API (ADM included)');
select throws_ok($$update public.environments set resident_guidance = 'x' where name = 'P6 Hall A'$$, '42501', null,
  'environment guidance can no longer be written');
select throws_ok($$insert into public.environments (condominium_id, name, resident_guidance) values ('66660000-0000-4000-8000-00000000000a', 'P6 X', 'x')$$,
  '42501', null, 'environment guidance cannot be set on new environments');
select lives_ok($$select id, name, location, level_id from public.environments limit 1$$, 'the other environment columns stay readable');
select lives_ok($$update public.environments set location = 'Bloco 1' where name = 'P6 Hall A'$$, 'other environment columns stay editable');
reset role;
select is((select resident_guidance from public.environments where name = 'P6 Hall A'), 'texto antigo de orientação',
  'stored guidance is preserved (no data loss)');

-- ------------------------------------------------------- reliability fixes --
select is((select count(*)::int from cron.job where jobname = 'zap-push-retry' and schedule = '* * * * *'), 1,
  'a once-a-minute job wakes the push dispatcher for due retries');
select ok(not has_function_privilege('authenticated', 'private.push_retry_wake()', 'execute'),
  'staff cannot trigger the retry wake-up');
select ok(not has_function_privilege('authenticated', 'public.occurrence_expired_uploads(integer)', 'execute')
          and not has_function_privilege('anon', 'public.occurrence_forget_uploads(uuid[])', 'execute'),
  'abandoned-upload clean-up functions are service-only');
insert into private.occurrence_upload_slots (occurrence_id, uploaded_by, kind, mime_type, declared_bytes, storage_path, created_at)
values (current_setting('p6.o2')::uuid, '00000000-0000-4000-8000-0000000006b1', 'photo', 'image/jpeg', 10, 'p6/old.jpg', now() - interval '25 hours'),
       (current_setting('p6.o2')::uuid, '00000000-0000-4000-8000-0000000006b1', 'photo', 'image/jpeg', 10, 'p6/new.jpg', now() - interval '1 hour');
select set_config('p6.slots', (select array_agg(id)::text from private.occurrence_upload_slots where storage_path like 'p6/%'), true);
set local role service_role;
select is((select array_agg(storage_path) from public.occurrence_expired_uploads(100) where storage_path like 'p6/%'),
  array['p6/old.jpg'], 'only staff uploads older than the slot lifetime are listed for removal');
select public.occurrence_forget_uploads(current_setting('p6.slots')::uuid[]);
reset role;
select is((select array_agg(storage_path) from private.occurrence_upload_slots where storage_path like 'p6/%'),
  array['p6/new.jpg'], 'forgetting never removes a slot that is still within its lifetime');

-- ------------------------------------------- Phase 06.1: three summary indicators --
-- Received = open + closed + compliments (BR-107: no status), each occurrence counted once;
-- a reopened one counts as open.
select pg_temp.login_as('00000000-0000-4000-8000-0000000006a1');
set local role authenticated;
select ok((t->>'manifestations')::int = (t->>'open')::int + (t->>'closed')::int + 1,
  'received = open + closed + 1 compliment (before reopening)') from (select pg_temp.dash()->'totals' t) x;
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000006c1');
set local role authenticated;
select public.occurrence_reopen(current_setting('p6.o1')::uuid, 'Teste: reabrir para conferir a contagem');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000006a1');
set local role authenticated;
select is((pg_temp.dash()->'totals') - array['awaiting_ack', 'awaiting_field', 'awaiting_validation'],
  '{"manifestations":3,"open":2,"closed":0,"reopened":1}'::jsonb,
  'a reopened occurrence counts once, as open, and never twice');
select ok((t->>'manifestations')::int = (t->>'open')::int + (t->>'closed')::int + 1,
  'received = open + closed + 1 compliment (after reopening)') from (select pg_temp.dash()->'totals' t) x;
reset role;

select * from finish();
rollback;
