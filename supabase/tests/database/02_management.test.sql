-- =============================================================================
-- Zap Pro Connect — Phase 03 database tests (pgTAP)
-- Staff status & session revocation, staff access RPCs, condominiums, environments,
-- fixed categories, templates & versioning, template links, QR Codes, audit.
-- Everything runs in one transaction that is rolled back.
-- =============================================================================
begin;
select plan(98);

-- ---------------------------------------------------------------- fixtures --
insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-0000000003a1', 'p3-adm1@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000003a2', 'p3-adm2@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000003c1', 'p3-gc@test.local',   'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000003c2', 'p3-ac@test.local',   'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000003b1', 'p3-s1@test.local',   'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000003b3', 'p3-s3@test.local',   'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000003d1', 'p3-new@test.local',  'authenticated', 'authenticated');

insert into public.condominiums (id, name, address) values
  ('33333333-0000-4000-8000-00000000000a', 'P3 Condo X', 'Rua X, 1'),
  ('33333333-0000-4000-8000-00000000000b', 'P3 Condo Y', 'Rua Y, 2');

insert into public.profiles (id, full_name, email, role) values
  ('00000000-0000-4000-8000-0000000003a1', 'Admin One',  'p3-adm1@test.local', 'admin'),
  ('00000000-0000-4000-8000-0000000003a2', 'Admin Two',  'p3-adm2@test.local', 'admin'),
  ('00000000-0000-4000-8000-0000000003c1', 'Gen Coord',  'p3-gc@test.local',   'coordinator');
insert into public.profiles (id, full_name, email, role, condominium_scope) values
  ('00000000-0000-4000-8000-0000000003c2', 'Asg Coord',  'p3-ac@test.local',   'coordinator', 'assigned'),
  ('00000000-0000-4000-8000-0000000003b1', 'Sup One',    'p3-s1@test.local',   'supervisor',  'assigned'),
  ('00000000-0000-4000-8000-0000000003b3', 'Sup Three',  'p3-s3@test.local',   'supervisor',  'assigned');
insert into public.user_condominiums (user_id, condominium_id) values
  ('00000000-0000-4000-8000-0000000003c2', '33333333-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-0000000003b1', '33333333-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-0000000003b3', '33333333-0000-4000-8000-00000000000b');

-- Only the two fixture administrators are usable during this transaction.
update public.profiles set is_active = false, deactivated_at = now(), suspended_at = null, suspension_reason = null
  where role = 'admin' and is_active and id not in
    ('00000000-0000-4000-8000-0000000003a1', '00000000-0000-4000-8000-0000000003a2');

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

-- Visible fixture condominiums for the current claims.
create function pg_temp.visible_condos() returns int language sql as $$
  select count(*)::int from public.condominiums
  where id in ('33333333-0000-4000-8000-00000000000a', '33333333-0000-4000-8000-00000000000b',
               '33333333-0000-4000-8000-00000000000c');
$$;
grant execute on function pg_temp.visible_condos() to authenticated;

-- ======================================================= session revocation ==
select pg_temp.login_as('00000000-0000-4000-8000-0000000003b1');
set local role authenticated;
select is(pg_temp.visible_condos(), 1, 'supervisor with a live session sees the assigned condominium');
reset role;

select pg_temp.login_as('00000000-0000-4000-8000-0000000003a1');
set local role authenticated;
select lives_ok($$select public.admin_revoke_staff_sessions('00000000-0000-4000-8000-0000000003b1')$$,
  'admin ends every session of a staff member');
reset role;
select is((select count(*)::int from auth.sessions where user_id = '00000000-0000-4000-8000-0000000003b1'), 0,
  'BR-54: the Auth sessions are deleted');
select isnt((select sessions_revoked_at from public.profiles where id = '00000000-0000-4000-8000-0000000003b1'),
  null, 'the revocation is recorded on the profile (audited)');

-- Same JWT as before (its session no longer exists).
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000003b1',
  'role', 'authenticated', 'session_id', gen_random_uuid())::text, true);
set local role authenticated;
select is(pg_temp.visible_condos(), 0, 'BR-54: a not-yet-expired token of a revoked session reads nothing');
select is(private.current_app_role(), null, 'BR-54: the revoked token has no effective role');
reset role;

