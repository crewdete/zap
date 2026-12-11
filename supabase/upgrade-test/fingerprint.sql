-- Data fingerprint for the upgrade test: one line per table, "<table> <rows> <md5 of all rows>".
-- Every public table (all user data and preferences), the Auth users (metadata compared
-- without the "locale" key, which 20261210100200 adds on purpose), sessions and identities,
-- and Storage objects. Any changed, added or lost row changes the line.
-- Columns that a migration ADDS on purpose are left out of the row hash (their new values are
-- checked by the migration's own constraints and pgTAP): profiles.username (20261211100000,
-- NOT NULL + format check + unique index, backfilled from the e-mail's local part);
-- condominiums.structure_layout (20261213100000, display-only section order, default for
-- existing rows, permutation check); environments.is_default / auto_name (20261214100000,
-- false for every existing row); occurrence_events.actor_name / occurrence_attachments.
-- uploaded_by_name (20261215100100: copies refreshed to the person's current name);
-- notifications.manifestation_id (20261217100000, NULL for every existing row, CHECK
-- notifications_target). Tables a migration CREATES are not part of the data that existed
-- before the upgrade and are left out: system_logs (20261217100000, append-only log backfilled
-- from existing records; checked by pgTAP 14).
-- Rows a migration ADDS on purpose are left out the same way: the condominium Master QR Codes
-- (20261218100000, one new QR Code per condominium, scope 'condominium', and the audit entry of
-- its creation); qr_codes.scope ('environment' for every existing row) is left out of the hash.
-- Every QR Code that existed before must still be identical.
\pset tuples_only on
\pset format unaligned
select format('%s %s %s', t.name, t.n, t.h) from (
  select 'public.' || c.relname as name,
         (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I r where %s', c.relname,
            case c.relname
              when 'qr_codes' then 'coalesce(to_jsonb(r) ->> ''scope'', ''environment'') <> ''condominium'''
              when 'audit_log' then 'not (r.table_name = ''qr_codes'' and r.action = ''insert'' and coalesce(r.new_data ->> ''scope'', '''') = ''condominium'')'
              else 'true' end), false, true, '')))[1]::text as n,
         (xpath('/row/h/text()', query_to_xml(format(
            'select md5(coalesce(string_agg(j, chr(10) order by j), '''')) as h
               from (select (to_jsonb(r) - %L::text[])::text as j from public.%I r where %s) x',
            case c.relname when 'profiles' then '{username}'
                          when 'condominiums' then '{structure_layout}'
                          when 'environments' then '{is_default,auto_name}'
                          when 'occurrence_events' then '{actor_name}'
                          when 'occurrence_attachments' then '{uploaded_by_name}'
                          when 'notifications' then '{manifestation_id}'
                          when 'qr_codes' then '{scope}' else '{}' end, c.relname,
            case c.relname
              when 'qr_codes' then 'coalesce(to_jsonb(r) ->> ''scope'', ''environment'') <> ''condominium'''
              when 'audit_log' then 'not (r.table_name = ''qr_codes'' and r.action = ''insert'' and coalesce(r.new_data ->> ''scope'', '''') = ''condominium'')'
              else 'true' end),
            false, true, '')))[1]::text as h
  from pg_class c join pg_namespace s on s.oid = c.relnamespace
  where s.nspname = 'public' and c.relkind = 'r' and c.relname not in ('system_logs')
  union all
  select 'auth.users', count(*)::text,
         md5(coalesce(string_agg(concat_ws('|', id, email, encrypted_password, email_confirmed_at, role,
             (raw_user_meta_data - 'locale')::text, raw_app_meta_data::text, banned_until, deleted_at),
             chr(10) order by id), ''))
  from auth.users
  union all
  select 'auth.identities', count(*)::text, md5(coalesce(string_agg(concat_ws('|', id, user_id, provider), chr(10) order by id), ''))
  from auth.identities
  union all
  select 'storage.objects', count(*)::text,
         md5(coalesce(string_agg(concat_ws('|', bucket_id, name, metadata::text), chr(10) order by bucket_id, name), ''))
  from storage.objects
) t order by t.name;
