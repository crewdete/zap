-- =============================================================================
-- Upgrade test fixture (docs/RELEASES.md § Upgrade test). Run on the PREVIOUS release's
-- schema, through that release's own functions, to create realistic records:
-- staff with preferences, a condominium with an environment and its QR code, a resident
-- manifestation with an attachment, and an occurrence with a workflow history and
-- notifications. Fictional test data only, on a disposable stack.
-- =============================================================================
begin;
-- Auth users as Supabase Auth stores them (instance, empty token columns, an e-mail identity),
-- so they can really sign in before and after the upgrade.
insert into auth.users (instance_id, id, email, aud, role, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                        confirmation_token, recovery_token, email_change_token_new, email_change,
                        email_change_token_current, reauthentication_token)
select '00000000-0000-0000-0000-000000000000', u.id, u.email, 'authenticated', 'authenticated',
       crypt('Upgrade-Test-1', gen_salt('bf')), now(),
       '{"provider":"email","providers":["email"]}', u.meta, now(), now(), '', '', '', '', '', ''
from (values
  ('00000000-0000-4000-8000-00000000ad01'::uuid, 'up-admin@upgrade.test', '{"full_name":"Up Admin"}'::jsonb),
  ('00000000-0000-4000-8000-00000000c001'::uuid, 'up-coord@upgrade.test', '{"full_name":"Up Coord"}'::jsonb),
  ('00000000-0000-4000-8000-00000000b001'::uuid, 'up-sup@upgrade.test',   '{"full_name":"Up Sup","custom":"kept"}'::jsonb)
) as u(id, email, meta);
insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select u.id::text, u.id, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), 'email', now(), now(), now()
from auth.users u where u.email like 'up-%@upgrade.test';

insert into public.condominiums (id, name) values ('00000000-0000-4000-8000-0000000c0d01', 'Condomínio Upgrade Teste');

insert into public.profiles (id, full_name, email, role, preferred_locale) values
  ('00000000-0000-4000-8000-00000000ad01', 'Up Admin', 'up-admin@upgrade.test', 'admin', 'pt-BR'),
  ('00000000-0000-4000-8000-00000000c001', 'Up Coord', 'up-coord@upgrade.test', 'coordinator', 'en');
insert into public.profiles (id, full_name, email, role, condominium_scope, preferred_locale) values
  ('00000000-0000-4000-8000-00000000b001', 'Up Sup', 'up-sup@upgrade.test', 'supervisor', 'assigned', 'es');
insert into public.user_condominiums (user_id, condominium_id) values
  ('00000000-0000-4000-8000-00000000b001', '00000000-0000-4000-8000-0000000c0d01');

insert into public.environments (condominium_id, name, level_id) values
  ('00000000-0000-4000-8000-0000000c0d01', 'Hall Upgrade',
   (select id from public.condominium_levels where condominium_id = '00000000-0000-4000-8000-0000000c0d01' and kind = 'ground'));
insert into public.qr_codes (environment_id, label)
  select id, 'Upgrade Hall' from public.environments where name = 'Hall Upgrade';

insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_secret, user_agent) values
  ('00000000-0000-4000-8000-00000000b001', 'https://push.upgrade.test/sub/1', 'BPk-upgrade-test-key', 'auth-upgrade', 'upgrade-test');

-- A resident manifestation through the public form function (as the Edge Function calls it).
set local role service_role;
select public.public_form_submit(
  (select public_token from public.qr_codes where label = 'Upgrade Hall'),
  'caretaking_attention', 'Lâmpada do hall queimada (teste de atualização)',
  '00000000-0000-4000-8000-00000000f001', null);
reset role;

-- An attachment record and its stored object (bytes are not needed to prove preservation).
insert into storage.objects (bucket_id, name, metadata)
  select 'manifestation-attachments', 'upgrade-test/' || m.id || '/photo.jpg', '{"mimetype":"image/jpeg","size":1234}'
  from public.manifestations m where m.submission_key = '00000000-0000-4000-8000-00000000f001';
insert into public.manifestation_attachments (manifestation_id, condominium_id, kind, mime_type, size_bytes, storage_path)
  select m.id, m.condominium_id, 'photo', 'image/jpeg', 1234, 'upgrade-test/' || m.id || '/photo.jpg'
  from public.manifestations m where m.submission_key = '00000000-0000-4000-8000-00000000f001';

-- Workflow history: encarregado assumes → coordinator CIENTE → execution → observation.
insert into auth.sessions (id, user_id, created_at) values
  ('00000000-0000-4000-8000-0000005e5501', '00000000-0000-4000-8000-00000000b001', now());
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-00000000b001',
  'role', 'authenticated', 'session_id', '00000000-0000-4000-8000-0000005e5501')::text, true);
set local role authenticated;
select public.occurrence_assume(o.id) from public.occurrences o join public.manifestations m on m.id = o.manifestation_id
  where m.submission_key = '00000000-0000-4000-8000-00000000f001';
reset role;
-- The coordinator acknowledges (CIENTE), which execution requires (BR-41).
insert into auth.sessions (id, user_id, created_at) values
  ('00000000-0000-4000-8000-0000005e5502', '00000000-0000-4000-8000-00000000c001', now());
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-00000000c001',
  'role', 'authenticated', 'session_id', '00000000-0000-4000-8000-0000005e5502')::text, true);
set local role authenticated;
select public.occurrence_acknowledge(o.id, 'Ciente') from public.occurrences o join public.manifestations m on m.id = o.manifestation_id
  where m.submission_key = '00000000-0000-4000-8000-00000000f001';
reset role;
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-00000000b001',
  'role', 'authenticated', 'session_id', '00000000-0000-4000-8000-0000005e5501')::text, true);
set local role authenticated;
select public.occurrence_start_execution(o.id, 'Indo verificar') from public.occurrences o join public.manifestations m on m.id = o.manifestation_id
  where m.submission_key = '00000000-0000-4000-8000-00000000f001';
select public.occurrence_add_observation(o.id, 'Troca agendada para amanhã') from public.occurrences o join public.manifestations m on m.id = o.manifestation_id
  where m.submission_key = '00000000-0000-4000-8000-00000000f001';
reset role;
commit;

-- The fixture must be complete before the upgrade, otherwise the test proves nothing.
do $$
begin
  if (select count(*) from public.occurrence_events e join public.occurrences o on o.id = e.occurrence_id
       join public.manifestations m on m.id = o.manifestation_id
       where m.submission_key = '00000000-0000-4000-8000-00000000f001') < 3 then
    raise exception 'upgrade fixture: occurrence history was not created';
  end if;
  if not exists (select 1 from public.notifications) then
    raise exception 'upgrade fixture: no notifications were created';
  end if;
end $$;