select pg_temp.login_as('00000000-0000-4000-8000-0000000003b1');
set local role authenticated;
select is(pg_temp.visible_condos(), 1, 'ending sessions is not a block: a new sign-in works again');
reset role;

-- ============================================================ account status ==
select pg_temp.login_as('00000000-0000-4000-8000-0000000003a1');
set local role authenticated;
select throws_ok($$select public.admin_set_staff_status('00000000-0000-4000-8000-0000000003b1', 'suspended', '  ')$$,
  '23514', null, 'BR-53: suspension requires a reason');
select lives_ok($$select public.admin_set_staff_status('00000000-0000-4000-8000-0000000003b1', 'suspended', 'Férias de teste')$$,
  'BR-53: admin suspends an account with a reason');
reset role;
select ok((select suspended_at is not null and is_active and suspension_reason = 'Férias de teste'
           from public.profiles where id = '00000000-0000-4000-8000-0000000003b1'),
  'suspension is stored as a distinct, temporary state (account stays active)');
select is((select count(*)::int from auth.sessions where user_id = '00000000-0000-4000-8000-0000000003b1'), 0,
  'BR-54: suspension deletes the Auth sessions');

select pg_temp.login_as('00000000-0000-4000-8000-0000000003b1');
set local role authenticated;
select is(pg_temp.visible_condos(), 0, 'BR-53: a suspended user reads nothing, even with a fresh session');
select results_eq('select suspended_at is not null from public.profiles', array[true],
  'a suspended user can still read only their own profile (the UI explains)');
reset role;

select pg_temp.login_as('00000000-0000-4000-8000-0000000003a1');
set local role authenticated;
select lives_ok($$select public.admin_set_staff_status('00000000-0000-4000-8000-0000000003b1', 'deactivated')$$,
  'admin deactivates a suspended account');
reset role;
select ok((select not is_active and suspended_at is null and deactivated_at is not null
           from public.profiles where id = '00000000-0000-4000-8000-0000000003b1'),
  'deactivation replaces the suspension');
select pg_temp.login_as('00000000-0000-4000-8000-0000000003a1');
set local role authenticated;
select lives_ok($$select public.admin_set_staff_status('00000000-0000-4000-8000-0000000003b1', 'active')$$,
  'deactivation is reversible by an administrator');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000003b1');
set local role authenticated;
select is(pg_temp.visible_condos(), 1, 'reactivated supervisor regains exactly the assigned access');
select throws_ok($$select public.admin_set_staff_status(auth.uid(), 'active')$$,
  '42501', null, 'supervisor cannot use the status RPC');
select throws_ok($$update public.profiles set suspended_at = now(), suspension_reason = 'x' where id = auth.uid()$$,
  '42501', null, 'supervisor cannot change own status columns');
select throws_ok($$update public.profiles set email = 'other@test.local' where id = auth.uid()$$,
  '42501', null, 'supervisor cannot change own email');
reset role;

select pg_temp.login_as('00000000-0000-4000-8000-0000000003a1');
set local role authenticated;
select throws_ok($$select public.admin_set_staff_status(auth.uid(), 'suspended', 'x')$$,
  '42501', null, 'BR-55: an administrator cannot suspend themselves');
select throws_ok($$select public.admin_set_staff_access(auth.uid(), 'coordinator', 'all', '{}')$$,
  '42501', null, 'BR-55: an administrator cannot change their own role');
select lives_ok($$select public.admin_set_staff_status('00000000-0000-4000-8000-0000000003a2', 'suspended', 'Teste')$$,
  'an administrator can suspend another administrator');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000003a2');
set local role authenticated;
select is(private.is_admin(), false, 'a suspended administrator has no administrator rights');
reset role;
select throws_ok(
  $$update public.profiles set suspended_at = now(), suspension_reason = 'x' where id = '00000000-0000-4000-8000-0000000003a1'$$,
  '23514', null, 'BR-18: the last usable administrator cannot be suspended (any writer)');
update public.profiles set suspended_at = null, suspension_reason = null where id = '00000000-0000-4000-8000-0000000003a2';

