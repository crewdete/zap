-- =============================================================================
-- ZAP PRO | CONNECT — "Ciente" for the encarregado flow, used ONLY by compliments (BR-102).
-- Separate migration: a new enum value cannot be used in the transaction that adds it.
-- Additive; no row changes.
-- =============================================================================
alter type public.supervisor_status add value if not exists 'acknowledged' after 'notified';
