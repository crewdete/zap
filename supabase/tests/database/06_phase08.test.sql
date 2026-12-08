-- =============================================================================
-- Zap Pro Connect — Phase 08 database tests (pgTAP)
-- Definitive structural model (garages below TÉRREO, floors above, independent leisure areas),
-- optimistic concurrency of structure saves, the level → environment hierarchy (mandatory
-- parent, optional children, per-parent names, no grandchildren), and original vs current
-- occurrence location for every role.
-- Everything runs in one transaction that is rolled back.
-- =============================================================================
begin;
-- Default environments per new level (20261214100000) are covered by 11_default_environments;
-- this file keeps testing the structure rules on levels without automatic children.
alter table public.condominium_levels disable trigger condominium_levels_default_environment;
select no_plan();

-- ---------------------------------------------------------------- fixtures --
-- a1 admin · c1 coordinator TODOS · c2 coordinator only A · s1 encarregado A · s2 encarregado B
insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-0000000008a1', 'p8-adm@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000008c1', 'p8-c1@test.local',  'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000008c2', 'p8-c2@test.local',  'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000008b1', 'p8-s1@test.local',  'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000008b2', 'p8-s2@test.local',  'authenticated', 'authenticated');
insert into public.condominiums (id, name) values
  ('88880000-0000-4000-8000-00000000000a', 'P8 Condo A'),
  ('88880000-0000-4000-8000-00000000000b', 'P8 Condo B');
insert into public.profiles (id, full_name, email, role) values
  ('00000000-0000-4000-8000-0000000008a1', 'P8 Admin', 'p8-adm@test.local', 'admin'),
  ('00000000-0000-4000-8000-0000000008c1', 'P8 Coord Todos', 'p8-c1@test.local', 'coordinator');
insert into public.profiles (id, full_name, email, role, condominium_scope) values
  ('00000000-0000-4000-8000-0000000008c2', 'P8 Coord A', 'p8-c2@test.local', 'coordinator', 'assigned'),
  ('00000000-0000-4000-8000-0000000008b1', 'P8 Sup A', 'p8-s1@test.local', 'supervisor', 'assigned'),
  ('00000000-0000-4000-8000-0000000008b2', 'P8 Sup B', 'p8-s2@test.local', 'supervisor', 'assigned');
insert into public.user_condominiums (user_id, condominium_id) values
  ('00000000-0000-4000-8000-0000000008c2', '88880000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-0000000008b1', '88880000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-0000000008b2', '88880000-0000-4000-8000-00000000000b');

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

-- Vertical stack top → bottom, then leisure areas in their order.
create function pg_temp.stack(p uuid) returns text[] language sql as $$
  select array_agg(case kind when 'ground' then 'ground'
                             when 'leisure' then 'leisure:' || name
                             else kind || ':' || number end
                   order by (kind = 'leisure'), position desc, sort_order)
  from public.condominium_level_labels where condominium_id = p;
$$;
grant execute on function pg_temp.stack(uuid) to authenticated;

create function pg_temp.ver(p uuid) returns bigint language sql as $$
  select structure_version from public.condominiums where id = p;
$$;
grant execute on function pg_temp.ver(uuid) to authenticated;

-- Saves condominium A with the current version.
create function pg_temp.save_a(levels text) returns bigint language sql as $$
  select public.admin_save_condominium_structure('88880000-0000-4000-8000-00000000000a', levels::jsonb,
    pg_temp.ver('88880000-0000-4000-8000-00000000000a'));
$$;
grant execute on function pg_temp.save_a(text) to authenticated;

-- id of a level of condominium A by label ('floor:2', 'garage:-1', 'ground', 'leisure:NAME').
create function pg_temp.lid(lbl text) returns uuid language sql as $$
  select id from public.condominium_level_labels
  where condominium_id = '88880000-0000-4000-8000-00000000000a'
    and case kind when 'ground' then 'ground' when 'leisure' then 'leisure:' || name
                  else kind || ':' || number end = lbl;
$$;
grant execute on function pg_temp.lid(text) to authenticated;

create function pg_temp.lv(lbl text) returns text language sql as $$
  select json_build_object('id', pg_temp.lid(lbl), 'kind', split_part(lbl, ':', 1),
                           'name', nullif(split_part(lbl, ':', 2), ''))::text;
$$;
grant execute on function pg_temp.lv(text) to authenticated;

