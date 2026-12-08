-- =============================================================================
-- Zap Pro Connect — migration 20261215100100: current names, compliment workflow, forced
-- completion, permanent deletion of accounts and condominiums.
-- Everything runs in one transaction that is rolled back.
-- =============================================================================
begin;
select no_plan();

-- a1, a2 admins · c1 coordinator TODOS · s1 encarregado of A · s2 encarregado of A and B
insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-000000000fa1', 'f-a1@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000fa2', 'f-a2@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000fc1', 'f-c1@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000fb1', 'f-s1@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000fb2', 'f-s2@test.local', 'authenticated', 'authenticated');
insert into public.condominiums (id, name) values
  ('66660000-0000-4000-8000-00000000000a', 'F Condo A'),
  ('66660000-0000-4000-8000-00000000000b', 'F Condo B');
insert into public.profiles (id, full_name, username, role) values
  ('00000000-0000-4000-8000-000000000fa1', 'F Admin One', 'f-a1', 'admin'),
  ('00000000-0000-4000-8000-000000000fa2', 'F Admin Two', 'f-a2', 'admin'),
  ('00000000-0000-4000-8000-000000000fc1', 'Gabriel', 'f-c1', 'coordinator');
insert into public.profiles (id, full_name, username, role, condominium_scope) values
  ('00000000-0000-4000-8000-000000000fb1', 'F Sup One', 'f-s1', 'supervisor', 'assigned'),
  ('00000000-0000-4000-8000-000000000fb2', 'F Sup Two', 'f-s2', 'supervisor', 'assigned');
insert into public.user_condominiums (user_id, condominium_id) values
  ('00000000-0000-4000-8000-000000000fb1', '66660000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-000000000fb2', '66660000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-000000000fb2', '66660000-0000-4000-8000-00000000000b');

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

-- A new occurrence of the given category in condominium A or B (via the public form).
create function pg_temp.new_occ(p_condo uuid, p_cat text) returns uuid language plpgsql security definer as $$
declare v_tok text; v_key uuid := gen_random_uuid();
begin
  select q.public_token into v_tok from public.qr_codes q join public.environments e on e.id = q.environment_id
   where e.condominium_id = p_condo and q.is_active limit 1;
  perform public.public_form_submit(v_tok, p_cat, null, v_key, null);
  return (select o.id from public.occurrences o join public.manifestations m on m.id = o.manifestation_id
           where m.submission_key = v_key);
end;
$$;
create function pg_temp.st(p uuid) returns text language sql security definer as $$
  select supervisor_status || '/' || coordinator_status || '/' || (closed_at is not null)::text
    from public.occurrences where id = p;
$$;
create temp table t (k text primary key, v uuid);
grant all on t to authenticated;
grant execute on function pg_temp.st(uuid) to authenticated;

insert into t values ('reg', pg_temp.new_occ('66660000-0000-4000-8000-00000000000a', 'cleaning_reinforcement')),
                     ('cmp', pg_temp.new_occ('66660000-0000-4000-8000-00000000000a', 'compliment')),
                     ('reg2', pg_temp.new_occ('66660000-0000-4000-8000-00000000000a', 'caretaking_attention')),
                     ('reg3', pg_temp.new_occ('66660000-0000-4000-8000-00000000000a', 'improvement_suggestion'));

-- ========================================================= ordinary workflow (unchanged) ==
select pg_temp.login_as('00000000-0000-4000-8000-000000000fb1');
set local role authenticated;
select lives_ok($$select public.occurrence_assume((select v from t where k = 'reg'))$$, 'ordinary: encarregado assumes');
select throws_ok($$select public.occurrence_acknowledge((select v from t where k = 'reg'))$$, '42501', null,
  'ordinary: an encarregado has no CIENTE step');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-000000000fc1');
