-- =============================================================================
-- Zap Pro Connect 1.6.0 — Condominium Master QR Code (BR-114).
-- Creation (exactly one per condominium, atomic, idempotent backfill, environment QR Codes
-- unchanged), database rules (scope, one Master per condominium, identity immutable, no
-- direct creation through the API), resolution (condominium name, no environment, scope),
-- condominium-level submissions (manifestation / occurrence without an environment),
-- Encarregado permissions, notifications, views, dashboard, system log, permanent deletion.
-- Everything runs in one transaction that is rolled back.
-- =============================================================================
begin;
select no_plan();

-- a1 admin · s1 encarregado of A · s3 encarregado of B · c2 coordinator of B
insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-0000000016a1', 'm-a1@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000016b1', 'm-s1@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000016b3', 'm-s3@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000016c2', 'm-c2@test.local', 'authenticated', 'authenticated');
insert into public.profiles (id, full_name, username, role) values
  ('00000000-0000-4000-8000-0000000016a1', 'M Admin', 'm-a1', 'admin');
insert into public.profiles (id, full_name, username, role, condominium_scope) values
  ('00000000-0000-4000-8000-0000000016b1', 'M Sup A', 'm-s1', 'supervisor', 'assigned'),
  ('00000000-0000-4000-8000-0000000016b3', 'M Sup B', 'm-s3', 'supervisor', 'assigned'),
  ('00000000-0000-4000-8000-0000000016c2', 'M Coord B', 'm-c2', 'coordinator', 'assigned');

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
create temp table t (k text primary key, v uuid);
grant all on t to authenticated, service_role;
create function pg_temp.v(key text) returns uuid language sql as $$ select v from t where k = key $$;
create function pg_temp.master(p uuid) returns public.qr_codes language sql security definer as $$
  select * from public.qr_codes where condominium_id = p and scope = 'condominium';
$$;
create function pg_temp.vis_occ(p uuid) returns int language sql as $$
  select count(*)::int from public.occurrences where id = p;
$$;
grant execute on function pg_temp.v(text), pg_temp.master(uuid), pg_temp.vis_occ(uuid) to authenticated;