-- ======================================================= structural ordering ==
select is(pg_temp.stack('88880000-0000-4000-8000-00000000000a'), array['ground'],
  'exactly one TÉRREO exists from creation');

select pg_temp.login_as('00000000-0000-4000-8000-0000000008a1');
set local role authenticated;
select is(pg_temp.save_a('[{"kind":"floor"},{"kind":"floor"},{"kind":"floor"},{"kind":"ground"},
  {"kind":"garage"},{"kind":"garage"},{"kind":"garage"},
  {"kind":"leisure","name":"ÁREA DE LAZER — COBERTURA"},{"kind":"leisure","name":"ÁREA DE LAZER — EXTERNA"}]'),
  2::bigint, 'a save returns the next structure version');
reset role;
select is(pg_temp.stack('88880000-0000-4000-8000-00000000000a'),
  array['floor:3', 'floor:2', 'floor:1', 'ground', 'garage:-1', 'garage:-2', 'garage:-3',
        'leisure:ÁREA DE LAZER — COBERTURA', 'leisure:ÁREA DE LAZER — EXTERNA'],
  'floors 1..n above TÉRREO, garages -1..-n below it, multiple leisure areas');
select ok(not exists (select 1 from public.condominium_level_labels where kind = 'garage' and number >= 0),
  'no positive (or zero) garage number exists anywhere');
select ok(not exists (select 1 from public.condominium_levels where is_active and kind = 'garage' and position >= 0),
  'no active garage is at or above TÉRREO anywhere');
select ok(not exists (select 1 from public.condominium_levels where is_active and kind = 'floor' and position <= 0),
  'no active floor is at or below TÉRREO anywhere');
select is((select count(*)::int from public.environments where condominium_id = '88880000-0000-4000-8000-00000000000a'), 0,
  'children are never created automatically (levels without children are valid)');

select set_config('p8.f1', pg_temp.lid('floor:1')::text, true);
select set_config('p8.f2', pg_temp.lid('floor:2')::text, true);
select set_config('p8.f3', pg_temp.lid('floor:3')::text, true);
select set_config('p8.g1', pg_temp.lid('garage:-1')::text, true);
select set_config('p8.g2', pg_temp.lid('garage:-2')::text, true);
select set_config('p8.g3', pg_temp.lid('garage:-3')::text, true);
select set_config('p8.lc', pg_temp.lid('leisure:ÁREA DE LAZER — COBERTURA')::text, true);
select set_config('p8.le', pg_temp.lid('leisure:ÁREA DE LAZER — EXTERNA')::text, true);
select set_config('p8.gr', pg_temp.lid('ground')::text, true);

create function pg_temp.j(k text, key text, nm text default null) returns text language sql as $$
  select json_build_object('id', current_setting(key), 'kind', k, 'name', nm)::text;
$$;
grant execute on function pg_temp.j(text, text, text) to authenticated;

select pg_temp.login_as('00000000-0000-4000-8000-0000000008a1');
set local role authenticated;
select throws_ok($$select pg_temp.save_a('[{"kind":"garage"},{"kind":"floor"},{"kind":"ground"}]')$$,
  '23514', null, 'a garage above TÉRREO (above a floor) is refused');
select throws_ok($$select pg_temp.save_a('[{"kind":"garage"},{"kind":"ground"}]')$$,
  '23514', null, 'a garage directly above TÉRREO is refused (no positive garage numbers)');
select throws_ok($$select pg_temp.save_a('[{"kind":"floor"},{"kind":"ground"},{"kind":"floor"}]')$$,
  '23514', null, 'a floor below TÉRREO is refused');
select throws_ok($$select pg_temp.save_a('[{"kind":"floor"},{"kind":"garage"},{"kind":"ground"}]')$$,
  '23514', null, 'a garage cannot be moved into the floor section');
select throws_ok($$select pg_temp.save_a('[{"kind":"floor"}]')$$,
  '23514', null, 'TÉRREO cannot be removed');
select throws_ok($$select pg_temp.save_a('[{"kind":"ground"},{"kind":"ground"}]')$$,
  '23514', null, 'TÉRREO cannot be duplicated');
-- Existing garage moved above TÉRREO by id: refused, nothing changes.
select throws_ok($$select pg_temp.save_a('[' || concat_ws(',', pg_temp.j('garage', 'p8.g1'), '{"kind":"ground"}') || ']')$$,
  '23514', null, 'an existing garage cannot be dragged above TÉRREO');
