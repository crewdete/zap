-- =============================================================================
-- Zap Pro Connect — database access-control tests (pgTAP)
-- Run with:  npx supabase test db
--
-- Impersonates each role exactly like PostgREST does (SET ROLE + JWT claims) and
-- checks the RLS policies, grants and triggers of migrations 0001–0004.
-- Everything runs in one transaction that is rolled back.
-- =============================================================================
begin;
select plan(45);

-- ---------------------------------------------------------------- fixtures --
insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-0000000000a1', 'adm@test.local',  'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000c1', 'gc@test.local',   'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000c2', 'ac@test.local',   'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000b1', 's1@test.local',   'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000b2', 's2@test.local',   'authenticated', 'authenticated');

insert into public.profiles (id, full_name, email, role) values
  ('00000000-0000-4000-8000-0000000000a1', 'Admin',          'adm@test.local', 'admin'),
  ('00000000-0000-4000-8000-0000000000c1', 'General Coord',  'gc@test.local',  'coordinator'),
  ('00000000-0000-4000-8000-0000000000b1', 'Supervisor One', 's1@test.local',  'supervisor'),
  ('00000000-0000-4000-8000-0000000000b2', 'Supervisor Two', 's2@test.local',  'supervisor');
insert into public.profiles (id, full_name, email, role, condominium_scope) values
  ('00000000-0000-4000-8000-0000000000c2', 'Assigned Coord', 'ac@test.local',  'coordinator', 'assigned');

insert into public.condominiums (id, name) values
  ('11111111-0000-4000-8000-00000000000a', 'Condo X'),
  ('11111111-0000-4000-8000-00000000000b', 'Condo Y');
insert into public.user_condominiums (user_id, condominium_id) values
  ('00000000-0000-4000-8000-0000000000c2', '11111111-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-0000000000b1', '11111111-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-0000000000b2', '11111111-0000-4000-8000-00000000000b');
update public.profiles set is_active = false, deactivated_at = now()
  where id = '00000000-0000-4000-8000-0000000000b2';

-- The suite must not depend on what else is in the database (e.g. local E2E seed data):
-- expected totals are taken here, as the table owner, and fixture admin a1 is made the only
-- active admin for this (rolled-back) transaction so the last-admin rule is exercised.
update public.profiles set is_active = false, deactivated_at = now()
  where role = 'admin' and is_active and id <> '00000000-0000-4000-8000-0000000000a1';
select set_config('zpc_test.condos',   (select count(*)::text from public.condominiums), true);
select set_config('zpc_test.profiles', (select count(*)::text from public.profiles), true);

-- Impersonates a user exactly like a PostgREST request: JWT claims including the id of a
-- live Auth session (Phase 03: RLS helpers require the session to still exist, BR-54).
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

-- ------------------------------------------------- schema / role defaults --
select has_column('public', 'profiles', 'preferred_locale', 'profiles.preferred_locale exists');
select is((select preferred_locale from public.profiles where id = '00000000-0000-4000-8000-0000000000a1'),
  'pt-BR', 'BR-51: default interface language is pt-BR');
select is((select condominium_scope::text from public.profiles where id = '00000000-0000-4000-8000-0000000000c1'),
  'all', 'BR-03: coordinator defaults to all condominiums (general coordinator)');
select is((select condominium_scope::text from public.profiles where id = '00000000-0000-4000-8000-0000000000b1'),
  'assigned', 'BR-02: supervisor scope defaults to assigned (TODOS only when ADM chooses it, Phase 04)');
select throws_ok(
  $$update public.profiles set condominium_scope = 'assigned' where id = '00000000-0000-4000-8000-0000000000a1'$$,
  '23514', null, 'an administrator can never get scope assigned');
select throws_ok(
  $$update public.profiles set preferred_locale = 'fr' where id = '00000000-0000-4000-8000-0000000000a1'$$,
  '23514', null, 'unsupported locale rejected');

-- ------------------------------------------------------------------ anon --
set local role anon;
select throws_ok('select * from public.profiles',      '42501', null, 'anon cannot read profiles');
select throws_ok('select * from public.condominiums',  '42501', null, 'anon cannot read condominiums');
select throws_ok('select * from public.audit_log',     '42501', null, 'anon cannot read audit_log');
select throws_ok('select private.is_admin()',          '42501', null, 'anon cannot reach private schema');
reset role;

-- ----------------------------------------------------------------- admin --
select pg_temp.login_as('00000000-0000-4000-8000-0000000000a1');
set local role authenticated;
select is((select private.current_app_role()::text), 'admin', 'admin role resolved from database');
select is((select count(*)::int from public.condominiums), current_setting('zpc_test.condos')::int,
  'BR-01: admin sees all condominiums');
select is((select count(*)::int from public.profiles), current_setting('zpc_test.profiles')::int,
  'admin reads all profiles');
select lives_ok($$insert into public.condominiums (id, name) values ('11111111-0000-4000-8000-00000000000c', 'Condo Z (new)')$$,
  'admin creates a condominium');
select throws_ok(
  $$update public.profiles set preferred_locale = 'es' where id = '00000000-0000-4000-8000-0000000000b1'$$,
  '42501', null, 'BR-52: admin cannot change another user''s language');