-- ============================================================== staff access ==
select pg_temp.login_as('00000000-0000-4000-8000-0000000003a1');
set local role authenticated;
select lives_ok($$select public.admin_set_staff_access('00000000-0000-4000-8000-0000000003b1', 'supervisor', 'all',
  array['33333333-0000-4000-8000-00000000000a', '33333333-0000-4000-8000-00000000000b']::uuid[])$$,
  'admin assigns a second condominium to a supervisor');
reset role;
select is((select condominium_scope::text from public.profiles where id = '00000000-0000-4000-8000-0000000003b1'),
  'assigned', 'BR-02: a supervisor is always scope assigned, whatever the request says');
select pg_temp.login_as('00000000-0000-4000-8000-0000000003b1');
set local role authenticated;
select is(pg_temp.visible_condos(), 2, 'the supervisor now sees both assigned condominiums');
reset role;

select pg_temp.login_as('00000000-0000-4000-8000-0000000003a1');
set local role authenticated;
select public.admin_set_staff_access('00000000-0000-4000-8000-0000000003b1', 'supervisor', 'assigned', '{}');
reset role;
select throws_ok('set constraints all immediate', '23514', null,
  'BR-56: an active supervisor cannot be left without condominiums (checked at commit)');
set constraints all deferred;
select pg_temp.login_as('00000000-0000-4000-8000-0000000003a1');
set local role authenticated;
select public.admin_set_staff_access('00000000-0000-4000-8000-0000000003b1', 'supervisor', 'assigned',
  array['33333333-0000-4000-8000-00000000000a']::uuid[]);
reset role;
select lives_ok('set constraints all immediate', 'with one condominium the supervisor is valid again');
set constraints all deferred;

select pg_temp.login_as('00000000-0000-4000-8000-0000000003a1');
set local role authenticated;
select lives_ok($$select public.admin_set_staff_access('00000000-0000-4000-8000-0000000003c2', 'coordinator', 'all', '{}')$$,
  'admin turns an assigned coordinator into a general coordinator');
insert into public.condominiums (id, name) values ('33333333-0000-4000-8000-00000000000c', 'P3 Condo Z (new)');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000003c2');
set local role authenticated;
select is(pg_temp.visible_condos(), 3, 'BR-06: the general coordinator sees a condominium created afterwards');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000003a1');
set local role authenticated;
select public.admin_set_staff_access('00000000-0000-4000-8000-0000000003c2', 'coordinator', 'assigned',
  array['33333333-0000-4000-8000-00000000000b']::uuid[]);
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000003c2');
set local role authenticated;
select results_eq('select name from public.condominiums where name like ''P3 %''', array['P3 Condo Y'],
  'BR-04: back to specific condominiums, the coordinator sees only those');
reset role;

select pg_temp.login_as('00000000-0000-4000-8000-0000000003a1');
set local role authenticated;
select lives_ok($$select public.admin_set_staff_access('00000000-0000-4000-8000-0000000003b3', 'admin', 'assigned', '{}')$$,
  'admin promotes a supervisor to administrator');
reset role;
select ok((select role = 'admin' and condominium_scope = 'all' from public.profiles where id = '00000000-0000-4000-8000-0000000003b3')
  and not exists (select 1 from public.user_condominiums where user_id = '00000000-0000-4000-8000-0000000003b3'),
  'BR-01/BR-20: a promoted administrator has scope all and no assignments');

select pg_temp.login_as('00000000-0000-4000-8000-0000000003c1');
set local role authenticated;
select throws_ok($$select public.admin_set_staff_access('00000000-0000-4000-8000-0000000003b1', 'admin', 'all', '{}')$$,
  '42501', null, 'a general coordinator cannot change anyone''s access');
select throws_ok($$select public.admin_create_staff_profile('00000000-0000-4000-8000-0000000003d1', 'X', 'p3-new@test.local', null, 'supervisor', 'assigned', array['33333333-0000-4000-8000-00000000000a']::uuid[])$$,
  '42501', null, 'a coordinator cannot create staff');
select is((select count(*)::int from public.admin_staff_auth_status()), 0, 'non-admins get no Auth status data');
reset role;

select pg_temp.login_as('00000000-0000-4000-8000-0000000003a1');
set local role authenticated;
select lives_ok($$select public.admin_create_staff_profile('00000000-0000-4000-8000-0000000003d1', ' New Person ', 'P3-New@Test.Local', '', 'supervisor', null, array['33333333-0000-4000-8000-00000000000a']::uuid[])$$,
  'admin creates a staff profile with its assignments in one call');