reset role;
select is(pg_temp.stack('88880000-0000-4000-8000-00000000000a'),
  array['floor:3', 'floor:2', 'floor:1', 'ground', 'garage:-1', 'garage:-2', 'garage:-3',
        'leisure:ÁREA DE LAZER — COBERTURA', 'leisure:ÁREA DE LAZER — EXTERNA'],
  'refused saves leave the structure untouched');
-- The vertical order is checked against the saved section layout by the deferred structure
-- trigger (at commit); made immediate here so the refusal is visible to the test.
set constraints condominium_levels_check immediate;
select throws_ok($$update public.condominium_levels set position = 1 where id = current_setting('p8.g1')::uuid$$,
  '23514', null, 'even server-side a garage row cannot leave its section''s place (garages are below TÉRREO in this layout)');
set constraints condominium_levels_check deferred;
select throws_ok($$update public.condominium_levels set position = 1 where id = current_setting('p8.gr')::uuid$$,
  '23514', null, 'TÉRREO cannot be moved, even server-side');
select throws_ok($$update public.condominium_levels set position = 9, sort_order = null where id = current_setting('p8.lc')::uuid$$,
  '23514', null, 'a leisure area never enters the vertical stack');

-- ========================================================= hierarchy (children) ==
select pg_temp.login_as('00000000-0000-4000-8000-0000000008a1');
set local role authenticated;
select lives_ok($$insert into public.environments (condominium_id, name, level_id) values
  ('88880000-0000-4000-8000-00000000000a', 'HALL', current_setting('p8.gr')::uuid),
  ('88880000-0000-4000-8000-00000000000a', 'RECEPÇÃO', current_setting('p8.gr')::uuid),
  ('88880000-0000-4000-8000-00000000000a', 'PORTARIA', current_setting('p8.gr')::uuid),
  ('88880000-0000-4000-8000-00000000000a', 'HALL', current_setting('p8.f2')::uuid),
  ('88880000-0000-4000-8000-00000000000a', 'CIRCULAÇÃO', current_setting('p8.g1')::uuid),
  ('88880000-0000-4000-8000-00000000000a', 'PISCINA', current_setting('p8.lc')::uuid),
  ('88880000-0000-4000-8000-00000000000a', 'SALÃO DE FESTAS', current_setting('p8.lc')::uuid)$$,
  'ADM creates children under TÉRREO, a floor, a garage and a leisure area');
select is((select count(*)::int from public.environments where level_id = current_setting('p8.gr')::uuid), 3,
  'a parent may have several children');
select is((select count(*)::int from public.environments where level_id = current_setting('p8.f1')::uuid), 0,
  'a parent may have zero children');
select is((select count(*)::int from public.environments where condominium_id = '88880000-0000-4000-8000-00000000000a' and lower(name) = 'hall'), 2,
  'the same child name is allowed under different parents');
select throws_ok($$insert into public.environments (condominium_id, name, level_id) values
  ('88880000-0000-4000-8000-00000000000a', ' hall ', current_setting('p8.gr')::uuid)$$,
  '23505', null, 'a duplicate child name under the same parent is refused (case/space-insensitive)');
select throws_ok($$insert into public.environments (condominium_id, name) values
  ('88880000-0000-4000-8000-00000000000a', 'SEM PAI')$$,
  '23502', null, 'a parentless child is refused (no "Todo o condomínio")');
select throws_ok($$update public.environments set level_id = null where name = 'PORTARIA' and condominium_id = '88880000-0000-4000-8000-00000000000a'$$,
  '23502', null, 'a child cannot be detached from its parent');
select throws_ok($$insert into public.environments (condominium_id, name, level_id) values
  ('88880000-0000-4000-8000-00000000000b', 'ROGUE', current_setting('p8.gr')::uuid)$$,
  '23503', null, 'a child cannot use a level of another condominium');
-- Archived children never block a new child with the same name.
update public.environments set is_active = false, archived_at = now()
  where name = 'RECEPÇÃO' and condominium_id = '88880000-0000-4000-8000-00000000000a';
select lives_ok($$insert into public.environments (condominium_id, name, level_id) values
  ('88880000-0000-4000-8000-00000000000a', 'Recepção', current_setting('p8.gr')::uuid)$$,
  'an archived child does not block a new child with the same name');
select throws_ok($$update public.environments set is_active = true, archived_at = null
  where name = 'RECEPÇÃO' and condominium_id = '88880000-0000-4000-8000-00000000000a'$$,
  '23505', null, 'reactivating an archived child that would duplicate an active sibling is refused');