set local role authenticated;
select lives_ok($$select public.occurrence_acknowledge((select v from t where k = 'reg'))$$, 'ordinary: coordinator CIENTE');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-000000000fb1');
set local role authenticated;
select lives_ok($$select public.occurrence_start_execution((select v from t where k = 'reg'))$$, 'ordinary: EXECUÇÃO');
select lives_ok($$select public.occurrence_complete((select v from t where k = 'reg'))$$, 'ordinary: CONCLUÍDO');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-000000000fc1');
set local role authenticated;
select lives_ok($$select public.occurrence_monitor((select v from t where k = 'reg'))$$, 'ordinary: MONITORAMENTO');
select lives_ok($$select public.occurrence_validate((select v from t where k = 'reg'))$$, 'ordinary: CONCLUSÃO VALIDADA');
reset role;
select is(pg_temp.st((select v from t where k = 'reg')), 'completed/completion_validated/true',
  'ordinary workflow complete and closed, as before');

-- ================================================================== compliments ==
select pg_temp.login_as('00000000-0000-4000-8000-000000000fb1');
set local role authenticated;
select throws_ok($$select public.occurrence_assume((select v from t where k = 'cmp'))$$, 'ZP409', null,
  'compliment: the encarregado cannot assume (no ASSUMIDO)');
select lives_ok($$select public.occurrence_acknowledge((select v from t where k = 'cmp'))$$,
  'compliment: the encarregado marks CIENTE');
select throws_ok($$select public.occurrence_acknowledge((select v from t where k = 'cmp'))$$, 'ZP409', null,
  'compliment: CIENTE only once');
select is(pg_temp.st((select v from t where k = 'cmp')), 'acknowledged/notified/false',
  'compliment: open until coordination is CIENTE too');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-000000000fc1');
set local role authenticated;
select throws_ok($$select public.occurrence_force_complete((select v from t where k = 'cmp'), 'x')$$, 'ZP409', null,
  'compliment: no forced completion');
select lives_ok($$select public.occurrence_acknowledge((select v from t where k = 'cmp'))$$,
  'compliment: coordination marks CIENTE');
select throws_ok($$select public.occurrence_monitor((select v from t where k = 'cmp'))$$, 'ZP409', null,
  'compliment: no MONITORAMENTO');
reset role;
select is(pg_temp.st((select v from t where k = 'cmp')), 'acknowledged/acknowledged/true',
  'compliment: closed once both sides are CIENTE');
select is((select array_agg(event_type || coalesce(':' || to_status, '') order by id) from public.occurrence_events
            where occurrence_id = (select v from t where k = 'cmp')),
  array['created', 'supervisor_status:acknowledged', 'coordinator_status:acknowledged', 'closed'],
  'compliment history: who acknowledged and when, no execution or completion event');
select ok((select count(*) = 2 from public.occurrence_events
            where occurrence_id = (select v from t where k = 'cmp') and actor_id is not null and to_status = 'acknowledged'),
  'both acknowledgments name their actor');
select throws_ok($$update public.occurrences set supervisor_status = 'assumed' where id = (select v from t where k = 'cmp')$$,
  'ZP409', null, 'the database refuses ASSUMIDO for a compliment on any path');
select throws_ok($$update public.occurrences set supervisor_status = 'acknowledged' where id = (select v from t where k = 'reg2')$$,
  'ZP409', null, 'and CIENTE for the encarregado of an ordinary occurrence');

-- ============================================================ forced completion ==
select pg_temp.login_as('00000000-0000-4000-8000-000000000fb1');
set local role authenticated;
select throws_ok($$select public.occurrence_force_complete((select v from t where k = 'reg2'), 'motivo')$$, '42501', null,
  'an encarregado cannot force completion');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-000000000fc1');
set local role authenticated;
select throws_ok($$select public.occurrence_force_complete((select v from t where k = 'reg2'), '  ')$$, '23514', null,
  'a justification is mandatory');
select lives_ok($$select public.occurrence_force_complete((select v from t where k = 'reg2'), 'Resolvido por telefone')$$,
  'a coordinator forces completion');
select throws_ok($$select public.occurrence_force_complete((select v from t where k = 'reg2'), 'de novo')$$, 'ZP409', null,
  'a closed occurrence cannot be forced again');
reset role;
select is(pg_temp.st((select v from t where k = 'reg2')), 'completed/completion_validated/true',
  'forced: final statuses and closed');
select ok((select e.actor_id = '00000000-0000-4000-8000-000000000fc1' and e.note = 'Resolvido por telefone'
             and e.from_status = 'notified/notified' and e.created_at is not null
           from public.occurrence_events e where e.occurrence_id = (select v from t where k = 'reg2')
            and e.event_type = 'force_completed'),
  'forced: who, when, why and the previous statuses are recorded');
