-- =============================================================================
-- Zap Pro Connect 1.5.0 — existing QR Codes never change (printed stickers stay valid).
-- Before/after comparison of the stored identity of every QR Code (id, public token,
-- condominium, environment, active flag, creation time) and of what each token resolves to
-- (private.public_qr / public.public_form_resolve) across: floors reordered, floors moved
-- below and above TÉRREO, default environment renamed (automatically and by a user),
-- environments reordered (QR folders), sections reorganized, the name synchronization the
-- migrations run, new environments with and without a QR Code, and batch generation.
-- Also: "Sim" creates exactly one QR Code, "Não" none, never a duplicate.
-- Everything runs in one transaction that is rolled back.
-- =============================================================================
begin;
select no_plan();

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-0000000015a1', 'q-a1@test.local', 'authenticated', 'authenticated');
insert into public.profiles (id, full_name, username, role) values
  ('00000000-0000-4000-8000-0000000015a1', 'Q Admin', 'q-a1', 'admin');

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
create function pg_temp.lid(p uuid, lbl text) returns uuid language sql as $$
  select id from public.condominium_level_labels
  where condominium_id = p
    and case kind when 'ground' then 'ground' when 'leisure' then 'leisure:' || name
                  else kind || ':' || number end = lbl;
$$;
create function pg_temp.env(p uuid, lbl text) returns text language sql as $$
  select e.name from public.environments e where e.level_id = pg_temp.lid(p, lbl) and e.is_default and e.is_active;
$$;
-- The stored identity of every QR Code of the condominium plus what its token resolves to.
create function pg_temp.qr_state(p uuid) returns table (
  id uuid, public_token text, condominium_id uuid, environment_id uuid, is_active boolean,
  created_at timestamptz, resolves_to uuid, resolves_condo uuid)
language sql security definer as $$
  select q.id, q.public_token, q.condominium_id, q.environment_id, q.is_active, q.created_at,
         r.environment_id, r.condominium_id
    from public.qr_codes q
    left join lateral private.public_qr(q.public_token) r on true
   where q.condominium_id = p and q.scope = 'environment'; -- Master QR Codes: 16_*.test.sql
$$;
-- True when every QR Code of the snapshot is still exactly as it was (both directions).
create function pg_temp.unchanged(p uuid) returns boolean language plpgsql security definer as $$
begin
  return not exists (select * from snap except select * from pg_temp.qr_state(p))
     and not exists (select * from pg_temp.qr_state(p) s where s.id in (select id from snap)
                     except select * from snap);
end;
$$;
grant execute on function pg_temp.lid(uuid, text), pg_temp.env(uuid, text),
  pg_temp.qr_state(uuid), pg_temp.unchanged(uuid) to authenticated;
create temp table t (k text primary key, v uuid);
grant all on t to authenticated, service_role;

-- ======================================================== setup: a production-like tower ==
select pg_temp.login_as('00000000-0000-4000-8000-0000000015a1');
set local role authenticated;
insert into t values ('c', public.admin_create_condominium('Q Torre', null,
  '[{"kind":"floor"},{"kind":"floor"},{"kind":"floor"},{"kind":"ground"},{"kind":"garage"},{"kind":"leisure","name":"Piscina"}]'::jsonb,
  array['floor','ground','garage','leisure']));
insert into t values
  ('f3', pg_temp.lid((select v from t where k = 'c'), 'floor:3')),
  ('f2', pg_temp.lid((select v from t where k = 'c'), 'floor:2')),
  ('f1', pg_temp.lid((select v from t where k = 'c'), 'floor:1')),
  ('g1', pg_temp.lid((select v from t where k = 'c'), 'garage:-1')),
  ('lz', pg_temp.lid((select v from t where k = 'c'), 'leisure:Piscina'));
-- A user environment with its QR Code ("Sim"), one without ("Não").
insert into t values ('portaria', (public.admin_create_environment(
  (select v from t where k = 'f2'), 'Portaria', null, true) ->> 'environment_id')::uuid);
insert into t values ('deposito', (public.admin_create_environment(
  (select v from t where k = 'f1'), 'Depósito', null, false) ->> 'environment_id')::uuid);
reset role;

select is((select count(*)::int from public.qr_codes where environment_id = (select v from t where k = 'portaria')),
  1, 'environment created with "Sim": exactly one QR Code');
