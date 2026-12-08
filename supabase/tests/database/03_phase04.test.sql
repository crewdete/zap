-- =============================================================================
-- Zap Pro Connect — Phase 04 database tests (pgTAP)
-- TODOS for both operational roles, condominium structure (TÉRREO, floors,
-- garages, leisure areas), environment levels, public form functions,
-- manifestations, attachments slots, rate limits, isolation.
-- Everything runs in one transaction that is rolled back.
-- =============================================================================
begin;
-- Default environments per new level (20261214100000) are covered by 11_default_environments;
-- this file keeps testing the structure rules on levels without automatic children.
alter table public.condominium_levels disable trigger condominium_levels_default_environment;
select plan(76);  -- Phase 08: structure rules updated to the definitive model

-- ---------------------------------------------------------------- fixtures --
insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-0000000004a1', 'p4-adm@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000004b1', 'p4-s1@test.local',  'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000004b2', 'p4-s2@test.local',  'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000004c1', 'p4-ac@test.local',  'authenticated', 'authenticated');

insert into public.condominiums (id, name, address) values
  ('44440000-0000-4000-8000-00000000000a', 'P4 Condo A', 'Rua A, 1'),
  ('44440000-0000-4000-8000-00000000000b', 'P4 Condo B', 'Rua B, 2');

insert into public.profiles (id, full_name, email, role) values
  ('00000000-0000-4000-8000-0000000004a1', 'P4 Admin', 'p4-adm@test.local', 'admin');
insert into public.profiles (id, full_name, email, role, condominium_scope) values
  ('00000000-0000-4000-8000-0000000004b1', 'P4 Sup One', 'p4-s1@test.local', 'supervisor', 'assigned'),
  ('00000000-0000-4000-8000-0000000004b2', 'P4 Sup Two', 'p4-s2@test.local', 'supervisor', 'assigned'),
  ('00000000-0000-4000-8000-0000000004c1', 'P4 Coord',   'p4-ac@test.local', 'coordinator', 'assigned');
insert into public.user_condominiums (user_id, condominium_id) values
  ('00000000-0000-4000-8000-0000000004b1', '44440000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-0000000004b2', '44440000-0000-4000-8000-00000000000b'),
  ('00000000-0000-4000-8000-0000000004c1', '44440000-0000-4000-8000-00000000000b');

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

create function pg_temp.p4_condos() returns int language sql as $$
  select count(*)::int from public.condominiums where name like 'P4 %';
$$;
grant execute on function pg_temp.p4_condos() to authenticated;

-- Labels of a condominium: the vertical stack from top to bottom, then the leisure areas in
-- their own order, e.g. 'floor:2', 'ground', 'garage:-1', 'leisure:COBERTURA' (Phase 08 model).
create function pg_temp.stack(p uuid) returns text[] language sql as $$
  select array_agg(case kind when 'ground' then 'ground'
                             when 'leisure' then 'leisure:' || name
                             else kind || ':' || number end
                   order by (kind = 'leisure'), position desc, sort_order)
  from public.condominium_level_labels where condominium_id = p;
$$;

-- ============================================================= A3. TODOS ==
select pg_temp.login_as('00000000-0000-4000-8000-0000000004a1');
set local role authenticated;
select lives_ok($$select public.admin_set_staff_access('00000000-0000-4000-8000-0000000004b1', 'supervisor', 'all', '{}')$$,
  'A3: an encarregado can be given TODOS');
reset role;
select ok((select condominium_scope = 'all' from public.profiles where id = '00000000-0000-4000-8000-0000000004b1')
  and not exists (select 1 from public.user_condominiums where user_id = '00000000-0000-4000-8000-0000000004b1'),
  'A3: TODOS is a persistent scope; individual assignments are removed');
select pg_temp.login_as('00000000-0000-4000-8000-0000000004a1');
set local role authenticated;
insert into public.condominiums (id, name) values ('44440000-0000-4000-8000-00000000000c', 'P4 Condo C (new)');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000004b1');
set local role authenticated;
select is(pg_temp.p4_condos(), 3, 'A3: an encarregado with TODOS automatically sees a condominium created afterwards');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000004b2');
set local role authenticated;
select is(pg_temp.p4_condos(), 1, 'an encarregado with individual selection sees only the assigned condominium');
reset role;