select pg_temp.login_as('00000000-0000-4000-8000-000000000fa1');
set local role authenticated;
select lives_ok($$select public.occurrence_force_complete((select v from t where k = 'reg3'), 'Duplicada')$$,
  'an administrator forces completion');
reset role;
select is(pg_temp.st((select v from t where k = 'reg3')), 'completed/completion_validated/true', 'ADM: closed');

-- ============================================================== current names ==
select is((select array_agg(distinct actor_name) from public.occurrence_events
            where actor_id = '00000000-0000-4000-8000-000000000fc1'), array['Gabriel'], 'history copies the current name');
update public.profiles set full_name = 'Ronaldo' where id = '00000000-0000-4000-8000-000000000fc1';
select is((select array_agg(distinct actor_name) from public.occurrence_events
            where actor_id = '00000000-0000-4000-8000-000000000fc1'), array['Ronaldo'],
  'a rename updates every history row of that person (dashboards read these)');
select throws_ok($$update public.occurrence_events set note = 'x' where actor_id = '00000000-0000-4000-8000-000000000fc1'$$,
  '42501', null, 'history stays immutable otherwise');

-- ============================================================ deleting accounts ==
select pg_temp.login_as('00000000-0000-4000-8000-000000000fc1');
set local role authenticated;
select throws_ok($$select public.admin_delete_staff('00000000-0000-4000-8000-000000000fb1', 'F Sup One')$$, '42501', null,
  'only an administrator can delete an account');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-000000000fa1');
set local role authenticated;
select throws_ok($$select public.admin_delete_staff('00000000-0000-4000-8000-000000000fa1', 'F Admin One')$$, '23514', null,
  'an administrator cannot delete their own account');
select throws_ok($$select public.admin_delete_staff('00000000-0000-4000-8000-000000000fb1', 'F Sup')$$, '23514', null,
  'the typed confirmation must match the name');
select lives_ok($$select public.admin_delete_staff('00000000-0000-4000-8000-000000000fb1', ' f sup one ')$$,
  'an administrator permanently deletes an encarregado (name typed)');
reset role;
select is((select count(*)::int from auth.users where id = '00000000-0000-4000-8000-000000000fb1'), 0, 'Auth user removed');
select is((select count(*)::int from auth.sessions where user_id = '00000000-0000-4000-8000-000000000fb1'), 0, 'sessions removed');
select is((select count(*)::int from public.profiles where id = '00000000-0000-4000-8000-000000000fb1'), 0, 'profile removed');
select is((select count(*)::int from public.user_condominiums where user_id = '00000000-0000-4000-8000-000000000fb1'), 0, 'assignments removed');
select is((select count(*)::int from public.notifications where recipient_id = '00000000-0000-4000-8000-000000000fb1'), 0, 'notifications removed');
select ok((select bool_and(actor_id is null and actor_name is null and actor_role = 'supervisor')
             from public.occurrence_events e where e.occurrence_id = (select v from t where k = 'reg') and e.flow = 'supervisor'),
  'history kept with the role, without identity');
select is((select count(*)::int from public.occurrence_events where occurrence_id = (select v from t where k = 'reg')), 8,
  'no history row lost');
select ok((select assigned_to is null from public.occurrences where id = (select v from t where k = 'reg')), 'assignment cleared');
select ok(not exists (select 1 from public.audit_log where table_name = 'profiles'
            and record_id = '00000000-0000-4000-8000-000000000fb1' and (coalesce(old_data, '{}') ? 'full_name' or coalesce(new_data, '{}') ? 'full_name')),
  'no personal data of the account left in the audit log');
select ok(exists (select 1 from public.audit_log where table_name = 'profiles' and action = 'delete'
            and record_id = '00000000-0000-4000-8000-000000000fb1' and actor_id = '00000000-0000-4000-8000-000000000fa1'),
  'the deletion itself is audited (who, when)');
select ok((select bool_and(t.tgenabled = 'O') from pg_trigger t where t.tgrelid = 'public.occurrence_events'::regclass and not t.tgisinternal),
  'guard triggers are enabled again after the deletion');

