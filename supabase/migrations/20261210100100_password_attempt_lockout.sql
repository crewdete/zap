-- =============================================================================
-- Phase 10 — Per-account sign-in lockout (docs/SECURITY_AUDIT.md § Phase 10, M-1).
--
-- Supabase Auth rate-limits POST /token (password sign-in) per client IP only (limit
-- `token_refresh`, 150 / 5 min / IP, shared with refreshes). That does not stop a slow or
-- distributed guessing attack on one account. This adds a per-ACCOUNT limit through the Auth
-- "password verification attempt" hook (supabase/config.jsonc → auth.hook):
--
--   * every password check of an EXISTING account is recorded (valid or not);
--   * 10 failed checks within 15 minutes lock the account until the oldest of them leaves the
--     15-minute window — during the lock even the right password is refused, and attempts
--     made during the lock are not counted (no indefinite lock by a third party);
--   * a successful sign-in outside a lock clears the failure history;
--   * the refusal message carries the marker ZPC_ACCOUNT_LOCKED so the app shows a translated
--     "too many attempts" message (never the raw server text).
--
-- Unknown e-mails never reach the hook (Auth answers "invalid credentials" before it).
-- Data safety: adds one private table and one function; no existing object or row changes.
-- =============================================================================

create table private.auth_password_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  valid boolean not null,
  attempted_at timestamptz not null default now()
);

create index auth_password_attempts_user_time_idx
  on private.auth_password_attempts (user_id, attempted_at desc);

revoke all on private.auth_password_attempts from public, anon, authenticated;

create or replace function public.zpc_password_verification_attempt(event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (event ->> 'user_id')::uuid;
  v_valid boolean := coalesce((event ->> 'valid')::boolean, false);
  v_window constant interval := interval '15 minutes';
  v_max_failures constant int := 10;
  v_failures int;
begin
  -- housekeeping: keep at most one day of history
  delete from private.auth_password_attempts
  where user_id = v_user and attempted_at < now() - interval '1 day';

  select count(*)
    into v_failures
  from private.auth_password_attempts
  where user_id = v_user and not valid and attempted_at > now() - v_window;

  -- attempts during a lock are NOT recorded, so a third party cannot keep an account locked
  -- forever: the lock always ends 15 minutes after the failure that triggered it.
  if v_failures >= v_max_failures then
    return jsonb_build_object(
      'decision', 'reject',
      'message', 'ZPC_ACCOUNT_LOCKED: too many failed sign-in attempts, try again later.',
      'should_logout_user', false
    );
  end if;

  if v_valid then
    delete from private.auth_password_attempts where user_id = v_user;
  else
    insert into private.auth_password_attempts (user_id, valid) values (v_user, false);
  end if;
  return jsonb_build_object('decision', 'continue');
end;
$$;

revoke all on function public.zpc_password_verification_attempt(jsonb) from public, anon, authenticated;
grant execute on function public.zpc_password_verification_attempt(jsonb) to supabase_auth_admin;

comment on function public.zpc_password_verification_attempt(jsonb) is
  'Phase 10: Supabase Auth password-verification hook — 10 failures / 15 min lock the account for 15 min.';
