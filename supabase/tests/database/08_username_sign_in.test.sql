-- =============================================================================
-- Zap Pro Connect — username sign-in (migration 20261211100000) pgTAP tests
--  * username column: format, uniqueness, derivation for legacy inserts;
--  * only administrators create accounts (any role, ADM included) and change usernames;
--  * nobody changes their own role; non-administrators cannot grant themselves ADM;
--  * the last active administrator cannot be demoted;
--  * sign-in ledger: per-username lockout (unknown usernames too), per-IP limit, reset on
--    success, service-role only;
--  * the Send Email hook discards every message.
-- Runs in one transaction that is rolled back.
-- =============================================================================
begin;
select no_plan();

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-0000000011a1', 'u-a1@accounts.zappro.invalid', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000011c1', 'u-c1@accounts.zappro.invalid', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000011b1', 'u-b1@accounts.zappro.invalid', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000011e1', 'u-n1@accounts.zappro.invalid', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000011e2', 'u-n2@accounts.zappro.invalid', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000011e3', 'u-n3@accounts.zappro.invalid', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000011e4', 'u-n4@accounts.zappro.invalid', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000011e5', 'u-n5@accounts.zappro.invalid', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000011f1', 'legacy.person@test.local',     'authenticated', 'authenticated');

insert into public.condominiums (id, name) values ('11111111-0000-4000-8000-0000000011cc', 'U Condo');

insert into public.profiles (id, full_name, username, role) values
  ('00000000-0000-4000-8000-0000000011a1', 'U Admin', 'u.admin', 'admin'),
  ('00000000-0000-4000-8000-0000000011c1', 'U Coord', 'u.coord', 'coordinator');
insert into public.profiles (id, full_name, username, role, condominium_scope) values
  ('00000000-0000-4000-8000-0000000011b1', 'U Sup', 'u.sup', 'supervisor', 'assigned');
insert into public.user_condominiums (user_id, condominium_id) values
  ('00000000-0000-4000-8000-0000000011b1', '11111111-0000-4000-8000-0000000011cc');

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

-- ---------------------------------------------------------------- 1. username column
select col_not_null('public', 'profiles', 'username', 'profiles.username is required');
select col_is_null('public', 'profiles', 'email', 'profiles.email is optional (new accounts have none)');
select is((select count(*)::int from public.profiles where username is null), 0, 'every existing profile has a username');
select is((select count(*)::int from public.profiles), (select count(distinct username)::int from public.profiles),
  'usernames are unique');

insert into public.profiles (id, full_name, email, role) values
  ('00000000-0000-4000-8000-0000000011f1', 'Legacy', 'legacy.person@test.local', 'coordinator');
select is((select username from public.profiles where id = '00000000-0000-4000-8000-0000000011f1'), 'legacy.person',
  'a legacy insert without a username gets one derived from the e-mail');
select is(private.username_base('A!@x'), 'a00', 'derived names are padded to 3 characters');
select is(private.username_base('.Joao.Silva@x'), 'joao.silva', 'derived names start with a letter or digit');

select throws_ok($$ insert into public.profiles (id, full_name, username, role)
                    values ('00000000-0000-4000-8000-0000000011e5', 'Bad', 'x', 'coordinator') $$,
  '23514', null, 'a username shorter than 3 characters is refused');
select throws_ok($$ insert into public.profiles (id, full_name, username, role)
                    values ('00000000-0000-4000-8000-0000000011e5', 'Dup', 'U.Admin', 'coordinator') $$,
  '23505', null, 'usernames are case-insensitively unique (stored lower case)');

-- ------------------------------------------------- 2. account creation: administrators only
select pg_temp.login_as('00000000-0000-4000-8000-0000000011a1');
set local role authenticated;
select lives_ok($$ select public.admin_create_account_profile('00000000-0000-4000-8000-0000000011e1', 'New Admin', 'new.admin', null, 'admin', null, null) $$,
  'ADM creates an ADM');
select lives_ok($$ select public.admin_create_account_profile('00000000-0000-4000-8000-0000000011e2', 'New Coord', 'new.coord', null, 'coordinator', 'all', null) $$,
  'ADM creates a COORDENADOR');
select lives_ok($$ select public.admin_create_account_profile('00000000-0000-4000-8000-0000000011e3', 'New Sup', 'New.Sup', null, 'supervisor', 'assigned', array['11111111-0000-4000-8000-0000000011cc']::uuid[]) $$,
  'ADM creates an ENCARREGADO');
