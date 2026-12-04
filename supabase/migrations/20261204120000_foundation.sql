-- =============================================================================
-- Zap Pro Connect — Migration 0001: foundation
-- Phase 01. See docs/DATABASE_SCHEMA.md and docs/TECHNICAL_ARCHITECTURE.md.
--
-- Creates:
--   * schema `private`  — SECURITY DEFINER helpers and trigger functions that
--                         must NOT be exposed through the Data API.
--   * enum  app_role           — staff roles (residents never have accounts).
--   * enum  condominium_scope  — 'all' (dynamic, includes future condominiums)
--                                or 'assigned' (explicit user_condominiums rows).
--   * private.set_updated_at() — generic updated_at trigger.
--
-- Non-destructive: only CREATE statements.
-- =============================================================================

create schema if not exists private;
comment on schema private is
  'Internal helpers (RLS predicates, triggers). Not exposed via the Data API.';

revoke all on schema private from public;
-- `authenticated` needs USAGE so RLS policies can call the helper functions.
-- `anon` deliberately receives nothing.
grant usage on schema private to authenticated, service_role;

create type public.app_role as enum ('admin', 'coordinator', 'supervisor');
comment on type public.app_role is
  'Staff role. admin = ADM; coordinator = coordenador; supervisor = encarregado (field supervisor).';

create type public.condominium_scope as enum ('all', 'assigned');
comment on type public.condominium_scope is
  'all = every condominium, including ones created later (admins, general coordinators). '
  'assigned = only condominiums listed in public.user_condominiums.';

create function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function private.set_updated_at() from public;
