-- =============================================================================
-- Phase 10 — E-mails in the recipient's language (docs/EMAIL.md).
--
-- Supabase Auth renders e-mail subjects and bodies (invite, recovery, email change,
-- reauthentication) with the user's metadata as `.Data`. The templates read `.Data.locale`
-- (pt-BR | en | es; pt-BR when absent). The language a person chose in the app lives in
-- public.profiles.preferred_locale, so this migration keeps auth.users.raw_user_meta_data
-- ->> 'locale' equal to it:
--   * a trigger copies preferred_locale on profile insert and on every language change;
--   * a one-time backfill copies it for existing users.
--
-- Data safety: only the single key "locale" of raw_user_meta_data is added or replaced
-- (jsonb ||); every other metadata key, every profile and every preference is unchanged.
-- No table or column is created, altered or dropped.
-- =============================================================================

create or replace function private.sync_auth_locale()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update auth.users u
     set raw_user_meta_data = coalesce(u.raw_user_meta_data, '{}'::jsonb)
                              || jsonb_build_object('locale', new.preferred_locale)
   where u.id = new.id
     and (u.raw_user_meta_data ->> 'locale') is distinct from new.preferred_locale;
  return null;
end;
$$;

revoke all on function private.sync_auth_locale() from public;

drop trigger if exists profiles_sync_auth_locale on public.profiles;
create trigger profiles_sync_auth_locale
  after insert or update of preferred_locale on public.profiles
  for each row execute function private.sync_auth_locale();

-- Backfill (idempotent): existing users get their current language.
update auth.users u
   set raw_user_meta_data = coalesce(u.raw_user_meta_data, '{}'::jsonb)
                            || jsonb_build_object('locale', p.preferred_locale)
  from public.profiles p
 where p.id = u.id
   and (u.raw_user_meta_data ->> 'locale') is distinct from p.preferred_locale;

comment on function private.sync_auth_locale() is
  'Phase 10: mirrors profiles.preferred_locale into auth.users metadata (key "locale") for e-mail templates.';