insert into public.user_condominiums (user_id, condominium_id)
  values ('00000000-0000-4000-8000-0000000004b1', '44440000-0000-4000-8000-00000000000a');
select throws_ok('set constraints all immediate', '23514', null,
  'BR-62: TODOS and individual assignments cannot coexist (checked at commit)');
set constraints all deferred;
delete from public.user_condominiums where user_id = '00000000-0000-4000-8000-0000000004b1';

select pg_temp.login_as('00000000-0000-4000-8000-0000000004a1');
set local role authenticated;
select lives_ok($$select public.admin_set_staff_access('00000000-0000-4000-8000-0000000004b1', 'supervisor', 'assigned',
  array['44440000-0000-4000-8000-00000000000a']::uuid[])$$, 'A3: back to an individual selection');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000004b1');
set local role authenticated;
select is(pg_temp.p4_condos(), 1, 'A3: the encarregado sees only the selected condominium again');
reset role;

select pg_temp.login_as('00000000-0000-4000-8000-0000000004b1');
set local role authenticated;
select throws_ok($$select public.admin_set_staff_access('00000000-0000-4000-8000-0000000004b2', 'supervisor', 'all', '{}')$$,
  '42501', null, 'non-admins cannot grant TODOS');
select throws_ok($$update public.profiles set condominium_scope = 'all' where id = auth.uid()$$,
  '42501', null, 'BR-55: nobody grants TODOS to themselves');
reset role;

-- ========================================================= A2. structure ==
select is(pg_temp.stack('44440000-0000-4000-8000-00000000000a'), array['ground'],
  'A2: a condominium starts with exactly one TÉRREO');
select is(pg_temp.stack('44440000-0000-4000-8000-00000000000c'), array['ground'],
  'A2: a condominium created later also starts with TÉRREO');

select pg_temp.login_as('00000000-0000-4000-8000-0000000004a1');
set local role authenticated;
select lives_ok($$select public.admin_save_condominium_structure('44440000-0000-4000-8000-00000000000a',
  '[{"kind":"leisure","name":"COBERTURA"},{"kind":"floor"},{"kind":"floor"},{"kind":"floor"},
    {"kind":"ground"},{"kind":"garage"},{"kind":"garage"},{"kind":"garage"}]',
  (select structure_version from public.condominiums where id = '44440000-0000-4000-8000-00000000000a'))$$,
  'A2: admin saves floors above TÉRREO, garages below it and a leisure area');
reset role;
select is(pg_temp.stack('44440000-0000-4000-8000-00000000000a'),
  array['floor:3', 'floor:2', 'floor:1', 'ground', 'garage:-1', 'garage:-2', 'garage:-3', 'leisure:COBERTURA'],
  'A2: numbers follow position (floors 1..n upward, garages -1..-n downward, leisure unnumbered)');

-- Reorder: the top floor moves to the middle — numbering follows the new position.
select set_config('p4.f3', (select id::text from public.condominium_level_labels
  where condominium_id = '44440000-0000-4000-8000-00000000000a' and kind = 'floor' and number = 3), true);
select set_config('p4.f2', (select id::text from public.condominium_level_labels
  where condominium_id = '44440000-0000-4000-8000-00000000000a' and kind = 'floor' and number = 2), true);
select set_config('p4.f1', (select id::text from public.condominium_level_labels
  where condominium_id = '44440000-0000-4000-8000-00000000000a' and kind = 'floor' and number = 1), true);
select set_config('p4.g1', (select id::text from public.condominium_level_labels
  where condominium_id = '44440000-0000-4000-8000-00000000000a' and kind = 'garage' and number = -3), true);
select set_config('p4.gm1', (select id::text from public.condominium_level_labels
  where condominium_id = '44440000-0000-4000-8000-00000000000a' and kind = 'garage' and number = -1), true);
select set_config('p4.gm2', (select id::text from public.condominium_level_labels
  where condominium_id = '44440000-0000-4000-8000-00000000000a' and kind = 'garage' and number = -2), true);