select is((select count(*)::int from public.qr_codes where environment_id = (select v from t where k = 'deposito')),
  0, 'environment created with "Não": no QR Code');
select is((select count(*)::int from public.qr_codes where condominium_id = (select v from t where k = 'c')
            and scope = 'environment'),
  7, 'setup: one QR per level default (6 levels) + Portaria');
select is((select count(*)::int from pg_temp.qr_state((select v from t where k = 'c')) where resolves_to = environment_id),
  7, 'setup: every token resolves to its own environment');

-- The "before" snapshot of the stored identity (and resolution) of every QR Code.
create temp table snap as select * from pg_temp.qr_state((select v from t where k = 'c'));
grant select on snap to authenticated;
create temp table snap_resolve as
  select s.public_token, s.environment_id from snap s;
create temp table names_before as
  select e.id, e.name from public.environments e where e.condominium_id = (select v from t where k = 'c');

-- ============================================== 1. moving an existing floor (3rd → 2nd) ==
select pg_temp.login_as('00000000-0000-4000-8000-0000000015a1');
set local role authenticated;
select ok(public.admin_save_condominium_layout((select v from t where k = 'c'),
  format('[{"id":"%s","kind":"floor"},{"id":"%s","kind":"floor"},{"id":"%s","kind":"floor"},{"kind":"ground"},{"id":"%s","kind":"garage"},{"id":"%s","kind":"leisure","name":"Piscina"}]',
         (select v from t where k = 'f2'), (select v from t where k = 'f3'), (select v from t where k = 'f1'),
         (select v from t where k = 'g1'), (select v from t where k = 'lz'))::jsonb,
  array['floor','ground','garage','leisure'], 1) = 2, 'third floor moved into the second position');
reset role;
select is((select name from public.environments where level_id = (select v from t where k = 'f3') and is_default),
  'Andar 2', 'the moved floor''s default environment is renamed "Andar 3" → "Andar 2"');
select ok(pg_temp.unchanged((select v from t where k = 'c')),
  'QR test 1: moving a floor changes no QR id, token, condominium, environment, state or resolution');

-- ============================================== 2. floors below TÉRREO, then back above ==
select pg_temp.login_as('00000000-0000-4000-8000-0000000015a1');
set local role authenticated;
select ok(public.admin_save_condominium_layout((select v from t where k = 'c'),
  format('[{"kind":"ground"},{"id":"%s","kind":"garage"},{"id":"%s","kind":"floor"},{"id":"%s","kind":"floor"},{"id":"%s","kind":"floor"},{"id":"%s","kind":"leisure","name":"Piscina"}]',
         (select v from t where k = 'g1'), (select v from t where k = 'f2'), (select v from t where k = 'f3'),
         (select v from t where k = 'f1'), (select v from t where k = 'lz'))::jsonb,
  array['ground','garage','floor','leisure'], 2) = 3, 'floors moved below TÉRREO');
reset role;
select is((select name from public.environments where level_id = (select v from t where k = 'f1') and is_default),
  'Subsolo 3', 'defaults below TÉRREO are renamed Subsolo N');
select ok(pg_temp.unchanged((select v from t where k = 'c')),
  'QR test 2a: moving floors below TÉRREO does not change QR identity');
select pg_temp.login_as('00000000-0000-4000-8000-0000000015a1');
set local role authenticated;
select ok(public.admin_save_condominium_layout((select v from t where k = 'c'),
  format('[{"id":"%s","kind":"floor"},{"id":"%s","kind":"floor"},{"id":"%s","kind":"floor"},{"kind":"ground"},{"id":"%s","kind":"garage"},{"id":"%s","kind":"leisure","name":"Piscina"}]',
         (select v from t where k = 'f3'), (select v from t where k = 'f2'), (select v from t where k = 'f1'),
         (select v from t where k = 'g1'), (select v from t where k = 'lz'))::jsonb,
  array['floor','ground','garage','leisure'], 3) = 4, 'floors moved back above TÉRREO');
reset role;
select ok(pg_temp.unchanged((select v from t where k = 'c')),
  'QR test 2b: moving floors back above TÉRREO does not change QR identity');

-- ================================================ 3/4. default environment renamed ==
select pg_temp.login_as('00000000-0000-4000-8000-0000000015a1');
set local role authenticated;
update public.environments set name = 'Hall do 1º'
 where level_id = (select v from t where k = 'f1') and is_default;