-- Every QR Code that existed before this file (the database's own, e.g. E2E fixtures): their
-- identity is compared at the end.
create temp table before_all as
  select id, public_token, condominium_id, environment_id, scope, is_active, created_at from public.qr_codes;

-- ======================================================================= 1. creation ==
select pg_temp.login_as('00000000-0000-4000-8000-0000000016a1');
set local role authenticated;
insert into t values ('a', public.admin_create_condominium('Mallorca', null,
  '[{"kind":"floor"},{"kind":"floor"},{"kind":"ground"},{"kind":"garage"}]'::jsonb,
  array['floor','ground','garage','leisure']));
insert into t values ('b', public.admin_create_condominium('Ibiza', null,
  '[{"kind":"floor"},{"kind":"ground"}]'::jsonb, array['floor','ground','garage','leisure']));
reset role;

select is((select count(*)::int from public.qr_codes where condominium_id = pg_temp.v('a') and scope = 'condominium'),
  1, 'creation: a new condominium has exactly one Master QR Code');
select ok((select environment_id is null and is_active and label is null and length(public_token) = 22
                  and created_by = '00000000-0000-4000-8000-0000000016a1'
             from pg_temp.master(pg_temp.v('a'))),
  'creation: the Master QR Code has no environment, is active, has its own token and records its creator');
select is((select count(*)::int from public.qr_codes where condominium_id = pg_temp.v('a') and scope = 'environment'),
  4, 'creation: the default environment QR Codes are unchanged (one per level)');
select is((select count(*)::int from public.qr_codes q join public.environments e on e.id = q.environment_id
            where q.condominium_id = pg_temp.v('a') and q.scope = 'environment' and e.is_default and q.is_active),
  4, 'creation: every default environment still has its own active QR Code');
select is((select count(*)::int from public.environments where condominium_id = pg_temp.v('a')),
  4, 'creation: no environment is created for the Master QR Code');
select is((select count(*)::int from public.condominium_levels where condominium_id = pg_temp.v('a')),
  4, 'creation: the structure (levels) is unchanged');
select is((select count(*)::int from public.qr_codes where condominium_id = pg_temp.v('b') and scope = 'condominium'),
  1, 'creation: the second condominium has its own Master QR Code');
select ok((pg_temp.master(pg_temp.v('a'))).id <> (pg_temp.master(pg_temp.v('b'))).id
          and (pg_temp.master(pg_temp.v('a'))).public_token <> (pg_temp.master(pg_temp.v('b'))).public_token,
  'creation: Master QR Codes of different condominiums are independent (id and token)');
-- Direct insert (the way older fixtures and the trigger create condominiums) also gets one.
insert into public.condominiums (id, name) values ('16160000-0000-4000-8000-00000000000d', 'Menorca');
insert into t values ('d', '16160000-0000-4000-8000-00000000000d');
select is((select count(*)::int from public.qr_codes where condominium_id = pg_temp.v('d') and scope = 'condominium'),
  1, 'creation: a condominium inserted directly gets its Master QR Code in the same statement');

-- Atomic: if the Master QR Code cannot be created, the condominium is not created either.
create function pg_temp.break_master() returns trigger language plpgsql as $$
begin
  if new.scope = 'condominium' then raise exception 'simulated failure' using errcode = 'P0001'; end if;
  return new;
end;
$$;
create trigger zz_break before insert on public.qr_codes for each row execute function pg_temp.break_master();
select throws_ok($$insert into public.condominiums (name) values ('Formentera')$$, 'P0001', null,
  'creation is atomic: a failure creating the Master QR Code rolls back the condominium');
drop trigger zz_break on public.qr_codes;
select is((select count(*)::int from public.condominiums where name = 'Formentera'), 0,
  'creation is atomic: no condominium without its Master QR Code');

-- Idempotent backfill: running it again creates nothing.
select is((select count(*)::int from public.condominiums c
            where not exists (select 1 from public.qr_codes q where q.condominium_id = c.id and q.scope = 'condominium')),
  0, 'backfill: every condominium has a Master QR Code');
create temp table masters_before as select id, public_token, condominium_id from public.qr_codes where scope = 'condominium';
insert into public.qr_codes (condominium_id, scope, created_by)
select c.id, 'condominium', c.created_by from public.condominiums c
 where not exists (select 1 from public.qr_codes q where q.condominium_id = c.id and q.scope = 'condominium')
on conflict (condominium_id) where scope = 'condominium' do nothing;
select ok(not exists (select id, public_token, condominium_id from public.qr_codes where scope = 'condominium'
                      except select * from masters_before)
          and not exists (select * from masters_before
                          except select id, public_token, condominium_id from public.qr_codes where scope = 'condominium'),
  'backfill: running it again changes and duplicates nothing');

-- =================================================================== 2. database rules ==
select throws_ok(format($$insert into public.qr_codes (condominium_id, scope) values (%L, 'condominium')$$, pg_temp.v('a')),
  '23505', null, 'at most one Master QR Code per condominium');
select throws_ok(format($$insert into public.qr_codes (condominium_id, scope, environment_id) values (%L, 'condominium',
    (select id from public.environments where condominium_id = %L limit 1))$$, pg_temp.v('a'), pg_temp.v('a')),
  '23514', null, 'a Master QR Code cannot have an environment');
select throws_ok($$insert into public.qr_codes (scope) values ('environment')$$,
  '23514', null, 'an environment QR Code without an environment is refused');
select throws_ok($$insert into public.qr_codes (condominium_id, scope) values (gen_random_uuid(), 'condominium')$$,
  '23514', null, 'a Master QR Code needs an existing condominium');
select throws_ok(format($$update public.qr_codes set scope = 'environment' where id = %L$$, (pg_temp.master(pg_temp.v('a'))).id),
  '23514', null, 'the scope of a QR Code cannot change');
select throws_ok(format($$update public.qr_codes set condominium_id = %L where id = %L$$, pg_temp.v('b'), (pg_temp.master(pg_temp.v('a'))).id),
  '23514', null, 'a Master QR Code cannot move to another condominium');
select throws_ok(format($$update public.qr_codes set public_token = 'AAAAAAAAAAAAAAAAAAAAAA' where id = %L$$, (pg_temp.master(pg_temp.v('a'))).id),
  '23514', null, 'the token of a Master QR Code cannot change');
select throws_ok(format($$update public.qr_codes set scope = 'condominium', environment_id = null
    where id = (select id from public.qr_codes where condominium_id = %L and scope = 'environment' limit 1)$$, pg_temp.v('a')),
  '23514', null, 'an environment QR Code cannot become a Master QR Code');
select is((select count(*)::int from public.qr_codes where condominium_id = pg_temp.v('a') and scope = 'condominium'),
  1, 'the one-active-QR-per-environment and one-Master rules still hold');
-- Through the API (as ADM): no Master QR Code can be created or reassigned by hand.
select pg_temp.login_as('00000000-0000-4000-8000-0000000016a1');
set local role authenticated;
select throws_ok(format($$insert into public.qr_codes (condominium_id, scope) values (%L, 'condominium')$$, pg_temp.v('a')),
  '42501', null, 'the API cannot create a Master QR Code (scope is not writable)');
select throws_ok(format($$update public.qr_codes set scope = 'environment' where id = %L$$, (pg_temp.master(pg_temp.v('a'))).id),
  '42501', null, 'the API cannot change the scope of a QR Code');
select is((select count(*)::int from public.qr_codes where condominium_id = pg_temp.v('a') and scope = 'condominium'),
  1, 'ADM sees the Master QR Code (scope readable)');
reset role;
-- A coordinator does not see QR Codes (unchanged rule).
select pg_temp.login_as('00000000-0000-4000-8000-0000000016c2');
set local role authenticated;
select is((select count(*)::int from public.qr_codes where scope = 'condominium'), 0,
  'non-ADM users do not see Master QR Codes');
reset role;

-- ======================================================================= 3. resolution ==
select ok((select r.condominium_id = pg_temp.v('a') and r.environment_id is null and r.level_id is null
             from private.public_qr((pg_temp.master(pg_temp.v('a'))).public_token) r),
  'resolver: the Master token resolves to its condominium, with no environment or level');
select is(public.public_form_resolve((pg_temp.master(pg_temp.v('a'))).public_token) ->> 'environment', 'Mallorca',
  'public form: the condominium name is shown where the environment name normally appears');
select ok((select f ->> 'condominium' = 'Mallorca' and f ->> 'scope' = 'condominium' and f -> 'level' = 'null'::jsonb
                  and jsonb_array_length(f -> 'categories') = 4 and f -> 'limits' is not null
             from public.public_form_resolve((pg_temp.master(pg_temp.v('a'))).public_token) f),
  'public form: scope condominium, no level, same categories and limits');
select ok((select f ->> 'scope' = 'environment' and f ->> 'environment' = e.name and f -> 'level' <> 'null'::jsonb
             from public.qr_codes q join public.environments e on e.id = q.environment_id,
                  lateral public.public_form_resolve(q.public_token) f
            where q.condominium_id = pg_temp.v('a') and q.scope = 'environment' limit 1),
  'public form: an environment QR Code still shows its environment and level');
-- Deactivation and the condominium status are respected.
update public.qr_codes set is_active = false, deactivated_at = now() where id = (pg_temp.master(pg_temp.v('b'))).id;
select is(public.public_form_resolve((pg_temp.master(pg_temp.v('b'))).public_token), null,
  'resolver: a deactivated Master QR Code does not open the form');
update public.qr_codes set is_active = true, deactivated_at = null where id = (pg_temp.master(pg_temp.v('b'))).id;
select isnt(public.public_form_resolve((pg_temp.master(pg_temp.v('b'))).public_token), null,
  'resolver: reactivated, the same token opens the form again');
update public.condominiums set is_active = false, archived_at = now() where id = pg_temp.v('b');
select is(public.public_form_resolve((pg_temp.master(pg_temp.v('b'))).public_token), null,
  'resolver: the Master QR Code of an inactive condominium does not open the form');
update public.condominiums set is_active = true, archived_at = null where id = pg_temp.v('b');
-- Renaming the condominium: same token, the form shows the new name.
create temp table m_ibiza as select * from pg_temp.master(pg_temp.v('b'));
update public.condominiums set name = 'Ibiza Sul' where id = pg_temp.v('b');
select ok((select q.public_token = m.public_token and q.id = m.id and q.condominium_id = m.condominium_id
             from pg_temp.master(pg_temp.v('b')) q, m_ibiza m)
          and public.public_form_resolve((select public_token from m_ibiza)) ->> 'environment' = 'Ibiza Sul',
  'renaming the condominium keeps the Master token; the form shows the current name');

-- ==================================================== 4. condominium-level submissions ==
insert into public.user_condominiums (user_id, condominium_id) values
  ('00000000-0000-4000-8000-0000000016b1', pg_temp.v('a')),
  ('00000000-0000-4000-8000-0000000016b3', pg_temp.v('b')),
  ('00000000-0000-4000-8000-0000000016c2', pg_temp.v('b'));
set local role service_role;
select lives_ok(format($$select public.public_form_submit(%L, 'caretaking_attention', 'Portão travado',
  '16160000-0000-4000-8000-0000000000f1', null)$$, (pg_temp.master(pg_temp.v('a'))).public_token),
  'a resident submits through the Master QR Code');
select lives_ok(format($$select public.public_form_submit(%L, 'compliment', 'Equipe excelente',
  '16160000-0000-4000-8000-0000000000f2', null)$$, (pg_temp.master(pg_temp.v('a'))).public_token),
  'a compliment through the Master QR Code');
reset role;
insert into t select 'm1', id from public.manifestations where submission_key = '16160000-0000-4000-8000-0000000000f1';
insert into t select 'm2', id from public.manifestations where submission_key = '16160000-0000-4000-8000-0000000000f2';
insert into t select 'o1', id from public.occurrences where manifestation_id = pg_temp.v('m1');

select ok((select m.condominium_id = pg_temp.v('a') and m.environment_id is null and m.environment_name is null
                  and m.level_id is null and m.level_kind is null and m.qr_code_id = (pg_temp.master(pg_temp.v('a'))).id
             from public.manifestations m where m.id = pg_temp.v('m1')),
  'submission: belongs to the condominium, no environment or level invented, the Master QR Code recorded');
select ok((select o.condominium_id = pg_temp.v('a') and o.environment_id is null and o.supervisor_status = 'notified'
             from public.occurrences o where o.id = pg_temp.v('o1')),
  'submission: the occurrence is created for the condominium, without an environment');
select is((select count(*)::int from public.environments where condominium_id = pg_temp.v('a')), 4,
  'submission: no environment was created');
select throws_ok(format($$insert into public.manifestations (protocol, condominium_id, environment_id, qr_code_id, environment_name, category, submission_key)
    values ('ZZZZ-0000', %L, null, %L, 'Inventado', 'compliment', gen_random_uuid())$$, pg_temp.v('a'), (pg_temp.master(pg_temp.v('a'))).id),
  '23514', null, 'an environment name without an environment is refused');
-- Notifications: the condominium's staff only (Encarregado of A yes, of B no).
select ok(exists (select 1 from public.notifications where occurrence_id = pg_temp.v('o1')
                   and recipient_id = '00000000-0000-4000-8000-0000000016b1' and type = 'created'),
  'notifications: the Encarregado of the condominium is notified');
select ok(not exists (select 1 from public.notifications where occurrence_id = pg_temp.v('o1')
                       and recipient_id in ('00000000-0000-4000-8000-0000000016b3', '00000000-0000-4000-8000-0000000016c2')),
  'notifications: staff of another condominium are not notified');
select ok(exists (select 1 from public.notifications where manifestation_id = pg_temp.v('m2')
                   and recipient_id = '00000000-0000-4000-8000-0000000016b1'),
  'notifications: the compliment notifies the condominium''s staff');
-- Encarregado permissions are unchanged.
select pg_temp.login_as('00000000-0000-4000-8000-0000000016b3');
set local role authenticated;
select is(pg_temp.vis_occ(pg_temp.v('o1')), 0, 'permissions: an Encarregado of another condominium cannot see it');
select throws_ok(format($$select public.occurrence_assume(%L)$$, pg_temp.v('o1')), 'P0002', null,
  'permissions: nor assume it');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000016b1');
set local role authenticated;
select is(pg_temp.vis_occ(pg_temp.v('o1')), 1, 'permissions: the Encarregado of the condominium sees it');
select lives_ok(format($$select public.occurrence_assume(%L)$$, pg_temp.v('o1')),
  'workflow: the Encarregado assumes a condominium-level occurrence');
select ok((select current_environment_name = 'Mallorca' and original_environment_name = 'Mallorca'
                  and condominium_level and not location_changed and current_environment_active
                  and current_level_kind is null
             from public.occurrence_locations where occurrence_id = pg_temp.v('o1')),
  'location view: shown under the condominium name, flagged condominium-level, never "changed"');
reset role;
select ok((select o.assigned_to = '00000000-0000-4000-8000-0000000016b1' and o.supervisor_status = 'assumed'
             from public.occurrences o where o.id = pg_temp.v('o1'))
          and (select count(*) from public.occurrence_events where occurrence_id = pg_temp.v('o1')) >= 2,
  'workflow: assignment and history are recorded as for any occurrence');
select ok((select condominium_level and current_environment_name = 'Mallorca' and not location_changed
             from public.feedback where id = pg_temp.v('m2')),
  'feedback view: the compliment is listed under the condominium name');
select ok((select condominium_level and current_environment_name = 'Mallorca'
             from public.compliments where id = pg_temp.v('m2')),
  'compliments view: listed under the condominium name');
select is((select count(*)::int from public.occurrence_locations ol join public.occurrences o on o.id = ol.occurrence_id
            where o.environment_id is not null and ol.condominium_level), 0,
  'location view: environment occurrences are never flagged condominium-level');
-- System log.
select ok(exists (select 1 from public.system_logs where event = 'occurrence_received'
                   and condominium_name = 'Mallorca' and environment_name is null and protocol =
                   (select protocol from public.manifestations where id = pg_temp.v('m1'))),
  'system log: the submission is logged for the condominium, without an environment');
-- Dashboard.
select pg_temp.login_as('00000000-0000-4000-8000-0000000016a1');
set local role authenticated;
select ok((select (x ->> 'condominium_level')::boolean and x ->> 'environment' = 'Mallorca'
                  and (x ->> 'total')::int = 2 and x ->> 'environment_id' is null
             from jsonb_array_elements(public.dashboard_summary(now() - interval '1 day', now() + interval '1 day',
                    pg_temp.v('a')) -> 'by_environment') x
            where x ->> 'condominium_id' = pg_temp.v('a')::text and x ->> 'environment_id' is null),
  'dashboard: condominium-level submissions are counted in one row named after the condominium');
select is((public.dashboard_summary(now() - interval '1 day', now() + interval '1 day', pg_temp.v('a')) -> 'totals' ->> 'manifestations')::int,
  2, 'dashboard: the condominium-level submissions are counted in the totals');
select is(jsonb_array_length(public.dashboard_summary(now() - interval '1 day', now() + interval '1 day', pg_temp.v('a'),
    (select environment_id from public.qr_codes where condominium_id = pg_temp.v('a') and scope = 'environment' limit 1))
    -> 'by_environment'), 0, 'dashboard: an environment filter does not include condominium-level submissions');
reset role;

-- ===================================================================== 5. integrity ==
select ok(not exists (select * from before_all
                      except select id, public_token, condominium_id, environment_id, scope, is_active, created_at
                               from public.qr_codes),
  'integrity: every QR Code that existed before is unchanged (id, token, condominium, environment, scope, active)');
select ok(not exists (select 1 from before_all b
                      where (select r.environment_id from private.public_qr(b.public_token) r) is distinct from
                            case when b.is_active then b.environment_id end
                        and b.scope = 'environment' and b.is_active),
  'integrity: every active environment QR Code still resolves to its own environment');

-- ============================================================ 6. permanent deletion ==
create temp table d_env_qr as
  select count(*)::int as n from public.qr_codes where condominium_id = pg_temp.v('d') and scope = 'environment';
grant select on d_env_qr to authenticated;
select pg_temp.login_as('00000000-0000-4000-8000-0000000016a1');
set local role authenticated;
create temp table d_result as select public.admin_delete_condominium(pg_temp.v('d'), 'Menorca') as r;
select is((select (r ->> 'qr_codes')::int from d_result), (select n + 1 from d_env_qr),
  'deletion: the Master QR Code is counted with the condominium (TÉRREO QR Code + Master)');
reset role;
select is((select count(*)::int from public.qr_codes where condominium_id = pg_temp.v('d')), 0,
  'deletion: the Master QR Code is removed with its condominium');
select is((select count(*)::int from public.qr_codes where scope = 'condominium' and condominium_id in (pg_temp.v('a'), pg_temp.v('b'))),
  2, 'deletion: other condominiums keep their Master QR Code');

select * from finish();
rollback;
