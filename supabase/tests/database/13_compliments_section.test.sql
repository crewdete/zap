-- =============================================================================
-- Zap Pro Connect — migration 20261216100000: compliments are their own read-only section
-- without workflow (BR-107). Everything runs in one transaction that is rolled back.
-- =============================================================================
begin;
select no_plan();

-- a1 admin · c1 coordinator TODOS · c2 coordinator of A · s1 encarregado of A · s3 encarregado of B
insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-000000000ea1', 'e-a1@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000ec1', 'e-c1@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000ec2', 'e-c2@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000eb1', 'e-s1@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000eb3', 'e-s3@test.local', 'authenticated', 'authenticated');
insert into public.condominiums (id, name) values
  ('77770000-0000-4000-8000-00000000000a', 'E Condo A'),
  ('77770000-0000-4000-8000-00000000000b', 'E Condo B');
insert into public.profiles (id, full_name, username, role) values
  ('00000000-0000-4000-8000-000000000ea1', 'E Admin', 'e-a1', 'admin'),
  ('00000000-0000-4000-8000-000000000ec1', 'E Coord Todos', 'e-c1', 'coordinator');
insert into public.profiles (id, full_name, username, role, condominium_scope) values
  ('00000000-0000-4000-8000-000000000ec2', 'E Coord A', 'e-c2', 'coordinator', 'assigned'),
  ('00000000-0000-4000-8000-000000000eb1', 'E Sup A', 'e-s1', 'supervisor', 'assigned'),
  ('00000000-0000-4000-8000-000000000eb3', 'E Sup B', 'e-s3', 'supervisor', 'assigned');
insert into public.user_condominiums (user_id, condominium_id) values
  ('00000000-0000-4000-8000-000000000ec2', '77770000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-000000000eb1', '77770000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-000000000eb3', '77770000-0000-4000-8000-00000000000b');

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
-- Submits through the public form (as the Edge Function does) and returns the manifestation id.
create function pg_temp.submit(p_condo uuid, p_cat text, p_obs text) returns uuid language plpgsql security definer as $$
declare v_tok text; v_key uuid := gen_random_uuid();
begin
  select q.public_token into v_tok from public.qr_codes q join public.environments e on e.id = q.environment_id
   where e.condominium_id = p_condo and q.is_active order by e.name limit 1;
  perform public.public_form_submit(v_tok, p_cat, p_obs, v_key, null);
  return (select m.id from public.manifestations m where m.submission_key = v_key);
end;
$$;
create function pg_temp.dash(p_cat public.manifestation_category default null, p_status text default null,
                             p_condo uuid default null) returns jsonb language sql as $$
  select public.dashboard_summary(now() - interval '1 hour', now() + interval '1 hour', p_condo, null, p_cat,
                                  null, null, p_status, 'UTC');
$$;
create temp table t (k text primary key, v uuid);
grant all on t to authenticated;

select set_config('e.notif_before', (select count(*) from public.notifications)::text, true);
select set_config('e.occ_before', (select count(*) from public.occurrences)::text, true);
insert into t values
  ('cA1', pg_temp.submit('77770000-0000-4000-8000-00000000000a', 'compliment', 'Equipe excelente no hall')),
  ('cA2', pg_temp.submit('77770000-0000-4000-8000-00000000000a', 'compliment', null)),
  ('cB1', pg_temp.submit('77770000-0000-4000-8000-00000000000b', 'compliment', 'Muito obrigado')),
  ('rA1', pg_temp.submit('77770000-0000-4000-8000-00000000000a', 'cleaning_reinforcement', 'Sujeira'));
insert into public.manifestation_attachments (manifestation_id, condominium_id, kind, mime_type, size_bytes, storage_path)
values ((select v from t where k = 'cA1'), '77770000-0000-4000-8000-00000000000a', 'photo', 'image/jpeg', 1000,
        '77770000-0000-4000-8000-00000000000a/e-test-photo.jpg');