-- Explicit reassignment to another parent.
select lives_ok($$update public.environments set level_id = current_setting('p8.f1')::uuid
  where name = 'PORTARIA' and condominium_id = '88880000-0000-4000-8000-00000000000a'$$,
  'ADM reassigns a child to another parent explicitly');
select lives_ok($$update public.environments set level_id = current_setting('p8.gr')::uuid
  where name = 'PORTARIA' and condominium_id = '88880000-0000-4000-8000-00000000000a'$$,
  'and back');
reset role;

select ok(not exists (select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'environments'
    and column_name in ('parent_id', 'parent_environment_id')),
  'no grandchildren: an environment can only reference a structural level, never another environment');
select is((select ccu.table_name::text from information_schema.referential_constraints rc
  join information_schema.constraint_column_usage ccu on ccu.constraint_name = rc.unique_constraint_name
  where rc.constraint_name = 'environments_level_fkey' limit 1), 'condominium_levels',
  'the parent of a child is always a structural level (no cycles possible)');
select is((select is_nullable from information_schema.columns
  where table_schema = 'public' and table_name = 'environments' and column_name = 'level_id'), 'NO',
  'every child has exactly one parent (level_id NOT NULL)');

-- Only ADM manages children.
select pg_temp.login_as('00000000-0000-4000-8000-0000000008c1');
set local role authenticated;
select throws_ok($$insert into public.environments (condominium_id, name, level_id) values
  ('88880000-0000-4000-8000-00000000000a', 'X', current_setting('p8.f1')::uuid)$$,
  '42501', null, 'a coordinator (TODOS) cannot create children');
select is_empty($$update public.environments set name = 'X' where condominium_id = '88880000-0000-4000-8000-00000000000a' returning id$$,
  'a coordinator cannot rename children');
select throws_ok($$select pg_temp.save_a('[{"kind":"ground"}]')$$, '42501', null,
  'a coordinator cannot change the structure');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000008b1');
set local role authenticated;
select throws_ok($$insert into public.environments (condominium_id, name, level_id) values
  ('88880000-0000-4000-8000-00000000000a', 'X', current_setting('p8.f1')::uuid)$$,
  '42501', null, 'an encarregado cannot create children');
select is_empty($$update public.environments set level_id = current_setting('p8.f1')::uuid where condominium_id = '88880000-0000-4000-8000-00000000000a' returning id$$,
  'an encarregado cannot reassign children');
select is((select count(*)::int from public.environments where condominium_id = '88880000-0000-4000-8000-00000000000a' and is_active), 7,
  'an encarregado of the condominium can view its children');
reset role;

-- ============================================ reordering keeps children attached ==
select set_config('p8.hall_f2', (select id::text from public.environments
  where level_id = current_setting('p8.f2')::uuid and name = 'HALL'), true);
select pg_temp.login_as('00000000-0000-4000-8000-0000000008a1');
set local role authenticated;
-- Floors f3,f1,f2 (top→bottom) · garages g3,g1,g2 (top→bottom) · leisure EXTERNA before COBERTURA.
select lives_ok($$select pg_temp.save_a('[' || concat_ws(',',
  pg_temp.j('leisure', 'p8.le', 'ÁREA DE LAZER — EXTERNA'),
  pg_temp.j('floor', 'p8.f3'), pg_temp.j('floor', 'p8.f1'), pg_temp.j('floor', 'p8.f2'),
  '{"kind":"ground"}',
  pg_temp.j('garage', 'p8.g3'), pg_temp.j('garage', 'p8.g1'), pg_temp.j('garage', 'p8.g2'),
  pg_temp.j('leisure', 'p8.lc', 'ÁREA DE LAZER — COBERTURA')) || ']')$$,
  'ADM reorders floors, garages and leisure areas');
reset role;
select is((select number from public.condominium_level_labels where id = current_setting('p8.f2')::uuid), 1,
  'the former 2º ANDAR, now lowest, is 1º ANDAR');
select is((select number from public.condominium_level_labels where id = current_setting('p8.f1')::uuid), 2,
  'the former 1º ANDAR is now 2º ANDAR');
select is((select number from public.condominium_level_labels where id = current_setting('p8.g3')::uuid), -1,
  'the former GARAGEM -3, now directly below TÉRREO, is GARAGEM -1');
