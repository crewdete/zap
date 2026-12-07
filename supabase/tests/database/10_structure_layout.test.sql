-- =============================================================================
-- Zap Pro Connect — condominium editor reorganisation (migration 20261213100000)
-- Section layout (display only, never renumbers), versioned layout save, environment creation
-- with an optional QR Code (atomic), batch QR generation (no duplicates, per-row results).
-- Everything runs in one transaction that is rolled back.
-- =============================================================================
begin;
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
  '''{garage,ground,floor,leisure}''::level_kind[]',
  'existing and new condominiums get the standard section layout (column default)');

-- ---------------------------------------------------------------- create with layout
select pg_temp.login_as('00000000-0000-4000-8000-000000000da1');
set local role authenticated;

insert into t select 'c', public.admin_create_condominium('L Condo', null,
  '[{"kind":"floor"},{"kind":"floor"},{"kind":"ground"},{"kind":"garage"},{"kind":"leisure","name":"Piscina"}]'::jsonb,
  array['floor','ground','leisure','garage'])::text;
select is((select structure_layout::text from public.condominiums where id = (select v::uuid from t where k = 'c')),
  '{floor,ground,leisure,garage}', 'create: the requested layout is stored');
select is(pg_temp.stack((select v::uuid from t where k = 'c')),
  array['floor:2','floor:1','ground','garage:-1','leisure:Piscina'], 'create: numbering model unchanged');
select is((select structure_version from public.condominiums where id = (select v::uuid from t where k = 'c')),
  1::bigint, 'create: version 1');
select ok((select public.admin_create_condominium('L Condo 3', null, null) is not null),
  'the 3-argument admin_create_condominium still works (deployed frontend)');

select throws_ok($$select public.admin_create_condominium('X', null, null, array['floor','ground','leisure'])$$,
  '23514', 'Invalid structure layout.', 'create: a layout must list the four sections');
select throws_ok($$select public.admin_create_condominium('X', null, null, array['floor','ground','leisure','floor'])$$,
  '23514', 'Invalid structure layout.', 'create: no repeated section');
select throws_ok($$select public.admin_create_condominium('X', null, null, array['floor','ground','leisure','attic'])$$,
  '23514', 'Invalid structure layout.', 'create: unknown section refused');

-- ---------------------------------------------------------------- layout save (versioned)
select is(public.admin_save_condominium_layout((select v::uuid from t where k = 'c'),
  format('[{"id":"%s","kind":"floor"},{"id":"%s","kind":"floor"},{"kind":"ground"},{"id":"%s","kind":"garage"},{"id":"%s","kind":"leisure","name":"Piscina"}]',
         pg_temp.lid((select v::uuid from t where k = 'c'), 'floor:2'),
         pg_temp.lid((select v::uuid from t where k = 'c'), 'floor:1'),
         pg_temp.lid((select v::uuid from t where k = 'c'), 'garage:-1'),
         pg_temp.lid((select v::uuid from t where k = 'c'), 'leisure:Piscina'))::jsonb,
  array['garage','leisure','ground','floor'], 1), 2::bigint, 'save layout: returns the next version');
select is((select structure_layout::text from public.condominiums where id = (select v::uuid from t where k = 'c')),
  '{garage,leisure,ground,floor}', 'save layout: sections moved around TÉRREO');
select is(pg_temp.stack((select v::uuid from t where k = 'c')),
  array['floor:2','floor:1','ground','garage:-1','leisure:Piscina'], 'save layout: moving sections never renumbers');

-- Floors reordered (swap): ids keep their rows, numbers follow the new order.
insert into t values ('f2', pg_temp.lid((select v::uuid from t where k = 'c'), 'floor:2')::text);
select public.admin_save_condominium_layout((select v::uuid from t where k = 'c'),
  format('[{"id":"%s","kind":"floor"},{"id":"%s","kind":"floor"},{"kind":"ground"},{"id":"%s","kind":"garage"},{"kind":"garage"},{"id":"%s","kind":"leisure","name":"Piscina"}]',
         pg_temp.lid((select v::uuid from t where k = 'c'), 'floor:1'),
         pg_temp.lid((select v::uuid from t where k = 'c'), 'floor:2'),
         pg_temp.lid((select v::uuid from t where k = 'c'), 'garage:-1'),
         pg_temp.lid((select v::uuid from t where k = 'c'), 'leisure:Piscina'))::jsonb,
  array['ground','garage','floor','leisure'], 2);
select is(pg_temp.lid((select v::uuid from t where k = 'c'), 'floor:1'), (select v::uuid from t where k = 'f2'),
  'reorder: the former 2º is now 1º');
select is(pg_temp.stack((select v::uuid from t where k = 'c')),
  array['floor:2','floor:1','ground','garage:-1','garage:-2','leisure:Piscina'],
  'reorder: numbers sequential, no gaps or duplicates');

select throws_ok($$select public.admin_save_condominium_layout((select v::uuid from t where k = 'c'),
  '[{"kind":"ground"}]'::jsonb, array['ground','garage','floor','leisure'], 2)$$,
  'ZP409', null, 'save layout: a stale version is refused (concurrency)');
select throws_ok($$select public.admin_save_condominium_layout((select v::uuid from t where k = 'c'),
  '[{"kind":"ground"}]'::jsonb, array['ground','garage','floor'], 3)$$,
  '23514', 'Invalid structure layout.', 'save layout: invalid layout refused');
select is((select structure_version from public.condominiums where id = (select v::uuid from t where k = 'c')),
  3::bigint, 'refused saves change nothing');

select throws_ok($$update public.condominiums set structure_layout = '{floor,ground,garage,leisure}'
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