select ok((select count(*) from public.admin_staff_auth_status()) >= 7, 'admins read sign-in facts of staff');
select lives_ok($$insert into public.user_condominiums (user_id, condominium_id) values ('00000000-0000-4000-8000-0000000003d1', '33333333-0000-4000-8000-00000000000c')$$,
  'admins may also add a single assignment directly (RLS: admin only)');
reset role;
select ok((select full_name = 'New Person' and email = 'p3-new@test.local' and role = 'supervisor'
             and condominium_scope = 'assigned' and created_by = '00000000-0000-4000-8000-0000000003a1'
           from public.profiles where id = '00000000-0000-4000-8000-0000000003d1'),
  'the new profile is normalised and attributed to the administrator');
select ok(exists (select 1 from public.audit_log where table_name = 'profiles' and action = 'insert'
                  and record_id = '00000000-0000-4000-8000-0000000003d1'
                  and actor_id = '00000000-0000-4000-8000-0000000003a1'),
  'staff creation is audited with the responsible administrator');

-- ============================================================ condominiums ==
select pg_temp.login_as('00000000-0000-4000-8000-0000000003a1');
set local role authenticated;
select throws_ok($$insert into public.condominiums (name, address) values (' p3 condo x ', 'RUA X, 1')$$,
  '23505', null, 'a duplicate condominium (same name and address) is rejected');
select lives_ok($$insert into public.condominiums (name, address) values ('P3 Condo X', 'Outra rua, 9')$$,
  'the same name at another address is allowed');
select lives_ok($$update public.condominiums set is_active = false, archived_at = now() where id = '33333333-0000-4000-8000-00000000000c'$$,
  'admin deactivates a condominium');
select throws_ok($$insert into public.environments (condominium_id, name) values ('33333333-0000-4000-8000-00000000000c', 'Hall')$$,
  '23514', null, 'no new environments in an inactive condominium');
select throws_ok($$insert into public.user_condominiums (user_id, condominium_id) values ('00000000-0000-4000-8000-0000000003b1', '33333333-0000-4000-8000-00000000000c')$$,
  '23514', null, 'no new assignments to an inactive condominium');
reset role;

-- ============================================================ environments ==
-- Fixed ids for readability: inserted as the table owner (clients cannot choose ids).
insert into public.environments (id, condominium_id, name, location, sort_order) values
  ('44444444-0000-4000-8000-0000000000e1', '33333333-0000-4000-8000-00000000000a', 'Garagem', 'Subsolo 1', 1),
  ('44444444-0000-4000-8000-0000000000e2', '33333333-0000-4000-8000-00000000000a', 'Piscina', null, 2),
  ('44444444-0000-4000-8000-0000000000e3', '33333333-0000-4000-8000-00000000000b', 'Garagem', null, 1);
select pg_temp.login_as('00000000-0000-4000-8000-0000000003a1');
set local role authenticated;
select lives_ok($$insert into public.environments (condominium_id, name, location, resident_guidance, sort_order)
  values ('33333333-0000-4000-8000-00000000000b', 'Academia', '2º andar', 'Ex.: equipamento quebrado', 5)$$,
  'admin creates an environment with location and resident guidance');
select throws_ok($$insert into public.environments (condominium_id, name) values ('33333333-0000-4000-8000-00000000000a', ' GARAGEM ')$$,
  '23505', null, 'duplicate environment name inside a condominium is rejected');
select throws_ok($$update public.environments set condominium_id = '33333333-0000-4000-8000-00000000000b' where id = '44444444-0000-4000-8000-0000000000e1'$$,
  '42501', null, 'the condominium of an environment cannot be changed (no column privilege)');
select throws_ok($$delete from public.environments where id = '44444444-0000-4000-8000-0000000000e1'$$,
  '42501', null, 'environments are never deleted');
reset role;
select throws_ok($$update public.environments set condominium_id = '33333333-0000-4000-8000-00000000000b' where id = '44444444-0000-4000-8000-0000000000e1'$$,
  '23514', null, 'not even server-side: an environment never moves to another condominium');