select is((select number from public.condominium_level_labels where id = current_setting('p8.g2')::uuid), -3,
  'the former GARAGEM -2, now deepest, is GARAGEM -3');
select is(pg_temp.stack('88880000-0000-4000-8000-00000000000a'),
  array['floor:3', 'floor:2', 'floor:1', 'ground', 'garage:-1', 'garage:-2', 'garage:-3',
        'leisure:ÁREA DE LAZER — EXTERNA', 'leisure:ÁREA DE LAZER — COBERTURA'],
  'numbering stays sequential, gap-free and duplicate-free; leisure order changed independently');
select is((select level_id::text from public.environments where id = current_setting('p8.hall_f2')::uuid),
  current_setting('p8.f2'), 'a child stays attached to its parent when the parent is reordered');
select is((select count(*)::int from public.environments where level_id = current_setting('p8.lc')::uuid), 2,
  'leisure children stay attached when leisure areas are reordered');

-- Leisure reorder alone never changes floor or garage numbers.
create temp table p8_numbers as
  select id, number from public.condominium_level_labels
  where condominium_id = '88880000-0000-4000-8000-00000000000a' and kind in ('floor', 'garage');
select pg_temp.login_as('00000000-0000-4000-8000-0000000008a1');
set local role authenticated;
select lives_ok($$select pg_temp.save_a('[' || concat_ws(',',
  pg_temp.j('leisure', 'p8.lc', 'ÁREA DE LAZER — COBERTURA'),
  pg_temp.j('floor', 'p8.f3'), pg_temp.j('floor', 'p8.f1'), pg_temp.j('floor', 'p8.f2'),
  '{"kind":"ground"}',
  pg_temp.j('garage', 'p8.g3'), pg_temp.j('garage', 'p8.g1'), pg_temp.j('garage', 'p8.g2'),
  pg_temp.j('leisure', 'p8.le', 'ÁREA DE LAZER — EXTERNA')) || ']')$$,
  'ADM reorders only the leisure areas');
reset role;
select is((select count(*)::int from p8_numbers n join public.condominium_level_labels l on l.id = n.id
           where l.number is distinct from n.number), 0,
  'reordering leisure areas never changes floor or garage numbers');

-- Removing a parent with active children is refused; it never orphans them.
select pg_temp.login_as('00000000-0000-4000-8000-0000000008a1');
set local role authenticated;
select throws_ok($$select pg_temp.save_a('[' || concat_ws(',',
  pg_temp.j('floor', 'p8.f3'), pg_temp.j('floor', 'p8.f1'),
  '{"kind":"ground"}',
  pg_temp.j('garage', 'p8.g3'), pg_temp.j('garage', 'p8.g1'), pg_temp.j('garage', 'p8.g2'),
  pg_temp.j('leisure', 'p8.lc', 'ÁREA DE LAZER — COBERTURA'),
  pg_temp.j('leisure', 'p8.le', 'ÁREA DE LAZER — EXTERNA')) || ']')$$,
  '23503', null, 'a parent with active children cannot be removed (no orphans)');
reset role;

-- ================================================================ concurrency ==
select pg_temp.login_as('00000000-0000-4000-8000-0000000008a1');
set local role authenticated;
select throws_ok($$select public.admin_save_condominium_structure('88880000-0000-4000-8000-00000000000a',
  '[{"kind":"ground"}]', pg_temp.ver('88880000-0000-4000-8000-00000000000a') - 1)$$,
  'ZP409', null, 'a save based on a stale version is refused (no silent overwrite)');
select throws_ok($$select public.admin_save_condominium_structure('88880000-0000-4000-8000-00000000000a',
  '[{"kind":"ground"}]', null)$$,
  'ZP409', null, 'a save without a version is refused');
select throws_ok($$update public.condominiums set structure_version = 99 where id = '88880000-0000-4000-8000-00000000000a'$$,
  '42501', null, 'the version cannot be changed directly, even by ADM');
reset role;
select is(pg_temp.ver('88880000-0000-4000-8000-00000000000a'), 4::bigint,
  'only successful saves advanced the version (3 saves → 4)');

-- ======================================= original vs current occurrence location ==
insert into public.qr_codes (environment_id, label)
  values (current_setting('p8.hall_f2')::uuid, 'P8 HALL F2');
set local role service_role;
select public.public_form_submit((select public_token from public.qr_codes where label = 'P8 HALL F2'),
  'caretaking_attention', 'P8 O1', '88880000-0000-4000-8000-0000000000e1', null);