select set_config('p4.lz', (select id::text from public.condominium_level_labels
  where condominium_id = '44440000-0000-4000-8000-00000000000a' and kind = 'leisure'), true);

create function pg_temp.save_a(levels text) returns bigint language sql as $$
  select public.admin_save_condominium_structure('44440000-0000-4000-8000-00000000000a', levels::jsonb,
    (select structure_version from public.condominiums where id = '44440000-0000-4000-8000-00000000000a'));
$$;
grant execute on function pg_temp.save_a(text) to authenticated;

create function pg_temp.lv(k text, key text) returns text language sql as $$
  select json_build_object('id', current_setting(key), 'kind', k)::text;
$$;
grant execute on function pg_temp.lv(text, text) to authenticated;

select pg_temp.login_as('00000000-0000-4000-8000-0000000004a1');
set local role authenticated;
select lives_ok($$select pg_temp.save_a('[' || concat_ws(',',
  '{"id":"' || current_setting('p4.lz') || '","kind":"leisure","name":"COBERTURA"}',
  pg_temp.lv('floor', 'p4.f2'), pg_temp.lv('floor', 'p4.f3'), pg_temp.lv('floor', 'p4.f1'),
  '{"kind":"ground"}',
  pg_temp.lv('garage', 'p4.gm2'), pg_temp.lv('garage', 'p4.gm1'), pg_temp.lv('garage', 'p4.g1')) || ']')$$,
  'A2: admin reorders floors and garages');
reset role;
select is((select number from public.condominium_level_labels where id = current_setting('p4.f3')::uuid), 2,
  'A2: the former 3º ANDAR moved down one slot is now 2º ANDAR');
select is((select number from public.condominium_level_labels where id = current_setting('p4.f2')::uuid), 3,
  'A2: the former 2º ANDAR moved up is now 3º ANDAR (never 3º, 2º)');
select is((select number from public.condominium_level_labels where id = current_setting('p4.gm2')::uuid), -1,
  'A2: reordered garages are renumbered (former -2 is now -1)');
select is(pg_temp.stack('44440000-0000-4000-8000-00000000000a'),
  array['floor:3', 'floor:2', 'floor:1', 'ground', 'garage:-1', 'garage:-2', 'garage:-3', 'leisure:COBERTURA'],
  'A2: the sequence stays consistent with no duplicated numbers');

select pg_temp.login_as('00000000-0000-4000-8000-0000000004a1');
set local role authenticated;
select throws_ok($$select pg_temp.save_a('[{"kind":"ground"},{"kind":"floor"}]')$$,
  '23514', null, 'A2: a floor below TÉRREO is refused');
select throws_ok($$select pg_temp.save_a('[{"kind":"garage"},{"kind":"floor"},{"kind":"ground"}]')$$,
  '23514', null, 'A2: a garage above a floor is refused');
select throws_ok($$select pg_temp.save_a('[{"kind":"garage"},{"kind":"ground"}]')$$,
  '23514', null, 'Phase 08: a garage directly above TÉRREO is refused (no positive garage numbers)');
select throws_ok($$select pg_temp.save_a('[{"kind":"floor"},{"kind":"ground"},{"kind":"ground"}]')$$,
  '23514', null, 'A2: TÉRREO cannot be duplicated');
select throws_ok($$select pg_temp.save_a('[{"kind":"floor"}]')$$,
  '23514', null, 'A2: TÉRREO cannot be removed');
select throws_ok($$select pg_temp.save_a('[{"kind":"leisure","name":"  "},{"kind":"ground"}]')$$,
  '23514', null, 'A2: a leisure area needs a name');
select throws_ok($$select pg_temp.save_a('[{"kind":"tower"},{"kind":"ground"}]')$$,
  '23514', null, 'A2: unknown kinds are refused');
select lives_ok($$select pg_temp.save_a('[{"kind":"floor"},{"kind":"leisure","name":"PISCINA"},{"kind":"floor"},{"kind":"ground"},{"kind":"leisure","name":"SALÃO"},{"kind":"garage"}]')$$,
  'Phase 08: leisure entries may appear anywhere in the payload (only their relative order counts)');