select pg_temp.login_as('00000000-0000-4000-8000-0000000003b1');
set local role authenticated;
select results_eq($$select name from public.environments where id::text like '44444444%' order by name$$,
  array['Garagem', 'Piscina'], 'supervisor sees only the environments of the assigned condominium');
select throws_ok($$insert into public.environments (condominium_id, name) values ('33333333-0000-4000-8000-00000000000a', 'Rogue')$$,
  '42501', null, 'supervisor cannot create environments');
select is_empty($$update public.environments set name = 'x' where id = '44444444-0000-4000-8000-0000000000e1' returning id$$,
  'supervisor cannot edit environments');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000003c2');
set local role authenticated;
select results_eq($$select name from public.environments where id::text like '44444444%'$$, array['Garagem'],
  'cross-condominium isolation: the assigned coordinator sees only Condo Y''s environment');
reset role;

-- ========================================================== fixed categories ==
select results_eq('select label from public.manifestation_categories() order by sort_order',
  array['SOLICITAR REFORÇO NA LIMPEZA', 'SOLICITAR ATENÇÃO NA ZELADORIA', 'SUGERIR UMA MELHORIA', 'REGISTRAR UM ELOGIO'],
  'BR-35: exactly the four fixed categories, in order');
select is((select count(*)::int from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'manifestation_category'),
  4, 'BR-35: the category type has exactly four values');

-- ================================================================ templates ==
select pg_temp.login_as('00000000-0000-4000-8000-0000000003a1');
set local role authenticated;
select throws_ok($$select public.admin_create_template('Bad', null,
  '{"schema_version":1,"title":"T","observation_label":"Obs","confirmation_message":"Ok","categories":["X"]}')$$,
  '23514', null, 'BR-35: a template cannot define categories');
select throws_ok($$select public.admin_create_template('Bad', null,
  '{"schema_version":1,"observation_label":"Obs","confirmation_message":"Ok"}')$$,
  '23514', null, 'a template needs a title');
select lives_ok($$select set_config('p3.t1', public.admin_create_template('P3 Garagem', 'Para garagens',
  '{"schema_version":1,"title":"Garagem","intro":"Conte-nos","observation_label":"Observação","confirmation_message":"Obrigado"}')::text, true)$$,
  'admin creates a template');
select lives_ok($$select set_config('p3.t2', public.admin_create_template('P3 Piscina', null,
  '{"schema_version":1,"title":"Piscina","observation_label":"Observação","confirmation_message":"Obrigado"}')::text, true)$$,
  'admin creates a second template');
select throws_ok($$select public.admin_create_template(' p3 garagem ', null,
  '{"schema_version":1,"title":"T","observation_label":"O","confirmation_message":"C"}')$$,
  '23505', null, 'template names are unique');
reset role;
select ok((select t.current_version_id = v.id and v.version_number = 1 and v.apply_mode = 'initial'
           from public.qr_templates t join public.qr_template_versions v on v.template_id = t.id
           where t.id = current_setting('p3.t1')::uuid),
  'the first version is created and current');
select throws_ok($$update public.qr_template_versions set definition = definition where template_id = current_setting('p3.t1')::uuid$$,
  '42501', null, 'BR-26: versions are immutable, even server-side');

select pg_temp.login_as('00000000-0000-4000-8000-0000000003c1');
set local role authenticated;
select is((select count(*)::int from public.qr_templates), 0, 'coordinators cannot read templates (admin only)');
select throws_ok($$select public.admin_create_template('Rogue', null,
  '{"schema_version":1,"title":"T","observation_label":"O","confirmation_message":"C"}')$$,
  '42501', null, 'coordinators cannot create templates');
reset role;

-- ====================================================== links and QR codes ==
select pg_temp.login_as('00000000-0000-4000-8000-0000000003a1');
set local role authenticated;
select throws_ok($$insert into public.qr_codes (environment_id, template_id) values ('44444444-0000-4000-8000-0000000000e1', current_setting('p3.t1')::uuid)$$,
  '23503', null, 'BR-58: a QR Code needs a template linked to its environment');
insert into public.qr_template_environments (template_id, environment_id) values
  (current_setting('p3.t1')::uuid, '44444444-0000-4000-8000-0000000000e1'),
  (current_setting('p3.t1')::uuid, '44444444-0000-4000-8000-0000000000e3');
