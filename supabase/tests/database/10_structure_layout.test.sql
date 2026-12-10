-- =============================================================================
-- Zap Pro Connect — condominium editor reorganisation (migration 20261213100000)
-- Section layout (top to bottom; numbers follow the actual position), versioned layout save,
-- environment creation
-- with an optional QR Code (atomic), batch QR generation (no duplicates, per-row results).
-- Everything runs in one transaction that is rolled back.
-- =============================================================================
begin;
-- Default environments per new level (20261214100000) are covered by 11_default_environments;
-- this file keeps testing the structure rules on levels without automatic children.
alter table public.condominium_levels disable trigger condominium_levels_default_environment;
select no_plan();

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-000000000da1', 'l-adm@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000dc1', 'l-c1@test.local',  'authenticated', 'authenticated');
insert into public.profiles (id, full_name, username, role) values
  ('00000000-0000-4000-8000-000000000da1', 'L Admin', 'l-adm', 'admin'),
  ('00000000-0000-4000-8000-000000000dc1', 'L Coord', 'l-coord', 'coordinator');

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

-- Labels of a condominium's levels: vertical stack top → bottom, then leisure.
create function pg_temp.stack(p uuid) returns text[] language sql as $$
  select array_agg(case kind when 'ground' then 'ground'
                             when 'leisure' then 'leisure:' || name
                             else kind || ':' || number end
                   order by (kind = 'leisure'), position desc, sort_order)
  from public.condominium_level_labels where condominium_id = p;
$$;
grant execute on function pg_temp.stack(uuid) to authenticated;

create function pg_temp.lid(p uuid, lbl text) returns uuid language sql as $$
  select id from public.condominium_level_labels
  where condominium_id = p
    and case kind when 'ground' then 'ground' when 'leisure' then 'leisure:' || name
                  else kind || ':' || number end = lbl;
$$;
grant execute on function pg_temp.lid(uuid, text) to authenticated;

create temp table t (k text primary key, v text);
grant all on t to authenticated;