-- last active administrator
update public.profiles set is_active = false, deactivated_at = now() where id = '00000000-0000-4000-8000-000000000fa2';
select pg_temp.login_as('00000000-0000-4000-8000-000000000fa1');
-- a2 is inactive: deleting it is fine; a1 is then the last one and cannot delete itself anyway.
set local role authenticated;
select lives_ok($$select public.admin_delete_staff('00000000-0000-4000-8000-000000000fa2', 'f-a2')$$,
  'an inactive administrator can be deleted (username typed)');
reset role;
select throws_ok($$update public.occurrence_events set actor_name = 'x' where id = (select min(id) from public.occurrence_events)$$,
  '42501', null, 'outside the system functions the copied name cannot be edited');

-- ========================================================= deleting condominiums ==
insert into storage.objects (bucket_id, name) values
  ('occurrence-evidence', '66660000-0000-4000-8000-00000000000a/x/orphan.jpg');
select pg_temp.login_as('00000000-0000-4000-8000-000000000fc1');
set local role authenticated;
select throws_ok($$select public.admin_delete_condominium('66660000-0000-4000-8000-00000000000a', 'F Condo A')$$, '42501', null,
  'only an administrator can delete a condominium');
reset role;
select pg_temp.login_as('00000000-0000-4000-8000-000000000fa1');
set local role authenticated;
select throws_ok($$select public.admin_delete_condominium('66660000-0000-4000-8000-00000000000a', 'F Condo')$$, '23514', null,
  'the typed confirmation must match the condominium name');
select lives_ok($$select public.admin_delete_condominium('66660000-0000-4000-8000-00000000000a', 'f condo a')$$,
  'an administrator permanently deletes a condominium');
reset role;
select is((select count(*)::int from public.condominiums where id = '66660000-0000-4000-8000-00000000000a'), 0, 'condominium removed');
select is((select count(*)::int from public.condominium_levels where condominium_id = '66660000-0000-4000-8000-00000000000a')
        + (select count(*)::int from public.environments where condominium_id = '66660000-0000-4000-8000-00000000000a')
        + (select count(*)::int from public.manifestations where condominium_id = '66660000-0000-4000-8000-00000000000a')
        + (select count(*)::int from public.occurrences where condominium_id = '66660000-0000-4000-8000-00000000000a')
        + (select count(*)::int from public.occurrence_events where condominium_id = '66660000-0000-4000-8000-00000000000a')
        + (select count(*)::int from public.notifications where condominium_id = '66660000-0000-4000-8000-00000000000a')
        + (select count(*)::int from public.user_condominiums where condominium_id = '66660000-0000-4000-8000-00000000000a')
        + (select count(*)::int from public.audit_log where condominium_id = '66660000-0000-4000-8000-00000000000a'), 0,
  'levels, environments, manifestations, occurrences, history, notifications, assignments and audit trail removed');
select is((select count(*)::int from public.qr_codes q left join public.environments e on e.id = q.environment_id where e.id is null), 0,
  'no orphan QR Code');
select ok(exists (select 1 from private.storage_purge where name = '66660000-0000-4000-8000-00000000000a/x/orphan.jpg'),
  'its Storage files (even orphans under its prefix) are queued for removal');
select ok((select count(*) > 0 from public.condominiums where id = '66660000-0000-4000-8000-00000000000b')
      and (select count(*) > 0 from public.environments where condominium_id = '66660000-0000-4000-8000-00000000000b')
      and exists (select 1 from public.user_condominiums where condominium_id = '66660000-0000-4000-8000-00000000000b'),
  'the other condominium is untouched');
select ok(exists (select 1 from public.profiles where id = '00000000-0000-4000-8000-000000000fb2'),
  'accounts are kept');
select ok(exists (select 1 from public.audit_log where table_name = 'condominiums' and action = 'delete'
            and record_id = '66660000-0000-4000-8000-00000000000a'), 'the deletion is audited');

set local role anon;
select throws_ok($$select public.admin_delete_condominium('66660000-0000-4000-8000-00000000000b', 'F Condo B')$$, '42501', null,
  'anonymous callers cannot delete');
reset role;
set local role authenticated;
select throws_ok($$select public.storage_purge_claim(10)$$, '42501', null, 'the purge queue is service-only');
reset role;

select * from finish();
rollback;