-- Phase 03 (BR-55): an administrator can no longer change their own status at all, so the
-- self-deactivation attempt is now rejected by that rule; BR-18 is checked separately below.
select throws_ok(
  $$update public.profiles set is_active = false, deactivated_at = now() where id = '00000000-0000-4000-8000-0000000000a1'$$,
  '42501', null, 'BR-55: administrator cannot deactivate own account');
select ok((select count(*) from public.audit_log) > 0, 'admin reads audit_log');
reset role;

-- ---------------------------------------------------- general coordinator --
select pg_temp.login_as('00000000-0000-4000-8000-0000000000c1');
set local role authenticated;
select is((select count(*)::int from public.condominiums), current_setting('zpc_test.condos')::int + 1,
  'BR-06: general coordinator sees condominium created after the role was configured');
select ok((select private.has_all_condominiums()), 'general coordinator has global scope');
select is((select private.is_admin()), false, 'general coordinator is not admin');
select is((select count(*)::int from public.profiles), 1, 'coordinator reads only own profile');
select is((select count(*)::int from public.audit_log), 0, 'coordinator cannot read audit_log');
select throws_ok($$insert into public.condominiums (name) values ('rogue')$$,
  '42501', null, 'coordinator cannot create condominiums (admin function)');
select throws_ok(
  $$update public.profiles set condominium_scope = 'assigned' where id = auth.uid()$$,
  '42501', null, 'coordinator cannot change own scope');
reset role;

-- --------------------------------------------------- assigned coordinator --
select pg_temp.login_as('00000000-0000-4000-8000-0000000000c2');
set local role authenticated;
select results_eq('select name from public.condominiums order by name', array['Condo X'],
  'BR-04: assigned coordinator sees only assigned condominium');
reset role;

-- ------------------------------------------------------------ supervisor --
select pg_temp.login_as('00000000-0000-4000-8000-0000000000b1');
set local role authenticated;
select results_eq('select name from public.condominiums', array['Condo X'],
  'BR-02: supervisor sees only assigned condominium');
select is((select count(*)::int from public.profiles), 1, 'supervisor reads only own profile');
select is((select count(*)::int from public.user_condominiums), 1, 'supervisor reads only own assignments');
select throws_ok($$update public.profiles set role = 'admin' where id = auth.uid()$$,
  '42501', null, 'BR-16: supervisor cannot self-promote');
select throws_ok($$update public.profiles set email = 'x@y.z' where id = auth.uid()$$,
  '42501', null, 'supervisor cannot change email (no column grant)');
select throws_ok($$insert into public.user_condominiums values (auth.uid(), '11111111-0000-4000-8000-00000000000b')$$,
  '42501', null, 'supervisor cannot self-assign a condominium');
select throws_ok($$insert into public.condominiums (name) values ('rogue')$$,
  '42501', null, 'supervisor cannot create condominiums');
select is_empty($$update public.profiles set full_name = 'hijack' where id = '00000000-0000-4000-8000-0000000000a1' returning id$$,
  'supervisor cannot update another profile');
select lives_ok($$update public.profiles set preferred_locale = 'en' where id = auth.uid()$$,
  'BR-52: supervisor changes own language');
select is((select preferred_locale from public.profiles where id = auth.uid()), 'en', 'own language persisted');
select is_empty($$update public.profiles set preferred_locale = 'es' where id = '00000000-0000-4000-8000-0000000000c1' returning id$$,
  'supervisor cannot change another user''s language (RLS hides the row)');
select is((select count(*)::int from public.audit_log), 0, 'supervisor cannot read audit_log');
reset role;
select is((select preferred_locale from public.profiles where id = '00000000-0000-4000-8000-0000000000c1'),
  'pt-BR', 'other users'' language preferences unchanged');

-- ---------------------------------------------------- deactivated account --
select pg_temp.login_as('00000000-0000-4000-8000-0000000000b2');
set local role authenticated;
select is((select count(*)::int from public.condominiums), 0, 'BR-17: deactivated user sees no condominium');
select is((select private.current_app_role()), null, 'BR-17: deactivated user has no effective role');
select results_eq('select is_active from public.profiles', array[false],
  'deactivated user can read only own (inactive) profile, so the UI can explain');
select is_empty($$update public.profiles set full_name = 'x' where id = auth.uid() returning id$$,
  'deactivated user cannot update own profile');
reset role;

-- ------------------------------------------- immediate effect of changes --
update public.profiles set is_active = false, deactivated_at = now()
  where id = '00000000-0000-4000-8000-0000000000b1';
select pg_temp.login_as('00000000-0000-4000-8000-0000000000b1');
set local role authenticated;
select is((select count(*)::int from public.condominiums), 0,
  'deactivation takes effect on the next request with the same (still valid) JWT');
reset role;

-- BR-18 holds for every writer, including server-side roles (a1 is the only active admin).
select throws_ok(
  $$update public.profiles set is_active = false, deactivated_at = now() where id = '00000000-0000-4000-8000-0000000000a1'$$,
  '23514', null, 'BR-18: last active admin cannot be deactivated (any writer)');

-- ------------------------------------------------------- audit integrity --
select throws_ok('delete from public.audit_log', '42501', null, 'BR-14b: audit_log rows cannot be deleted');

select * from finish();
rollback;