-- ---------------------------------------------------------------- existing rows
select is((select column_default from information_schema.columns
            where table_schema = 'public' and table_name = 'condominiums'
              and column_name = 'structure_layout'),
  '''{floor,ground,garage,leisure}''::level_kind[]',
  'default layout is the real building, top to bottom: floors, TÉRREO, garages, leisure');
select is((select count(*) from public.condominium_levels
            where is_active and ((kind = 'floor' and position <= 0) or (kind = 'garage' and position >= 0))),
  0::bigint, 'existing rows already match the default layout (no level moved by the migration)');

-- ---------------------------------------------------------------- create with layout
select pg_temp.login_as('00000000-0000-4000-8000-000000000da1');
set local role authenticated;

insert into t select 'c', public.admin_create_condominium('L Condo', null,
  '[{"kind":"floor"},{"kind":"floor"},{"kind":"ground"},{"kind":"garage"},{"kind":"leisure","name":"Piscina"}]'::jsonb,
  array['floor','ground','leisure','garage'])::text;
select is((select structure_layout::text from public.condominiums where id = (select v::uuid from t where k = 'c')),
  '{floor,ground,leisure,garage}', 'create: the requested layout is stored');
select is(pg_temp.stack((select v::uuid from t where k = 'c')),
  array['floor:2','floor:1','ground','garage:-1','leisure:Piscina'],
  'create: floors above TÉRREO are positive, the garage below it is negative');
select is((select structure_version from public.condominiums where id = (select v::uuid from t where k = 'c')),
  1::bigint, 'create: version 1');
select ok((select public.admin_create_condominium('L Condo 3', null, null) is not null),
  'the 3-argument admin_create_condominium still works (deployed frontend)');

insert into t select 'c2', public.admin_create_condominium('L Condo 2', null,
  '[{"kind":"garage"},{"kind":"floor"},{"kind":"ground"},{"kind":"leisure","name":"Salão"}]'::jsonb,
  array['garage','floor','ground','leisure'])::text;
select is(pg_temp.stack((select v::uuid from t where k = 'c2')),
  array['garage:1','floor:1','ground','leisure:Salão'],
  'create: a garage section above TÉRREO stays a garage and is numbered positively');
select throws_ok($$select public.admin_create_condominium('X', null,
  '[{"kind":"floor"},{"kind":"ground"},{"kind":"garage"}]'::jsonb, array['garage','ground','floor','leisure'])$$,
  '23514', null, 'create: levels in an order that contradicts the layout are refused');

select throws_ok($$select public.admin_create_condominium('X', null, null, array['floor','ground','leisure'])$$,
  '23514', 'Invalid structure layout.', 'create: a layout must list the four sections');
select throws_ok($$select public.admin_create_condominium('X', null, null, array['floor','ground','leisure','floor'])$$,
  '23514', 'Invalid structure layout.', 'create: no repeated section');
select throws_ok($$select public.admin_create_condominium('X', null, null, array['floor','ground','leisure','attic'])$$,
  '23514', 'Invalid structure layout.', 'create: unknown section refused');

-- ---------------------------------------------------------------- layout save (versioned)
insert into t values
  ('f2', pg_temp.lid((select v::uuid from t where k = 'c'), 'floor:2')::text),
  ('f1', pg_temp.lid((select v::uuid from t where k = 'c'), 'floor:1')::text),
  ('g1', pg_temp.lid((select v::uuid from t where k = 'c'), 'garage:-1')::text),
  ('lp', pg_temp.lid((select v::uuid from t where k = 'c'), 'leisure:Piscina')::text);

-- Garages moved from below TÉRREO to the top of the building.
select is(public.admin_save_condominium_layout((select v::uuid from t where k = 'c'),
  format('[{"id":"%s","kind":"garage"},{"id":"%s","kind":"floor"},{"id":"%s","kind":"floor"},{"kind":"ground"},{"id":"%s","kind":"leisure","name":"Piscina"}]',
         (select v from t where k = 'g1'), (select v from t where k = 'f2'),
         (select v from t where k = 'f1'), (select v from t where k = 'lp'))::jsonb,
  array['garage','floor','ground','leisure'], 1), 2::bigint, 'save layout: returns the next version');
select is((select structure_layout::text from public.condominiums where id = (select v::uuid from t where k = 'c')),
  '{garage,floor,ground,leisure}', 'save layout: garage section stored above TÉRREO');
select is(pg_temp.stack((select v::uuid from t where k = 'c')),
  array['garage:1','floor:2','floor:1','ground','leisure:Piscina'],
  'save layout: numbers follow the actual position (the former GARAGEM -1 is now GARAGEM 1; floors still start at 1, BR-108)');
select is((select kind::text from public.condominium_levels where id = (select v::uuid from t where k = 'g1')),
  'garage', 'save layout: the moved level is still a garage (same row, category unchanged)');

-- Moved back below TÉRREO, floors swapped and a second garage added.
select public.admin_save_condominium_layout((select v::uuid from t where k = 'c'),
  format('[{"id":"%s","kind":"floor"},{"id":"%s","kind":"floor"},{"kind":"ground"},{"id":"%s","kind":"garage"},{"kind":"garage"},{"id":"%s","kind":"leisure","name":"Piscina"}]',
         (select v from t where k = 'f1'), (select v from t where k = 'f2'),
         (select v from t where k = 'g1'), (select v from t where k = 'lp'))::jsonb,
  array['floor','ground','garage','leisure'], 2);
select is(pg_temp.lid((select v::uuid from t where k = 'c'), 'floor:1'), (select v::uuid from t where k = 'f2'),
  'reorder: the former 2º is now 1º');
select is(pg_temp.lid((select v::uuid from t where k = 'c'), 'garage:-1'), (select v::uuid from t where k = 'g1'),
  'save layout: back below TÉRREO the garage is negative again');
select is(pg_temp.stack((select v::uuid from t where k = 'c')),
  array['floor:2','floor:1','ground','garage:-1','garage:-2','leisure:Piscina'],
  'reorder: numbers sequential on each side of TÉRREO, no gaps or duplicates');

-- Category never changes; the order must match the layout.
select throws_ok(format($$select public.admin_save_condominium_layout(%L,
  '[{"id":"%s","kind":"floor"},{"kind":"ground"}]'::jsonb, array['floor','ground','garage','leisure'], 3)$$,
  (select v from t where k = 'c'), (select v from t where k = 'g1')),
  'P0002', null, 'save layout: a garage cannot be saved as a floor (category never changes)');
select throws_ok(format($$select public.admin_save_condominium_layout(%L,
  '[{"id":"%s","kind":"floor"},{"id":"%s","kind":"floor"},{"kind":"ground"},{"id":"%s","kind":"garage"},{"id":"%s","kind":"leisure","name":"Piscina"}]'::jsonb,
  array['garage','ground','floor','leisure'], 3)$$,
  (select v from t where k = 'c'), (select v from t where k = 'f1'), (select v from t where k = 'f2'),
  (select v from t where k = 'g1'), (select v from t where k = 'lp')),
  '23514', null, 'save layout: levels in an order that contradicts the layout are refused');
select throws_ok($$select public.admin_save_condominium_layout((select v::uuid from t where k = 'c'),
  '[{"kind":"ground"}]'::jsonb, array['ground','garage','floor','leisure'], 2)$$,
  'ZP409', null, 'save layout: a stale version is refused (concurrency)');
select throws_ok($$select public.admin_save_condominium_layout((select v::uuid from t where k = 'c'),
  '[{"kind":"ground"}]'::jsonb, array['ground','garage','floor'], 3)$$,
  '23514', 'Invalid structure layout.', 'save layout: invalid layout refused');
select is((select structure_version from public.condominiums where id = (select v::uuid from t where k = 'c')),
  3::bigint, 'refused saves change nothing');
select is((select structure_layout::text from public.condominiums where id = (select v::uuid from t where k = 'c')),
  '{floor,ground,garage,leisure}', 'refused saves leave the layout untouched');

select throws_ok($$update public.condominiums set structure_layout = '{garage,ground,floor,leisure}'
                    where id = (select v::uuid from t where k = 'c')$$,
  '42501', null, 'the layout cannot be written directly');

-- ---------------------------------------------------------------- environment + optional QR
insert into t select 'e1', (public.admin_create_environment(
  pg_temp.lid((select v::uuid from t where k = 'c'), 'floor:2'), '  Hall  ', 'Ao lado do elevador') ->> 'environment_id');
select is((select (name, location, level_id = pg_temp.lid((select v::uuid from t where k = 'c'), 'floor:2'))::text
             from public.environments where id = (select v::uuid from t where k = 'e1')),
  '(Hall,"Ao lado do elevador",t)', 'environment: created under the fixed parent, name trimmed');
select is((select count(*) from public.qr_codes where environment_id = (select v::uuid from t where k = 'e1')),
  0::bigint, 'environment: no QR Code by default');

insert into t select 'e2', (public.admin_create_environment(
  pg_temp.lid((select v::uuid from t where k = 'c'), 'garage:-1'), 'Portão', null, true, 'Entrada') ::text);
select ok(((select v::jsonb from t where k = 'e2') ->> 'qr_code_id') is not null, 'environment + QR: QR id returned');
select is((select (q.label, q.is_active, q.condominium_id = e.condominium_id, q.public_token ~ '^[A-Za-z0-9_-]{22}$')::text
             from public.qr_codes q join public.environments e on e.id = q.environment_id
            where q.id = ((select v::jsonb from t where k = 'e2') ->> 'qr_code_id')::uuid),
  '(Entrada,t,t,t)', 'environment + QR: permanent token, same condominium, active');

select throws_ok($$select public.admin_create_environment(
  pg_temp.lid((select v::uuid from t where k = 'c'), 'floor:2'), 'hall', null, true)$$,
  '23505', null, 'environment: duplicate name under the same parent refused');
select is((select count(*) from public.qr_codes q join public.environments e on e.id = q.environment_id
            where e.level_id = pg_temp.lid((select v::uuid from t where k = 'c'), 'floor:2')),
  0::bigint, 'environment + QR: a refused environment leaves no QR Code behind');
select throws_ok($$select public.admin_create_environment(
  pg_temp.lid((select v::uuid from t where k = 'c'), 'floor:1'), 'Sala', null, true, repeat('x', 121))$$,
  '23514', null, 'environment + QR: invalid QR label refuses the whole operation');
select is((select count(*) from public.environments
             where name = 'Sala' and condominium_id = (select v::uuid from t where k = 'c')), 0::bigint,
  'environment + QR: nothing created when the QR part fails');
select throws_ok($$select public.admin_create_environment(gen_random_uuid(), 'X')$$,
  '23503', null, 'environment: unknown parent refused');
select lives_ok($$select public.admin_create_environment(
  pg_temp.lid((select v::uuid from t where k = 'c'), 'floor:1'), 'Hall')$$,
  'environment: the same name under another parent is allowed');

-- ---------------------------------------------------------------- batch QR
insert into t select 'e3', (public.admin_create_environment(
  pg_temp.lid((select v::uuid from t where k = 'c'), 'ground'), 'Recepção') ->> 'environment_id');
insert into t select 'e4', (public.admin_create_environment(
  pg_temp.lid((select v::uuid from t where k = 'c'), 'ground'), 'Inativo') ->> 'environment_id');
update public.environments set is_active = false, archived_at = now() where id = (select v::uuid from t where k = 'e4');
insert into t select 'e2env', id::text from public.environments
  where name = 'Portão' and condominium_id = (select v::uuid from t where k = 'c');

create temp table r as
select * from public.admin_generate_qr_codes(array[
  (select v::uuid from t where k = 'e1'),
  (select v::uuid from t where k = 'e2env'),
  (select v::uuid from t where k = 'e3'),
  (select v::uuid from t where k = 'e1'),
  (select v::uuid from t where k = 'e4')], 'Lote');

select is((select array_agg(status order by environment_id = (select v::uuid from t where k = 'e4'),
                                          environment_id = (select v::uuid from t where k = 'e3'),
                                          environment_id = (select v::uuid from t where k = 'e2env'))
             from r),
  array['created','existing','created','failed'], 'batch: one row per distinct environment with its result');
select is((select error_code from r where status = 'failed'), '23514', 'batch: failure carries its error code');
select is((select count(*) from public.qr_codes where environment_id = (select v::uuid from t where k = 'e1') and is_active),
  1::bigint, 'batch: a repeated id creates a single code');
select is((select count(*) from public.qr_codes where environment_id = (select v::uuid from t where k = 'e2env')),
  1::bigint, 'batch: an environment with an active QR Code is not duplicated');
select is((select qr_code_id from r where status = 'existing'),
  ((select v::jsonb from t where k = 'e2') ->> 'qr_code_id')::uuid, 'batch: existing code returned');
select is((select count(*) from public.admin_generate_qr_codes(array[(select v::uuid from t where k = 'e1'),
                                                                     (select v::uuid from t where k = 'e3')])
            where status = 'existing'), 2::bigint, 'batch: running it again creates nothing');
select is((select count(*) from public.admin_generate_qr_codes('{}'::uuid[])), 0::bigint, 'batch: empty request');
select throws_ok($$select * from public.admin_generate_qr_codes(array_fill(gen_random_uuid(), array[301]))$$,
  '23514', null, 'batch: size limit');

-- ---------------------------------------------------------------- one active QR Code per environment
insert into t select 'q2', qr_code_id::text from public.qr_codes q, lateral (select q.id as qr_code_id) x
  where q.environment_id = (select v::uuid from t where k = 'e2env') and q.is_active;
insert into t select 'tok2', public_token from public.qr_codes where id = (select v::uuid from t where k = 'q2');
select throws_ok($$insert into public.qr_codes (environment_id, label)
                   values ((select v::uuid from t where k = 'e2env'), 'Segundo')$$,
  '23505', null, 'single creation: a second active QR Code for the environment is refused');
select is((select (count(*), bool_and(public_token = (select v from t where k = 'tok2')))::text
             from public.qr_codes where environment_id = (select v::uuid from t where k = 'e2env')),
  '(1,t)', 'single creation: the existing QR Code is unchanged and still the only one');
-- History is kept: once deactivated, a new active code may be created; re-activating the old
-- one while the new one is active is refused.
select lives_ok($$update public.qr_codes set is_active = false, deactivated_at = now()
                   where id = (select v::uuid from t where k = 'q2')$$, 'deactivate the existing code');
select lives_ok($$insert into public.qr_codes (environment_id, label)
                   values ((select v::uuid from t where k = 'e2env'), 'Novo')$$,
  'a new active code after the old one was deactivated');
select throws_ok($$update public.qr_codes set is_active = true, deactivated_at = null
                   where id = (select v::uuid from t where k = 'q2')$$,
  '23505', null, 're-activation: refused while another code of the environment is active');
select is((select count(*) from public.qr_codes where environment_id = (select v::uuid from t where k = 'e2env')),
  2::bigint, 'the inactive (historical) code is kept');
select is((select count(*) from public.qr_codes
            where environment_id = (select v::uuid from t where k = 'e2env') and is_active),
  1::bigint, 'exactly one active code');
select is((select status from public.admin_generate_qr_codes(array[(select v::uuid from t where k = 'e2env')])),
  'existing', 'batch: an environment with an active code reports it, never duplicates');
select is((select count(*) from pg_indexes where indexname = 'qr_codes_one_active_per_environment'),
  1::bigint, 'enforced by the database: partial unique index on active codes');

-- ---------------------------------------------------------------- non-admins
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-000000000dc1');
set local role authenticated;
select throws_ok($$select public.admin_save_condominium_layout((select v::uuid from t where k = 'c'),
  '[{"kind":"ground"}]'::jsonb, array['ground','garage','floor','leisure'], 3)$$,
  '42501', null, 'coordinator: cannot save a layout');
select throws_ok($$select public.admin_create_environment(gen_random_uuid(), 'X')$$,
  '42501', null, 'coordinator: cannot create environments');
select throws_ok($$select * from public.admin_generate_qr_codes(array[gen_random_uuid()])$$,
  '42501', null, 'coordinator: cannot generate QR Codes');
reset role;

set local role anon;
select throws_ok($$select * from public.admin_generate_qr_codes(array[gen_random_uuid()])$$,
  '42501', null, 'anonymous: no access');
reset role;

select * from finish();
rollback;
