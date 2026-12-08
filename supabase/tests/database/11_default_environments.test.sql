-- =============================================================================
-- Zap Pro Connect — default environment + QR Code per new level (migration 20261214100000).
-- Everything runs in one transaction that is rolled back.
-- =============================================================================
begin;
select no_plan();

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-000000000ea1', 'd-adm@test.local', 'authenticated', 'authenticated');
insert into public.profiles (id, full_name, username, role) values
  ('00000000-0000-4000-8000-000000000ea1', 'D Admin', 'd-adm', 'admin');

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

-- "level label = environment name (active QR Codes)" top → bottom, then leisure.
create function pg_temp.envs(p uuid) returns text[] language sql security definer as $$
  select array_agg(
           case l.kind when 'ground' then 'ground' when 'leisure' then 'leisure:' || l.name
                       else l.kind || ':' || l.number end
           || '=' || e.name || ' (' ||
           (select count(*) from public.qr_codes q where q.environment_id = e.id and q.is_active) || ')'
           order by (l.kind = 'leisure'), l.position desc, l.sort_order, e.name)
    from public.condominium_level_labels l
    join public.environments e on e.level_id = l.id and e.is_active
   where l.condominium_id = p;
$$;
grant execute on function pg_temp.envs(uuid) to authenticated;

-- Current structure as the editor sends it (top → bottom, then leisure), optionally reordered.
create function pg_temp.structure(p uuid) returns jsonb language sql security definer as $$
  select jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'name', name)
                   order by (kind = 'leisure'), position desc, sort_order)
    from public.condominium_levels where condominium_id = p and is_active;
$$;
grant execute on function pg_temp.structure(uuid) to authenticated;

create temp table t (k text primary key, v text);
grant all on t to authenticated;

select is((select count(*) from public.environments where is_default or auto_name), 0::bigint,
  'existing environments are neither default nor auto-named (no existing name changes)');

select pg_temp.login_as('00000000-0000-4000-8000-000000000ea1');
set local role authenticated;

insert into t select 'c', public.admin_create_condominium('D Condo', null,
  '[{"kind":"floor"},{"kind":"floor"},{"kind":"floor"},{"kind":"ground"},{"kind":"garage"},{"kind":"garage"},{"kind":"leisure","name":"Piscina"},{"kind":"leisure","name":"Salão"}]'::jsonb,
  array['floor','ground','garage','leisure'])::text;

select is(pg_temp.envs((select v::uuid from t where k = 'c')),
  array['floor:3=Andar 3 (1)', 'floor:2=Andar 2 (1)', 'floor:1=Andar 1 (1)', 'ground=Hall (1)',
        'garage:-1=Estacionamento G1 (1)', 'garage:-2=Estacionamento G2 (1)',
        'leisure:Piscina=Área comum (1)', 'leisure:Salão=Área comum (1)'],
  'every new level gets exactly one default environment with one active QR Code');
select is((select count(*) from public.environments e
            where e.condominium_id = (select v::uuid from t where k = 'c') and e.is_default and e.auto_name),
  8::bigint, 'the generated environments are marked default and auto-named');

-- ADM renames the default of the current 3rd floor: the custom name is kept from now on.
update public.environments e set name = 'Cobertura'
  from public.condominium_level_labels l
 where l.id = e.level_id and l.condominium_id = (select v::uuid from t where k = 'c')
   and l.kind = 'floor' and l.number = 3;
select is((select auto_name from public.environments where name = 'Cobertura'), false,
  'a rename by the ADM clears auto_name');
select is((select is_default from public.environments where name = 'Cobertura'), true,
  'it is still the level''s default environment');

-- Reorder: the top floor (Cobertura) moves to the bottom of the floors; Andar 1 adds a level.
insert into t select 'v1', (select structure_version from public.condominiums where id = (select v::uuid from t where k = 'c'))::text;
insert into t select 'env_ids_before', (select string_agg(id::text, ',' order by id) from public.environments
  where condominium_id = (select v::uuid from t where k = 'c'))::text;
insert into t select 'qr_before', (select string_agg(public_token, ',' order by public_token) from public.qr_codes
  where condominium_id = (select v::uuid from t where k = 'c'))::text;
select lives_ok(format($$select public.admin_save_condominium_layout(%L, %L::jsonb, '{floor,ground,garage,leisure}', %s)$$,
  (select v from t where k = 'c'),
  (select jsonb_build_array(s->1, s->2, s->0) || (select jsonb_agg(x) from jsonb_array_elements(s) with ordinality a(x, o) where o > 3)
     from (select pg_temp.structure((select v::uuid from t where k = 'c')) s) z),
  (select v from t where k = 'v1')), 'reorder floors');
