-- =============================================================================
-- Zap Pro Connect — Phase 10 database tests (pgTAP)
--  * refresh-token family revocation ends the legacy session (migration 20261210100000);
--  * per-account password lockout hook (migration 20261210100100).
-- Everything runs in one transaction that is rolled back. Deferred triggers are flushed with
-- SET CONSTRAINTS ALL IMMEDIATE (a commit does the same).
-- =============================================================================
begin;
select no_plan();

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-0000000010a1', 'p10-a@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000010a2', 'p10-b@test.local', 'authenticated', 'authenticated');

-- s1: normal rotation · s2: family revocation (reuse detection) · s3: counter-based (v2) session
insert into auth.sessions (id, user_id) values
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000010a1'),
  ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000010a1');
insert into auth.sessions (id, user_id, refresh_token_counter) values
  ('10000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-0000000010a1', 5);

insert into auth.refresh_tokens (instance_id, token, user_id, session_id, revoked, parent) values
  ('00000000-0000-0000-0000-000000000000', 'p10s1t0', '00000000-0000-4000-8000-0000000010a1', '10000000-0000-4000-8000-000000000001', false, null),
  ('00000000-0000-0000-0000-000000000000', 'p10s2t0', '00000000-0000-4000-8000-0000000010a1', '10000000-0000-4000-8000-000000000002', true, null),
  ('00000000-0000-0000-0000-000000000000', 'p10s2t1', '00000000-0000-4000-8000-0000000010a1', '10000000-0000-4000-8000-000000000002', false, 'p10s2t0'),
  ('00000000-0000-0000-0000-000000000000', 'p10s3t0', '00000000-0000-4000-8000-0000000010a1', '10000000-0000-4000-8000-000000000003', false, null);

-- ------------------------------------------------------------ 1. normal rotation is untouched
set constraints all deferred;
update auth.refresh_tokens set revoked = true where token = 'p10s1t0';
insert into auth.refresh_tokens (instance_id, token, user_id, session_id, revoked, parent) values
  ('00000000-0000-0000-0000-000000000000', 'p10s1t1', '00000000-0000-4000-8000-0000000010a1', '10000000-0000-4000-8000-000000000001', false, 'p10s1t0');
set constraints all immediate;
select ok(exists (select 1 from auth.sessions where id = '10000000-0000-4000-8000-000000000001'),
  'rotation (revoke old + insert new in one transaction) keeps the session');
select is((select count(*)::int from auth.refresh_tokens where session_id = '10000000-0000-4000-8000-000000000001'), 2,
  'rotation keeps the token chain');

-- ------------------------------------------- 2. family revocation (reuse detection) ends it
set constraints all deferred;
update auth.refresh_tokens set revoked = true, updated_at = now()
  where session_id = '10000000-0000-4000-8000-000000000002' and revoked = false;
set constraints all immediate;
select ok(not exists (select 1 from auth.sessions where id = '10000000-0000-4000-8000-000000000002'),
  'revoking the whole token family deletes the legacy session');
select is((select count(*)::int from auth.refresh_tokens where session_id = '10000000-0000-4000-8000-000000000002'), 0,
  'its refresh tokens are gone with it (no token can re-open the reuse window)');
select ok(exists (select 1 from auth.sessions where id = '10000000-0000-4000-8000-000000000001'),
  'other sessions of the same user are not affected');

-- --------------------------------------------- 3. counter-based (v2) sessions are not touched
set constraints all deferred;
update auth.refresh_tokens set revoked = true where session_id = '10000000-0000-4000-8000-000000000003';
set constraints all immediate;
select ok(exists (select 1 from auth.sessions where id = '10000000-0000-4000-8000-000000000003'),
  'v2 sessions are left to Auth (it deletes them itself on detected reuse)');

-- ------------------------------------------------------------------- 4. password lockout hook
create temporary table p10_decisions (n int, decision text, msg text);
do $$
declare r jsonb;
begin
  for i in 1..10 loop
    r := public.zpc_password_verification_attempt(
      jsonb_build_object('user_id', '00000000-0000-4000-8000-0000000010a2', 'valid', false));
    insert into p10_decisions values (i, r ->> 'decision', r ->> 'message');
  end loop;