select lives_ok($$insert into public.qr_codes (environment_id, template_id, label) values
  ('44444444-0000-4000-8000-0000000000e1', current_setting('p3.t1')::uuid, 'P3 Portão'),
  ('44444444-0000-4000-8000-0000000000e1', current_setting('p3.t1')::uuid, 'P3 Rampa')$$,
  'admin creates two QR Codes for the same environment');
select throws_ok($$insert into public.qr_codes (environment_id, template_id, public_token) values ('44444444-0000-4000-8000-0000000000e1', current_setting('p3.t1')::uuid, 'AAAAAAAAAAAAAAAAAAAAAA')$$,
  '42501', null, 'clients cannot choose the public token');
reset role;
select set_config('p3.q1', (select id::text from public.qr_codes where label = 'P3 Portão'), true);
select set_config('p3.q2', (select id::text from public.qr_codes where label = 'P3 Rampa'), true);
select ok((select bool_and(public_token ~ '^[A-Za-z0-9_-]{22}$') and count(distinct public_token) = 2
           from public.qr_codes where label like 'P3 %'),
  'BR-08: tokens are 22-character URL-safe random strings, distinct');
select ok((select bool_and(condominium_id = '33333333-0000-4000-8000-00000000000a'
                     and template_version_id = (select current_version_id from public.qr_templates where id = current_setting('p3.t1')::uuid))
           from public.qr_codes where label like 'P3 %'),
  'condominium comes from the environment and the version from the template');
select set_config('p3.token1', (select public_token from public.qr_codes where id = current_setting('p3.q1')::uuid), true);
select throws_ok($$update public.qr_codes set public_token = 'BBBBBBBBBBBBBBBBBBBBBB' where id = current_setting('p3.q1')::uuid$$,
  '23514', null, 'BR-08: the token never changes, even server-side');
select throws_ok($$update public.qr_codes set environment_id = '44444444-0000-4000-8000-0000000000e2' where id = current_setting('p3.q1')::uuid$$,
  '23514', null, 'BR-08: a QR Code is never re-pointed to another place');

select pg_temp.login_as('00000000-0000-4000-8000-0000000003a1');
set local role authenticated;
select throws_ok($$select public.admin_save_template_version(current_setting('p3.t1')::uuid,
  '{"schema_version":1,"title":"Garagem v2","observation_label":"Observação","confirmation_message":"Obrigado"}')$$,
  '23514', null, 'BR-10: with linked QR Codes the administrator must choose how to apply the change');
select is(public.admin_save_template_version(current_setting('p3.t1')::uuid,
  '{"schema_version":1,"title":"Garagem v2","observation_label":"Observação","confirmation_message":"Obrigado"}', 'new_only'),
  2, 'BR-10: "only new QR Codes" creates version 2');
reset role;
select ok((select bool_and(v.version_number = 1) from public.qr_codes q join public.qr_template_versions v on v.id = q.template_version_id
           where q.label like 'P3 %'),
  'BR-10: existing QR Codes keep version 1 (not silently changed)');
select pg_temp.login_as('00000000-0000-4000-8000-0000000003a1');
set local role authenticated;
insert into public.qr_codes (environment_id, template_id, label) values
  ('44444444-0000-4000-8000-0000000000e3', current_setting('p3.t1')::uuid, 'P3 Hall Y');
reset role;
select is((select v.version_number from public.qr_codes q join public.qr_template_versions v on v.id = q.template_version_id
           where q.label = 'P3 Hall Y'), 2, 'a QR Code created afterwards uses version 2');

select pg_temp.login_as('00000000-0000-4000-8000-0000000003a1');
set local role authenticated;
select is(public.admin_save_template_version(current_setting('p3.t1')::uuid,
  '{"schema_version":1,"title":"Garagem v3","observation_label":"Observação","confirmation_message":"Obrigado"}', 'all_existing'),
  3, 'BR-10: "all linked QR Codes" creates version 3');
select throws_ok($$select public.admin_save_template_version(current_setting('p3.t1')::uuid,
  '{"schema_version":1,"title":"Garagem v3","observation_label":"Observação","confirmation_message":"Obrigado"}', 'all_existing')$$,
  '23514', null, 'saving identical content is rejected');