reset role;
set constraints all immediate;
select is((select role::text || '/' || condominium_scope::text from public.profiles where id = '00000000-0000-4000-8000-0000000011e1'), 'admin/all', 'the new ADM has full scope');
select is((select username from public.profiles where id = '00000000-0000-4000-8000-0000000011e3'), 'new.sup', 'usernames are stored lower case');
select ok((select email is null from public.profiles where id = '00000000-0000-4000-8000-0000000011e3'), 'new accounts store no e-mail');
select is((select count(*)::int from public.user_condominiums where user_id = '00000000-0000-4000-8000-0000000011e3'), 1, 'the ENCARREGADO gets the assigned condominium');

select pg_temp.login_as('00000000-0000-4000-8000-0000000011c1');
set local role authenticated;
select throws_ok($$ select public.admin_create_account_profile('00000000-0000-4000-8000-0000000011e4', 'X', 'by.coord', null, 'coordinator', 'all', null) $$,
  '42501', null, 'a COORDENADOR cannot create accounts');
select throws_ok($$ insert into public.profiles (id, full_name, username, role) values ('00000000-0000-4000-8000-0000000011e4', 'X', 'by.coord2', 'admin') $$,
  '42501', null, 'a COORDENADOR cannot insert a profile directly');
reset role;

select pg_temp.login_as('00000000-0000-4000-8000-0000000011b1');
set local role authenticated;
select throws_ok($$ select public.admin_create_account_profile('00000000-0000-4000-8000-0000000011e4', 'X', 'by.sup', null, 'admin', null, null) $$,
  '42501', null, 'an ENCARREGADO cannot create accounts');
select throws_ok($$ select public.admin_create_staff_profile('00000000-0000-4000-8000-0000000011e4', 'X', 'x@y.z', null, 'admin', 'all', null) $$,
  '42501', null, 'the retired e-mail creation RPC is not executable by clients');
reset role;

-- --------------------------------------------- 3. roles: no self-grant, no self-change
select pg_temp.login_as('00000000-0000-4000-8000-0000000011c1');
set local role authenticated;
select throws_ok($$ update public.profiles set role = 'admin' where id = '00000000-0000-4000-8000-0000000011c1' $$,
  '42501', null, 'a COORDENADOR cannot grant itself ADM');
select throws_ok($$ select public.admin_set_staff_access('00000000-0000-4000-8000-0000000011c1', 'admin', 'all', null) $$,
  '42501', null, 'a COORDENADOR cannot grant itself ADM through the RPC');
select throws_ok($$ update public.profiles set username = 'hijack' where id = '00000000-0000-4000-8000-0000000011c1' $$,
  '42501', null, 'a non-administrator cannot change its username');
reset role;

select pg_temp.login_as('00000000-0000-4000-8000-0000000011b1');
set local role authenticated;
select throws_ok($$ update public.profiles set role = 'admin' where id = '00000000-0000-4000-8000-0000000011b1' $$,
  '42501', null, 'an ENCARREGADO cannot grant itself ADM');
select is((select count(*)::int from public.profiles where id <> '00000000-0000-4000-8000-0000000011b1'
             and id::text like '00000000-0000-4000-8000-0000000011%'), 0,
  'an ENCARREGADO cannot read other accounts');
reset role;

select pg_temp.login_as('00000000-0000-4000-8000-0000000011a1');
set local role authenticated;
select throws_ok($$ select public.admin_set_staff_access('00000000-0000-4000-8000-0000000011a1', 'coordinator', 'all', null) $$,
  '42501', null, 'an ADM cannot change its own role');
select lives_ok($$ update public.profiles set username = 'renamed.coord' where id = '00000000-0000-4000-8000-0000000011e2' $$,
  'an ADM can change another account''s username');
set constraints all deferred;
select lives_ok($$ select public.admin_set_staff_access('00000000-0000-4000-8000-0000000011e2', 'supervisor', 'assigned', array['11111111-0000-4000-8000-0000000011cc']::uuid[]) $$,
  'an ADM assigns roles');
reset role;
set constraints all immediate;
select is((select username || '/' || role::text from public.profiles where id = '00000000-0000-4000-8000-0000000011e2'), 'renamed.coord/supervisor',
  'username and role changed by the ADM');

-- the last active administrator is protected (deactivate every other administrator first)
alter table public.profiles disable trigger profiles_audit;
update public.profiles set is_active = false, deactivated_at = now()
 where role = 'admin' and id <> '00000000-0000-4000-8000-0000000011e1';