reset role;
select is(pg_temp.stack('44440000-0000-4000-8000-00000000000a'),
  array['floor:2', 'floor:1', 'ground', 'garage:-1', 'leisure:PISCINA', 'leisure:SALÃO'],
  'Phase 08: leisure areas are outside the vertical stack and take no floor or garage numbers');
select is((select count(*)::int from public.condominium_levels
           where condominium_id = '44440000-0000-4000-8000-00000000000a' and not is_active), 7,
  'A2: removed levels are archived, never deleted');

select pg_temp.login_as('00000000-0000-4000-8000-0000000004b1');
set local role authenticated;
select throws_ok($$select pg_temp.save_a('[{"kind":"ground"}]')$$, '42501', null,
  'A2: non-admins cannot change the structure');
select throws_ok($$insert into public.condominium_levels (condominium_id, kind, position) values ('44440000-0000-4000-8000-00000000000a', 'floor', 9)$$,
  '42501', null, 'A2: levels cannot be written directly');
select ok((select count(*) from public.condominium_level_labels where condominium_id = '44440000-0000-4000-8000-00000000000a') = 6,
  'staff with access read the structure');
select is((select count(*)::int from public.condominium_level_labels where condominium_id = '44440000-0000-4000-8000-00000000000b'), 0,
  'cross-condominium isolation: the structure of another condominium is invisible');
reset role;
set local role anon;
select throws_ok('select * from public.condominium_levels', '42501', null, 'anon cannot read levels');
reset role;
select throws_ok($$update public.condominium_levels set kind = 'floor' where kind = 'ground' and condominium_id = '44440000-0000-4000-8000-00000000000a'$$,
  '23514', null, 'the kind of a level never changes, even server-side');

-- Create with structure in one call
select pg_temp.login_as('00000000-0000-4000-8000-0000000004a1');
set local role authenticated;
select lives_ok($$select set_config('p4.d', public.admin_create_condominium('P4 Condo D', 'Rua D, 4',
  '[{"kind":"floor"},{"kind":"ground"},{"kind":"garage"}]')::text, true)$$,
  'A2: admin creates a condominium together with its structure');
select throws_ok($$select public.admin_create_condominium('P4 Condo E', null, '[{"kind":"ground"},{"kind":"floor"}]')$$,
  '23514', null, 'A2: an invalid structure rolls back the whole creation');
reset role;
select is(pg_temp.stack(current_setting('p4.d')::uuid), array['floor:1', 'ground', 'garage:-1'],
  'A2: the created condominium has the requested structure');
select is((select count(*)::int from public.condominiums where name = 'P4 Condo E'), 0,
  'A2: nothing is left behind by a refused creation');

-- ============================================================ environments ==
select set_config('p4.piscina', (select id::text from public.condominium_level_labels
  where condominium_id = '44440000-0000-4000-8000-00000000000a' and name = 'PISCINA'), true);
select set_config('p4.ground_b', (select id::text from public.condominium_levels
  where condominium_id = '44440000-0000-4000-8000-00000000000b' and kind = 'ground'), true);
select pg_temp.login_as('00000000-0000-4000-8000-0000000004a1');
set local role authenticated;
select lives_ok($$insert into public.environments (condominium_id, name, level_id) values
  ('44440000-0000-4000-8000-00000000000a', 'Piscina', current_setting('p4.piscina')::uuid)$$,
  'an environment is placed on a level');
select throws_ok($$insert into public.environments (condominium_id, name) values
  ('44440000-0000-4000-8000-00000000000a', 'Elevador social')$$,
  '23502', null, 'Phase 08: an environment without a parent level is refused');
select lives_ok($$insert into public.environments (condominium_id, name, level_id) values
  ('44440000-0000-4000-8000-00000000000a', 'Elevador social',
   (select id from public.condominium_levels where condominium_id = '44440000-0000-4000-8000-00000000000a' and kind = 'ground'))$$,
  'an environment is placed on TÉRREO');
select throws_ok($$insert into public.environments (condominium_id, name, level_id) values
  ('44440000-0000-4000-8000-00000000000a', 'Rogue', current_setting('p4.ground_b')::uuid)$$,
  '23503', null, 'an environment cannot use a level of another condominium');
select throws_ok($$select pg_temp.save_a('[{"kind":"floor"},{"kind":"ground"}]')$$,
  '23503', null, 'a level with active environments cannot be removed');
