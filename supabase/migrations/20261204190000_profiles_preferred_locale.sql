-- =============================================================================
-- Zap Pro Connect — Migration 0004: per-user interface language
-- Phase 02. See docs/I18N.md and docs/DATABASE_SCHEMA.md (§ profiles).
--
-- Adds profiles.preferred_locale so each staff user's language choice persists
-- across sessions and devices, independently of every other user.
--
--   * pt-BR is the default (first-time users, BR-51).
--   * A user may change only their OWN preference (BR-52): enforced by the
--     column grant + existing RLS (own row or admin) + the trigger below, which
--     also stops administrators from changing another user's language.
--
-- Additive and non-destructive: ADD COLUMN with a default, GRANT, CREATE.
-- No existing object is altered or replaced.
-- =============================================================================

alter table public.profiles
  add column preferred_locale text not null default 'pt-BR'
    constraint profiles_preferred_locale_check
      check (preferred_locale in ('pt-BR', 'en', 'es'));

comment on column public.profiles.preferred_locale is
  'Interface language chosen by the user (pt-BR, en, es). Changeable only by the user themself.';

grant update (preferred_locale) on table public.profiles to authenticated;

-- SECURITY INVOKER on purpose: `current_user` must be the caller's role.
-- Server-side roles (service_role, migration owner) are trusted.
create function private.profiles_guard_locale()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon')
     and new.preferred_locale is distinct from old.preferred_locale
     and old.id is distinct from auth.uid() then
    raise exception 'Users can only change their own interface language.'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

revoke all on function private.profiles_guard_locale() from public;

create trigger profiles_guard_locale
  before update of preferred_locale on public.profiles
  for each row execute function private.profiles_guard_locale();