reset role;
select is((select auto_name from public.environments where level_id = (select v from t where k = 'f1') and is_default),
  false, 'a user rename turns the automatic name into a custom one');
select ok(pg_temp.unchanged((select v from t where k = 'c')),
  'QR test 3: renaming a default environment does not change its QR URL or token');
select is((select public.public_form_resolve(s.public_token) ->> 'environment'
             from snap s join public.environments e on e.id = s.environment_id
            where e.level_id = (select v from t where k = 'f1') and e.is_default),
  'Hall do 1º', 'QR test 4: the same token opens the same environment, now shown with its new name');

-- ============================== 5. QR folders reorganized (environment order, sections) ==
select pg_temp.login_as('00000000-0000-4000-8000-0000000015a1');
set local role authenticated;
update public.environments set sort_order = sort_order + 1000
 where condominium_id = (select v from t where k = 'c') and level_id = (select v from t where k = 'f2');
select ok(public.admin_save_condominium_layout((select v from t where k = 'c'),
  format('[{"id":"%s","kind":"leisure","name":"Piscina"},{"id":"%s","kind":"garage"},{"id":"%s","kind":"floor"},{"id":"%s","kind":"floor"},{"id":"%s","kind":"floor"},{"kind":"ground"}]',
         (select v from t where k = 'lz'), (select v from t where k = 'g1'), (select v from t where k = 'f3'),
         (select v from t where k = 'f2'), (select v from t where k = 'f1'))::jsonb,
  array['leisure','garage','floor','ground'], 4) = 5, 'sections reorganized (garage above the floors)');
reset role;
select ok(pg_temp.unchanged((select v from t where k = 'c')),
  'QR test 5: reorganizing environments and sections (QR folders) does not change QR identity');

-- ================== 6. what a release runs: name synchronization, new environments, batch ==
select private.sync_default_environment_names(c.id) from public.condominiums c;
select pg_temp.login_as('00000000-0000-4000-8000-0000000015a1');
set local role authenticated;
insert into t values ('novo', (public.admin_create_environment(
  (select v from t where k = 'f3'), 'Academia', null, true) ->> 'environment_id')::uuid);
-- Batch generation over environments that already have a QR Code and one that has none.
create temp table batch as select * from public.admin_generate_qr_codes(
  array[(select v from t where k = 'portaria'), (select v from t where k = 'deposito'),
        (select environment_id from snap limit 1)]);
reset role;
select is((select count(*)::int from batch where status = 'created'), 1,
  'batch generation creates a QR Code only for the environment without one');
select is((select count(*)::int from public.qr_codes
            where environment_id in (select environment_id from snap) and is_active),
  (select count(*)::int from snap where is_active), 'no environment got a second active QR Code');
select throws_ok($$insert into public.qr_codes (environment_id) values ((select v from t where k = 'portaria'))$$,
  '23505', null, 'a duplicate active QR Code for one environment is refused');
select ok(pg_temp.unchanged((select v from t where k = 'c')),
  'QR test 6: release routines (name sync, new environments, batch generation) regenerate nothing');

-- ============================== 7. every original token still resolves to its environment ==
select is((select count(*)::int from snap_resolve s
            join lateral private.public_qr(s.public_token) r on true
           where r.environment_id = s.environment_id),
  (select count(*)::int from snap_resolve), 'QR test 7: every original token resolves to its original environment');
select is((select count(*)::int from snap s where public.public_form_resolve(s.public_token) is null),
  0, 'QR test 7b: every original token still opens the resident form');
select is((select count(*)::int from snap s
            where public.public_form_resolve(s.public_token) ->> 'environment'
                  is distinct from (select name from public.environments e where e.id = s.environment_id)),
  0, 'QR test 7c: the form names the environment the QR Code was assigned to');

-- The identity itself cannot be changed, even by the table owner.
select throws_ok($$update public.qr_codes set public_token = 'AAAAAAAAAAAAAAAAAAAAAA'
                    where id = (select id from snap limit 1)$$,
  '23514', null, 'the token of an existing QR Code cannot change');
select throws_ok($$update public.qr_codes set environment_id = (select v from t where k = 'deposito')
                    where id = (select id from snap where environment_id = (select v from t where k = 'portaria'))$$,
  '23514', null, 'the environment of an existing QR Code cannot change');

select * from finish();
rollback;