insert into public.qr_codes (environment_id, label)
  select id, 'P4 ' || split_part(name, ' ', 1) from public.environments
  where condominium_id = '44440000-0000-4000-8000-00000000000a';
reset role;
select set_config('p4.tok', (select public_token from public.qr_codes where label = 'P4 Piscina'), true);
select set_config('p4.tok2', (select public_token from public.qr_codes where label = 'P4 Elevador'), true);

-- ============================================================= public form ==
set local role anon;
select throws_ok($$select public.public_form_resolve(current_setting('p4.tok'))$$, '42501', null,
  'anon cannot call the public form functions directly (only the Edge Function can)');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000004a1');
set local role authenticated;
select throws_ok($$select public.public_form_submit(current_setting('p4.tok'), 'compliment', null, gen_random_uuid(), null)$$,
  '42501', null, 'staff cannot call the public form functions either');
reset role;

set local role service_role;
select ok((select public.public_form_resolve(current_setting('p4.tok')) ->> 'environment' = 'Piscina'
           and public.public_form_resolve(current_setting('p4.tok')) ->> 'condominium' = 'P4 Condo A'),
  'B2: the token resolves to its condominium and environment');
select is(public.public_form_resolve(current_setting('p4.tok')) -> 'level', '{"kind":"leisure","name":"PISCINA","number":null}'::jsonb,
  'B5: the level of the environment is resolved');
select is(jsonb_array_length(public.public_form_resolve(current_setting('p4.tok')) -> 'categories'), 4,
  'B3: the form always gets the four fixed categories');
select is((public.public_form_resolve(current_setting('p4.tok')) -> 'limits' ->> 'max_photos')::int, 5,
  'B8: up to five photos by default');
select is(public.public_form_resolve('not-a-token'), null, 'B2: a malformed token resolves to nothing');
select is(public.public_form_resolve('AAAAAAAAAAAAAAAAAAAAAA'), null, 'B2: an unknown token resolves to nothing');

select ok((select (public.public_form_submit(current_setting('p4.tok'), 'cleaning_reinforcement', '  Borda suja  ',
             '44440000-0000-4000-8000-0000000000f1', null) ->> 'protocol') ~ '^ZP-[0-9]{4}-[2-9A-HJ-NP-Z]{6}$'),
  'B6: a submission returns a ZP-YYMM-XXXXXX protocol');
select ok((select public.public_form_submit(current_setting('p4.tok'), 'cleaning_reinforcement', 'Borda suja',
             '44440000-0000-4000-8000-0000000000f1', null) ->> 'duplicate')::boolean,
  'B9: resubmitting the same form instance is idempotent (same receipt, no new row)');
select is((select count(*)::int from public.manifestations where qr_code_id = (select id from public.qr_codes where label = 'P4 Piscina')), 1,
  'B9: only one manifestation was stored');
select throws_ok($$select public.public_form_submit(current_setting('p4.tok2'), 'compliment', null, '44440000-0000-4000-8000-0000000000f1', null)$$,
  'ZP409', null, 'B9: a submission key cannot be replayed on another QR Code');
select lives_ok($$select public.public_form_submit(current_setting('p4.tok2'), 'compliment', null, gen_random_uuid(), '[]')$$,
  'B4: the observation is optional');
select throws_ok($$select public.public_form_submit(current_setting('p4.tok'), 'spam', null, gen_random_uuid(), null)$$,
  'ZP422', null, 'B3: an unknown category is refused');
select throws_ok($$select public.public_form_submit(current_setting('p4.tok'), 'compliment', repeat('x', 2001), gen_random_uuid(), null)$$,
  'ZP422', null, 'B8: an observation over the limit is refused');
select throws_ok($$select public.public_form_submit(current_setting('p4.tok'), 'compliment', null, gen_random_uuid(),
  '[{"id":"44440000-0000-4000-8000-0000000000aa","bytes":10}]')$$,
  'ZP422', null, 'B8: an attachment without a valid upload slot is refused');
select throws_ok($$select public.public_form_create_upload(current_setting('p4.tok'), 'photo', 'application/pdf', 'pdf', 100)$$,
  'ZP422', null, 'B8: file types outside the allow-list are refused');