-- ======================================================== no workflow for compliments ==
select is((select count(*)::int from public.manifestations where id in (select v from t where k like 'c%')), 3,
  'every compliment is stored once, as a manifestation');
select is((select count(*)::int from public.occurrences where manifestation_id in (select v from t where k like 'c%')), 0,
  'a compliment never becomes an occurrence (no status, no history, no assignee)');
select is((select count(*)::int from public.occurrences) - current_setting('e.occ_before')::int, 1,
  'the ordinary manifestation still becomes exactly one occurrence');
select is((select supervisor_status || '/' || coordinator_status from public.occurrences
            where manifestation_id = (select v from t where k = 'rA1')), 'notified/notified',
  'the ordinary occurrence starts its workflow as before');
select ok((select count(*) from public.notifications)::int > current_setting('e.notif_before')::int
          and not exists (select 1 from public.notifications n join public.occurrences o on o.id = n.occurrence_id
                          where o.manifestation_id in (select v from t where k like 'c%')),
  'only the ordinary occurrence notifies; a compliment requires no acknowledgment');
select throws_ok($$insert into public.occurrences (manifestation_id, condominium_id, environment_id, protocol, category)
  select m.id, m.condominium_id, m.environment_id, m.protocol, m.category from public.manifestations m
   where m.id = (select v from t where k = 'cA2')$$, '23514', null,
  'the database refuses a compliment occurrence on any path');
select has_table('private', 'compliment_workflow_archive', 'legacy compliment workflows are archived, not lost');
select ok((select relrowsecurity from pg_class where oid = 'private.compliment_workflow_archive'::regclass),
  'the archive has RLS enabled');
select ok(not has_table_privilege('authenticated', 'private.compliment_workflow_archive', 'select'),
  'the archive is not readable by app users');
select hasnt_trigger('public', 'occurrences', 'occurrences_category_flow', 'the compliment flow trigger is gone');

-- ======================================================= CIENTE: coordinators only ==
select pg_temp.login_as('00000000-0000-4000-8000-000000000eb1');
set local role authenticated;
select throws_ok($$select public.occurrence_acknowledge((select o.id from public.occurrences o
  where o.manifestation_id = (select v from t where k = 'rA1')))$$, '42501', null,
  'an encarregado has no CIENTE step on any occurrence');
reset role;

-- ================================================== read-only view, every role ==
select is((select count(*)::int from information_schema.role_table_grants
            where table_schema = 'public' and table_name = 'compliments' and grantee = 'authenticated'
              and privilege_type <> 'SELECT'), 0, 'compliments: SELECT is the only grant');
select ok(not has_table_privilege('anon', 'public.compliments', 'select'), 'anonymous visitors cannot read compliments');
select is((select reloptions from pg_class where oid = 'public.compliments'::regclass), array['security_invoker=true'],
  'the view runs with the caller''s rights (RLS applies)');

select pg_temp.login_as('00000000-0000-4000-8000-000000000ea1');
set local role authenticated;
select is((select count(*)::int from public.compliments where condominium_id in
            ('77770000-0000-4000-8000-00000000000a', '77770000-0000-4000-8000-00000000000b')), 3, 'ADM sees every compliment');
select is((select observation || '|' || condominium_name || '|' || attachment_count || '|' || current_environment_name
             || '|' || protocol from public.compliments where id = (select v from t where k = 'cA1')),
  (select 'Equipe excelente no hall|E Condo A|1|' || e.name || '|' || m.protocol from public.manifestations m
     join public.environments e on e.id = m.environment_id where m.id = (select v from t where k = 'cA1')),
  'card data: text, condominium, attachments, location and protocol');
select ok((select submitted_at is not null and location_changed = false from public.compliments
            where id = (select v from t where k = 'cA1')), 'card data: submission date; original location unchanged');
select is((select count(*)::int from public.compliments where id = (select v from t where k = 'rA1')), 0,
  'ordinary manifestations are not compliments');
select throws_ok($$delete from public.compliments$$, '55000', null, 'ADM: read-only (no delete)');
select throws_ok($$update public.manifestations set observation = 'x' where id = (select v from t where k = 'cA1')$$,
  '42501', null, 'ADM: read-only (the compliment cannot be edited)');