alter table public.profiles enable trigger profiles_audit;
select pg_temp.login_as('00000000-0000-4000-8000-0000000011a1');
select throws_ok($$ update public.profiles set role = 'coordinator' where id = '00000000-0000-4000-8000-0000000011e1' $$,
  '23514', null, 'the last active ADM cannot be demoted');
select throws_ok($$ update public.profiles set is_active = false where id = '00000000-0000-4000-8000-0000000011e1' $$,
  '23514', null, 'the last active ADM cannot be deactivated');

-- ---------------------------------------------------------- 4. sign-in ledger
select is((select auth_email from public.zpc_login_begin('U.Admin ', 'ip-1')), 'u-a1@accounts.zappro.invalid',
  'a known username resolves to its private sign-in address (case and spaces ignored)');
select ok((select allowed and auth_email is null from public.zpc_login_begin('nobody.here', 'ip-1')),
  'an unknown username is allowed to try and resolves to nothing');

select public.zpc_login_record('u.admin', 'ip-1', false) from generate_series(1, 4);
select ok((select allowed from public.zpc_login_begin('u.admin', 'ip-1')), '4 failures: still allowed');
select public.zpc_login_record('u.admin', 'ip-2', false);
select ok((select not allowed and retry_after_seconds between 1 and 900 and auth_email is null
           from public.zpc_login_begin('u.admin', 'ip-3')),
  '5 failures within 15 minutes lock the username (from any IP), without revealing the address');

select public.zpc_login_record('nobody.here', 'ip-1', false) from generate_series(1, 5);
select ok((select not allowed from public.zpc_login_begin('nobody.here', 'ip-4')),
  'unknown usernames lock exactly like real ones (no enumeration)');

update private.login_attempts set created_at = now() - interval '16 minutes' where username = 'u.admin';
select ok((select allowed from public.zpc_login_begin('u.admin', 'ip-3')), 'the lock expires after 15 minutes');

select public.zpc_login_record('u.coord', 'ip-5', false) from generate_series(1, 3);
select public.zpc_login_record('u.coord', 'ip-5', true);
select is((select count(*)::int from private.login_attempts where username = 'u.coord' and not success), 0,
  'a successful sign-in clears that username''s failures');

select public.zpc_login_record('spray' || g, 'ip-9', false) from generate_series(1, 30) g;
select ok((select not allowed from public.zpc_login_begin('u.sup', 'ip-9')), '30 failures from one IP block that IP');
select ok((select allowed from public.zpc_login_begin('u.sup', 'ip-8')), 'other IPs are not affected');

select pg_temp.login_as('00000000-0000-4000-8000-0000000011e1');
set local role authenticated;
select lives_ok($$ select public.admin_clear_login_lockout('00000000-0000-4000-8000-0000000011c1') $$, 'an ADM can clear a lockout');
reset role;

select ok(not has_function_privilege('anon', 'public.zpc_login_begin(text, text)', 'execute'), 'anon cannot call zpc_login_begin');
select ok(not has_function_privilege('authenticated', 'public.zpc_login_begin(text, text)', 'execute'), 'authenticated cannot call zpc_login_begin');
select ok(not has_function_privilege('authenticated', 'public.zpc_login_record(text, text, boolean)', 'execute'), 'authenticated cannot call zpc_login_record');
select ok(has_function_privilege('service_role', 'public.zpc_login_begin(text, text)', 'execute'), 'the Edge Function (service role) can');
select ok(not has_table_privilege('authenticated', 'private.login_attempts', 'select'), 'the ledger is not readable by clients');

select pg_temp.login_as('00000000-0000-4000-8000-0000000011c1');
set local role authenticated;
select throws_ok($$ select public.admin_clear_login_lockout('00000000-0000-4000-8000-0000000011c1') $$,
  '42501', null, 'a non-administrator cannot clear lockouts');
reset role;

-- ------------------------------------------------------------ 5. no e-mail
select is(public.zpc_send_email_discard('{"user":{"email":"a@b.c"},"email_data":{"email_action_type":"recovery"}}'), '{}'::jsonb,
  'the Send Email hook discards the message');
select ok(has_function_privilege('supabase_auth_admin', 'public.zpc_send_email_discard(jsonb)', 'execute'), 'Supabase Auth can call the hook');
select ok(not has_function_privilege('anon', 'public.zpc_send_email_discard(jsonb)', 'execute'), 'clients cannot');

select * from finish();
rollback;