reset role;
select set_config('p8.o1', (select o.id::text from public.occurrences o join public.manifestations m on m.id = o.manifestation_id
  where m.submission_key = '88880000-0000-4000-8000-0000000000e1'), true);

select results_eq($$select original_level_kind::text, original_level_number, original_environment_name,
    current_level_kind::text, current_level_number, current_environment_name, location_changed
  from public.occurrence_locations where occurrence_id = current_setting('p8.o1')::uuid$$,
  $$values ('floor', 1, 'HALL', 'floor', 1, 'HALL', false)$$,
  'an unchanged location is reported once (location_changed = false)');

-- Reorganise: a new floor below the HALL's floor → its floor becomes 2º ANDAR.
select pg_temp.login_as('00000000-0000-4000-8000-0000000008a1');
set local role authenticated;
select lives_ok($$select pg_temp.save_a('[' || concat_ws(',',
  pg_temp.j('floor', 'p8.f3'), pg_temp.j('floor', 'p8.f1'), pg_temp.j('floor', 'p8.f2'), '{"kind":"floor"}',
  '{"kind":"ground"}',
  pg_temp.j('garage', 'p8.g3'), pg_temp.j('garage', 'p8.g1'), pg_temp.j('garage', 'p8.g2'),
  pg_temp.j('leisure', 'p8.lc', 'ÁREA DE LAZER — COBERTURA'),
  pg_temp.j('leisure', 'p8.le', 'ÁREA DE LAZER — EXTERNA')) || ']')$$,
  'ADM inserts a floor below the occurrence''s floor');
reset role;
select results_eq($$select original_level_number, current_level_number, location_changed
  from public.occurrence_locations where occurrence_id = current_setting('p8.o1')::uuid$$,
  $$values (1, 2, true)$$,
  'after reorganisation the original (1º) and current (2º) locations are both available');
select is((select level_number from public.manifestations m join public.occurrences o on o.manifestation_id = m.id
           where o.id = current_setting('p8.o1')::uuid), 1,
  'the historical submission snapshot is never rewritten');
select throws_ok($$update public.occurrence_events set note = 'x' where occurrence_id = current_setting('p8.o1')::uuid$$,
  null, null, 'historical events remain immutable');

-- Same location identity for every authorised role; none for others.
create function pg_temp.loc_as(uid uuid) returns text language plpgsql as $$
declare r text;
begin
  perform pg_temp.login_as(uid);
  execute 'set local role authenticated';
  select concat_ws('|', original_level_number, current_level_number, current_environment_name, location_changed)
    into r from public.occurrence_locations where occurrence_id = current_setting('p8.o1')::uuid;
  execute 'reset role';
  return r;
end;
$$;
select is(pg_temp.loc_as('00000000-0000-4000-8000-0000000008a1'), '1|2|HALL|t', 'ADM sees original and current location');
select is(pg_temp.loc_as('00000000-0000-4000-8000-0000000008c1'), '1|2|HALL|t', 'general coordinator (TODOS) sees the same');
select is(pg_temp.loc_as('00000000-0000-4000-8000-0000000008c2'), '1|2|HALL|t', 'restricted coordinator of the condominium sees the same');
select is(pg_temp.loc_as('00000000-0000-4000-8000-0000000008b1'), '1|2|HALL|t', 'encarregado of the condominium sees the same');
select is(pg_temp.loc_as('00000000-0000-4000-8000-0000000008b2'), null, 'an encarregado of another condominium sees nothing');
set local role anon;
select throws_ok('select * from public.occurrence_locations', '42501', null, 'anon cannot read occurrence locations');
reset role;

-- Dashboard rows and filters carry the current parent level.
select pg_temp.login_as('00000000-0000-4000-8000-0000000008c1');
set local role authenticated;
select is((select r ->> 'level_number' from jsonb_array_elements(public.dashboard_summary(now() - interval '1 day', now() + interval '1 day',
            '88880000-0000-4000-8000-00000000000a') -> 'by_environment') r limit 1), '2',
  'dashboard by_environment rows carry the current level of the environment');
select is((select count(*)::int from jsonb_array_elements(public.dashboard_filter_options() -> 'environments') e
           where e ->> 'condominium_id' = '88880000-0000-4000-8000-00000000000a' and e ->> 'name' = 'HALL'
             and e ->> 'level_kind' is not null), 2,
  'dashboard filter options distinguish two HALLs by their parent level');
reset role;

select * from finish();
rollback;