reset role;

select pg_temp.login_as('00000000-0000-4000-8000-000000000ec1');
set local role authenticated;
select is((select count(*)::int from public.compliments where condominium_id in
            ('77770000-0000-4000-8000-00000000000a', '77770000-0000-4000-8000-00000000000b')), 3,
  'coordinator with every condominium sees every compliment');
select throws_ok($$insert into public.compliments (id) values (gen_random_uuid())$$, '55000', null,
  'coordinator: read-only (no insert)');
reset role;

select pg_temp.login_as('00000000-0000-4000-8000-000000000ec2');
set local role authenticated;
select is((select array_agg(condominium_name order by condominium_name)::text from public.compliments where condominium_id in
            ('77770000-0000-4000-8000-00000000000a', '77770000-0000-4000-8000-00000000000b')), '{"E Condo A","E Condo A"}',
  'coordinator of A sees only the compliments of A');
reset role;

select pg_temp.login_as('00000000-0000-4000-8000-000000000eb1');
set local role authenticated;
select is((select count(*)::int from public.compliments where condominium_id = '77770000-0000-4000-8000-00000000000a'), 2,
  'encarregado of A sees the compliments of A');
select is((select count(*)::int from public.compliments where condominium_id = '77770000-0000-4000-8000-00000000000b'), 0,
  'encarregado of A does not see the compliments of B (condominium isolation)');
select is((select count(*)::int from public.manifestation_attachments where manifestation_id = (select v from t where k = 'cA1')), 1,
  'encarregado of A can read the attachments of a compliment of A');
select throws_ok($$update public.compliments set observation = 'x'$$, '55000', null, 'encarregado: read-only');
reset role;

select pg_temp.login_as('00000000-0000-4000-8000-000000000eb3');
set local role authenticated;
select is((select array_agg(observation)::text from public.compliments where condominium_id in
            ('77770000-0000-4000-8000-00000000000a', '77770000-0000-4000-8000-00000000000b')), '{"Muito obrigado"}',
  'encarregado of B sees only the compliment of B');
select is((select count(*)::int from public.manifestation_attachments where manifestation_id = (select v from t where k = 'cA1')), 0,
  'encarregado of B cannot read the attachments of A');
reset role;

-- ========================================================= dashboard counts them ==
select pg_temp.login_as('00000000-0000-4000-8000-000000000ea1');
set local role authenticated;
select is((select x from jsonb_array_elements(pg_temp.dash()->'by_category') x where x->>'category' = 'compliment')
            - 'category', '{"total": 3, "open": 0, "closed": 0}'::jsonb,
  'dashboard: compliment total by category (no open/closed: no status)');
select is((pg_temp.dash()->'totals'->>'manifestations')::int,
          (select count(*)::int from public.manifestations where submitted_at > now() - interval '1 hour'),
  'dashboard: received = every manifestation of the period, compliments included');
select is((pg_temp.dash('compliment')->'totals'->>'manifestations')::int, 3, 'dashboard: compliment category filter');
select is((pg_temp.dash('compliment', null, '77770000-0000-4000-8000-00000000000b')->'totals'->>'manifestations')::int, 1,
  'dashboard: condominium filter applies to compliments');
select is((pg_temp.dash('compliment', 'open')->'totals'->>'manifestations')::int, 0,
  'dashboard: status filters do not include compliments');
select is((select sum((x->>'compliment')::int)::int from jsonb_array_elements(pg_temp.dash()->'by_environment') x
            where x->>'condominium_id' in ('77770000-0000-4000-8000-00000000000a', '77770000-0000-4000-8000-00000000000b')), 3,
  'dashboard: per-environment compliment column');
select is((select sum((x->>'received')::int)::int from jsonb_array_elements(pg_temp.dash()->'volume') x),
          (pg_temp.dash()->'totals'->>'manifestations')::int, 'dashboard: volume received includes compliments');
reset role;

select * from finish();
rollback;