reset role;
select ok((select bool_and(v.version_number = 3) and count(*) = 3 from public.qr_codes q
           join public.qr_template_versions v on v.id = q.template_version_id where q.template_id = current_setting('p3.t1')::uuid),
  'BR-10: every QR Code of the template now uses version 3');
select is((select qr_codes_updated from public.qr_template_versions
           where template_id = current_setting('p3.t1')::uuid and version_number = 3), 3,
  'the version records how many QR Codes it was applied to');
select is((select array_agg(version_number || ':' || apply_mode order by version_number) from public.qr_template_versions
           where template_id = current_setting('p3.t1')::uuid),
  array['1:initial', '2:new_only', '3:all_existing'], 'the full version history is preserved');
select is((select public_token from public.qr_codes where id = current_setting('p3.q1')::uuid),
  current_setting('p3.token1'), 'BR-08: template edits never change the QR token');

select pg_temp.login_as('00000000-0000-4000-8000-0000000003a1');
set local role authenticated;
select throws_ok($$delete from public.qr_template_environments where template_id = current_setting('p3.t1')::uuid and environment_id = '44444444-0000-4000-8000-0000000000e1'$$,
  '23503', null, 'a template link used by QR Codes cannot be removed');
select throws_ok($$select public.admin_set_qr_code_template(current_setting('p3.q2')::uuid, current_setting('p3.t2')::uuid)$$,
  '23503', null, 'a QR Code cannot switch to a template not linked to its environment');
insert into public.qr_template_environments (template_id, environment_id) values (current_setting('p3.t2')::uuid, '44444444-0000-4000-8000-0000000000e1');
select lives_ok($$select public.admin_set_qr_code_template(current_setting('p3.q2')::uuid, current_setting('p3.t2')::uuid)$$,
  'a QR Code switches to another linked template (current version)');
update public.environments set name = 'Garagem coberta', location = 'Subsolo 2' where id = '44444444-0000-4000-8000-0000000000e1';
select lives_ok($$update public.qr_codes set is_active = false, deactivated_at = now(), deactivation_reason = 'Adesivo danificado' where id = current_setting('p3.q2')::uuid$$,
  'admin deactivates a QR Code');
select throws_ok($$delete from public.qr_codes where id = current_setting('p3.q2')::uuid$$,
  '42501', null, 'QR Codes are never deleted');
update public.environments set is_active = false, archived_at = now() where id = '44444444-0000-4000-8000-0000000000e2';
insert into public.qr_template_environments (template_id, environment_id) values (current_setting('p3.t1')::uuid, '44444444-0000-4000-8000-0000000000e2');
select throws_ok($$insert into public.qr_codes (environment_id, template_id) values ('44444444-0000-4000-8000-0000000000e2', current_setting('p3.t1')::uuid)$$,
  '23514', null, 'no new QR Codes for an inactive environment');
reset role;
select ok((select public_token = current_setting('p3.token1') and environment_id = '44444444-0000-4000-8000-0000000000e1'
           from public.qr_codes where id = current_setting('p3.q1')::uuid),
  'renaming the environment keeps the QR Code identity and link');
select is((select count(*)::int from public.qr_codes where label like 'P3 %'), 3,
  'deactivations keep every QR record');

select pg_temp.login_as('00000000-0000-4000-8000-0000000003b1');
set local role authenticated;
select is((select count(*)::int from public.qr_codes), 0, 'supervisors cannot read QR Codes (admin only in Phase 03)');
reset role;
set local role anon;
select throws_ok('select * from public.qr_codes', '42501', null, 'anon cannot read QR Codes');
select throws_ok('select * from public.environments', '42501', null, 'anon cannot read environments');
reset role;

-- =================================================================== audit ==
select ok((select count(*) >= 3 from public.audit_log
           where table_name = 'qr_codes' and action = 'update'
             and actor_id = '00000000-0000-4000-8000-0000000003a1'
             and 'template_version_id' = any (changed_fields)),
  'BR-14a: re-pointed QR Codes are audited with the administrator and changed fields');
select ok(exists (select 1 from public.audit_log where table_name = 'environments' and action = 'update'
                  and record_id = '44444444-0000-4000-8000-0000000000e1' and old_data ->> 'name' = 'Garagem'
                  and new_data ->> 'name' = 'Garagem coberta'),
  'environment edits are audited with before/after data');

select * from finish();
rollback;