select throws_ok($$select public.public_form_create_upload(current_setting('p4.tok'), 'photo', 'image/jpeg', 'jpg', 10485761)$$,
  'ZP422', null, 'B8: a photo over the size limit is refused');
select throws_ok($$select public.public_form_create_upload(current_setting('p4.tok'), 'video', 'video/mp4', 'mp4', 104857601)$$,
  'ZP422', null, 'B8: a video over the size limit is refused');
select ok((select public.public_form_create_upload(current_setting('p4.tok'), 'photo', 'image/jpeg', 'jpg', 1000) ->> 'path')
            like (select id::text from public.qr_codes where label = 'P4 Piscina') || '/%.jpg',
  'B8: an upload slot path carries no identity (QR id / random id)');
reset role;

-- Inactive associations
update public.qr_codes set is_active = false, deactivated_at = now() where label = 'P4 Elevador';
set local role service_role;
select is(public.public_form_resolve(current_setting('p4.tok2')), null, 'B2: an inactive QR Code is unavailable');
select throws_ok($$select public.public_form_submit(current_setting('p4.tok2'), 'compliment', null, gen_random_uuid(), null)$$,
  'ZP404', null, 'B2: submissions to an inactive QR Code are refused');
reset role;
update public.condominiums set is_active = false, archived_at = now() where id = '44440000-0000-4000-8000-00000000000a';
set local role service_role;
select is(public.public_form_resolve(current_setting('p4.tok')), null, 'B2: a QR Code of an inactive condominium is unavailable');
reset role;
update public.condominiums set is_active = true, archived_at = null where id = '44440000-0000-4000-8000-00000000000a';

-- Rate limits
update private.public_form_settings set submit_per_ip_per_10min = 2;
set local role service_role;
select ok(public.public_form_rate_check('203.0.113.7', 'submit') and public.public_form_rate_check('203.0.113.7', 'submit')
          and not public.public_form_rate_check('203.0.113.7', 'submit'),
  'B9: the third submission from one address within 10 minutes is rate-limited');
select ok(public.public_form_rate_check('198.51.100.9', 'submit'), 'B9: another address is not affected');
reset role;
select ok(not exists (select 1 from private.public_submission_attempts where fingerprint like '%203.0.113.7%'),
  'BR-07: addresses are stored only as a keyed hash');
update private.public_form_settings set submit_per_qr_per_10min = 1;
set local role service_role;
select throws_ok($$select public.public_form_submit(current_setting('p4.tok'), 'compliment', null, gen_random_uuid(), null)$$,
  'ZP429', null, 'B9: flood protection per QR Code');
reset role;

-- ========================================================= manifestations ==
select ok((select observation = 'Borda suja' and environment_name = 'Piscina' and level_kind = 'leisure'
             and condominium_id = '44440000-0000-4000-8000-00000000000a' and category = 'cleaning_reinforcement'
           from public.manifestations where submission_key = '44440000-0000-4000-8000-0000000000f1'),
  'B6: stored with condominium, environment, level snapshot, category and trimmed observation');
select throws_ok($$update public.manifestations set observation = 'x'$$, '42501', null,
  'manifestations are immutable');
select pg_temp.login_as('00000000-0000-4000-8000-0000000004b2');
set local role authenticated;
select is((select count(*)::int from public.manifestations), 0,
  'cross-condominium isolation: staff of another condominium see no manifestations');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-0000000004b1');
set local role authenticated;
select is((select count(*)::int from public.manifestations), 2,
  'staff with access to the condominium can read its manifestations (screens are Phase 05)');
select throws_ok($$insert into public.manifestations (protocol, condominium_id, environment_id, qr_code_id, environment_name, category, submission_key)
  values ('ZP-2612-AAAAAA', '44440000-0000-4000-8000-00000000000a', '44440000-0000-4000-8000-0000000000e1', gen_random_uuid(), 'x', 'compliment', gen_random_uuid())$$,
  '42501', null, 'staff cannot write manifestations');
reset role;
set local role anon;
select throws_ok('select * from public.manifestations', '42501', null, 'B11: no public read access to submissions');
reset role;

select * from finish();
rollback;