select is(pg_temp.envs((select v::uuid from t where k = 'c')),
  array['floor:3=Andar 3 (1)', 'floor:2=Andar 2 (1)', 'floor:1=Cobertura (1)', 'ground=Hall (1)',
        'garage:-1=Estacionamento G1 (1)', 'garage:-2=Estacionamento G2 (1)',
        'leisure:Piscina=Área comum (1)', 'leisure:Salão=Área comum (1)'],
  'reordering renames auto-named defaults to the new number and keeps the custom name');
select is((select string_agg(id::text, ',' order by id) from public.environments
            where condominium_id = (select v::uuid from t where k = 'c')),
  (select v from t where k = 'env_ids_before'), 'no environment was recreated, duplicated or detached');
select is((select string_agg(public_token, ',' order by public_token) from public.qr_codes
            where condominium_id = (select v::uuid from t where k = 'c')),
  (select v from t where k = 'qr_before'), 'QR Codes unchanged by the reorder');

-- An additional manual environment, then a QR Code request for the default: never a duplicate.
insert into public.environments (condominium_id, level_id, name)
select (select v::uuid from t where k = 'c'), id, 'Depósito'
  from public.condominium_level_labels where condominium_id = (select v::uuid from t where k = 'c') and kind = 'ground';
select is((select status from public.admin_generate_qr_codes(array(
            select e.id from public.environments e join public.condominium_levels l on l.id = e.level_id
             where l.condominium_id = (select v::uuid from t where k = 'c') and l.kind = 'ground' and e.is_default)) limit 1),
  'existing', 'batch QR generation keeps the default''s single active QR Code');
select throws_ok(format($$insert into public.qr_codes (environment_id) values (%L)$$,
  (select e.id from public.environments e join public.condominium_levels l on l.id = e.level_id
    where l.condominium_id = (select v::uuid from t where k = 'c') and l.kind = 'ground' and e.is_default)),
  '23505', null, 'a second active QR Code on a default environment is refused');
select throws_ok(format($$update public.environments set is_default = true, auto_name = true where name = 'Depósito' and condominium_id = %L$$,
  (select v from t where k = 'c')), null, null, 'users cannot mark an environment as default (no column grant)');

-- Remove the bottom garage: its default environment is archived with it, QR deactivated.
insert into t select 'v2', (select structure_version from public.condominiums where id = (select v::uuid from t where k = 'c'))::text;
select lives_ok(format($$select public.admin_save_condominium_layout(%L, %L::jsonb, '{floor,ground,garage,leisure}', %s)$$,
  (select v from t where k = 'c'),
  (select jsonb_agg(x order by o) from jsonb_array_elements(pg_temp.structure((select v::uuid from t where k = 'c'))) with ordinality a(x, o) where o <> 6),
  (select v from t where k = 'v2')), 'a level whose only child is its default environment can be removed');
select is((select count(*) from public.qr_codes q join public.environments e on e.id = q.environment_id
            where e.condominium_id = (select v::uuid from t where k = 'c') and e.name = 'Estacionamento G2' and q.is_active),
  0::bigint, 'the removed level''s QR Code is deactivated (kept as history)');

-- A level with another active environment still cannot be removed.
insert into public.environments (condominium_id, level_id, name)
select (select v::uuid from t where k = 'c'), id, 'Sala técnica'
  from public.condominium_level_labels where condominium_id = (select v::uuid from t where k = 'c') and kind = 'floor' and number = 1;
insert into t select 'v3', (select structure_version from public.condominiums where id = (select v::uuid from t where k = 'c'))::text;
select throws_ok(format($$select public.admin_save_condominium_layout(%L, %L::jsonb, '{floor,ground,garage,leisure}', %s)$$,
  (select v from t where k = 'c'),
  (select jsonb_agg(x order by o) from jsonb_array_elements(pg_temp.structure((select v::uuid from t where k = 'c'))) with ordinality a(x, o)
    where (x->>'id')::uuid is distinct from (select id from public.condominium_level_labels
             where condominium_id = (select v::uuid from t where k = 'c') and kind = 'floor' and number = 1)),
  (select v from t where k = 'v3')), null, null,
  'removing a level is still refused while a non-default environment is on it');

-- Adding a floor on top creates its default with the right number.
select lives_ok(format($$select public.admin_save_condominium_layout(%L, %L::jsonb, '{floor,ground,garage,leisure}', %s)$$,
  (select v from t where k = 'c'),
  jsonb_build_array(jsonb_build_object('kind', 'floor')) || pg_temp.structure((select v::uuid from t where k = 'c')),
  (select v from t where k = 'v3')), 'add a floor on top');
select is((pg_temp.envs((select v::uuid from t where k = 'c')))[1:4],
  array['floor:4=Andar 4 (1)', 'floor:3=Andar 3 (1)', 'floor:2=Andar 2 (1)', 'floor:1=Cobertura (1)'],
  'the new floor gets "Andar 4" and its QR Code; the others keep theirs');

select * from finish();
rollback;
