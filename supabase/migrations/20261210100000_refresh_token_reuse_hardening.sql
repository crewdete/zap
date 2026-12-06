-- =============================================================================
-- Phase 10 — Refresh-token reuse hardening (docs/SECURITY_AUDIT.md § Phase 10, H-1).
--
-- Root cause (Supabase Auth v2.199.0, internal/tokens/service.go, legacy table-backed tokens):
--   * A revoked token that is the PARENT of the active one may always be reused: Auth returns
--     the active token (no new branch). This tolerance is by design and is kept.
--   * An OLDER revoked token used after refresh_token_reuse_interval triggers reuse detection:
--     Auth revokes the whole token family with `revoked = true, updated_at = now()`. Two gaps:
--       1. updated_at = now() re-opens the reuse window, so for ~10 s ANY token of the family
--          (also the attacker's) can still be swapped for a fresh one;
--       2. the session row is not deleted, so access tokens of that session stay valid until
--          they expire (up to jwt_expiry = 1 h).
--
-- Fix (database side, no change to Auth itself): a DEFERRED constraint trigger. At commit, if a
-- legacy session (refresh_token_counter IS NULL) has no live refresh token left, the session is
-- deleted. Its refresh tokens go with it (FK ON DELETE CASCADE), and the existing RLS session
-- check (private.current_session_is_valid, migration 20261205100000) refuses its access tokens
-- immediately.
--
-- Normal rotation revokes the old token and inserts the new one in the SAME transaction, so a
-- live token exists at commit and nothing happens. Logout already deletes the session. Counter
-- based (v2) sessions are not touched: Auth deletes those itself on detected reuse.
--
-- Data safety: no table, column or existing row is changed by this migration.
-- =============================================================================

create or replace function private.end_session_after_refresh_family_revocation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.session_id is null then
    return null;
  end if;
  if exists (
    select 1 from auth.refresh_tokens t
    where t.session_id = new.session_id and not t.revoked
  ) then
    return null;
  end if;
  delete from auth.sessions s
  where s.id = new.session_id
    and s.refresh_token_counter is null;
  return null;
end;
$$;

revoke all on function private.end_session_after_refresh_family_revocation() from public;

drop trigger if exists zpc_end_session_after_refresh_family_revocation on auth.refresh_tokens;
create constraint trigger zpc_end_session_after_refresh_family_revocation
  after update of revoked on auth.refresh_tokens
  deferrable initially deferred
  for each row
  when (new.revoked and not old.revoked)
  execute function private.end_session_after_refresh_family_revocation();

comment on function private.end_session_after_refresh_family_revocation() is
  'Phase 10: ends a legacy Auth session whose whole refresh-token family was revoked (reuse detection).';