end $$;
select is((select count(*)::int from p10_decisions where decision = 'continue'), 10,
  'the first 10 failed checks are answered normally (Auth reports invalid credentials)');

select is(public.zpc_password_verification_attempt(
    '{"user_id":"00000000-0000-4000-8000-0000000010a2","valid":true}'::jsonb) ->> 'decision',
  'reject', 'after 10 failures even the right password is refused');
select matches(public.zpc_password_verification_attempt(
    '{"user_id":"00000000-0000-4000-8000-0000000010a2","valid":false}'::jsonb) ->> 'message',
  '^ZPC_ACCOUNT_LOCKED', 'the refusal carries the marker the app translates');
select is((select count(*)::int from private.auth_password_attempts
           where user_id = '00000000-0000-4000-8000-0000000010a2'), 10,
  'attempts during the lock are not recorded (a third party cannot extend it)');

select is(public.zpc_password_verification_attempt(
    '{"user_id":"00000000-0000-4000-8000-0000000010a1","valid":true}'::jsonb) ->> 'decision',
  'continue', 'other accounts are not affected');

update private.auth_password_attempts set attempted_at = now() - interval '16 minutes'
  where user_id = '00000000-0000-4000-8000-0000000010a2';
select is(public.zpc_password_verification_attempt(
    '{"user_id":"00000000-0000-4000-8000-0000000010a2","valid":true}'::jsonb) ->> 'decision',
  'continue', 'the lock ends once the failures leave the 15-minute window');
select is((select count(*)::int from private.auth_password_attempts
           where user_id = '00000000-0000-4000-8000-0000000010a2'), 0,
  'a successful sign-in clears the failure history');

-- ------------------------------------------------------------------------ 5. privileges
select ok(not has_function_privilege('anon', 'public.zpc_password_verification_attempt(jsonb)', 'execute'),
  'anon cannot call the lockout hook');
select ok(not has_function_privilege('authenticated', 'public.zpc_password_verification_attempt(jsonb)', 'execute'),
  'authenticated cannot call the lockout hook');
select ok(has_function_privilege('supabase_auth_admin', 'public.zpc_password_verification_attempt(jsonb)', 'execute'),
  'Supabase Auth can call the lockout hook');
select ok(not has_table_privilege('authenticated', 'private.auth_password_attempts', 'select'),
  'attempt history is not readable through the API');
select ok(not has_function_privilege('authenticated', 'private.end_session_after_refresh_family_revocation()', 'execute'),
  'the session-ending trigger function is not callable by API roles');

-- ------------------------------------------------------------------------ 6. e-mail language mirror
select is(
  (select count(*)::int from auth.users u join public.profiles p on p.id = u.id
    where (u.raw_user_meta_data ->> 'locale') is distinct from p.preferred_locale),
  0, 'every user has the profile language in Auth metadata (backfill)');
select lives_ok($$
  update public.profiles set preferred_locale = 'es'
   where id = (select id from public.profiles order by created_at limit 1)
$$, 'a language change is accepted');
select is(
  (select u.raw_user_meta_data ->> 'locale' from auth.users u
    where u.id = (select id from public.profiles order by created_at limit 1)),
  'es', 'a language change is mirrored to Auth metadata for e-mail templates');
update auth.users set raw_user_meta_data = raw_user_meta_data || '{"zpc_probe":"kept"}'::jsonb
 where id = (select id from public.profiles order by created_at limit 1);
update public.profiles set preferred_locale = 'en'
 where id = (select id from public.profiles order by created_at limit 1);
select is(
  (select u.raw_user_meta_data ->> 'zpc_probe' || '/' || (u.raw_user_meta_data ->> 'locale') from auth.users u
    where u.id = (select id from public.profiles order by created_at limit 1)),
  'kept/en', 'other metadata keys are kept when the language is mirrored');
select ok(not has_function_privilege('authenticated', 'private.sync_auth_locale()', 'execute'),
  'the locale mirror function is not callable by API roles');

select * from finish();
rollback;
