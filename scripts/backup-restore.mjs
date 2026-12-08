#!/usr/bin/env node
/**
 * Restore SQL from a backup (docs/BACKUP.md § Restore). Prints SQL for psql:
 *   node scripts/backup-restore.mjs <backup dir>/db.json > restore.sql
 *   psql "$TARGET_DB_URL" -v ON_ERROR_STOP=1 -f restore.sql
 * The target must be a NEW project with this repository's migrations applied up to the
 * backup's schema_version (supabase db push) and no data: the SQL refuses a target that
 * already has condominiums or users. Triggers are bypassed (session_replication_role =
 * replica) so rows, ids, QR tokens and history are restored exactly as they were. Storage
 * files are uploaded afterwards (docs/BACKUP.md), keeping bucket and path.
 * After running, the SQL prints each table's md5 next to the backup's fingerprint.
 */
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const file = process.argv[2];
if (!file) {
  console.error('usage: backup-restore.mjs <db.json>');
  process.exit(2);
}
const backup = JSON.parse(readFileSync(file, 'utf8'));
if (backup.format !== 'zpc-backup/1') throw new Error('not a zpc-backup/1 file');

const q = (id) => id.split('.').map((p) => `"${p.replace(/"/g, '""')}"`).join('.');
const tag = `zpc${randomBytes(6).toString('hex')}`;
const lines = [
  `-- ZAP PRO | CONNECT restore of ${backup.created_at} (schema ${backup.schema_version})`,
  `\\set ON_ERROR_STOP on`,
  `begin;`,
  `set local timezone = 'UTC';`,
  `do $$ begin`,
  `  if exists (select 1 from public.condominiums) or exists (select 1 from auth.users) then`,
  `    raise exception 'Restore target is not empty: restore only into a new project.';`,
  `  end if;`,
  `end $$;`,
  `set local session_replication_role = replica;`,
];
for (const [table, t] of Object.entries(backup.tables)) {
  if (table.startsWith('private.')) lines.push(`delete from ${q(table)};`);
  if (!t.rows.length) continue;
  const cols = t.columns.map((c) => `"${c.replace(/"/g, '""')}"`).join(', ');
  lines.push(
    `insert into ${q(table)} (${cols}) overriding system value select ${cols} from jsonb_populate_recordset(null::${q(table)}, $${tag}$${JSON.stringify(t.rows)}$${tag}$::jsonb);`,
  );
}
lines.push(`set local session_replication_role = origin;`);
// Identity/serial sequences continue after the restored ids.
lines.push(`select setval(s.seq, greatest((select coalesce(max(v), 0) from (select (xpath('/row/m/text()', query_to_xml(format('select max(%I) as m from %s', s.col, s.tbl), false, true, '')))[1]::text::bigint as v) z), 1))
  from (select pg_get_serial_sequence(c.oid::regclass::text, a.attname) as seq, a.attname as col, c.oid::regclass::text as tbl
          from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid
         where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and pg_get_serial_sequence(c.oid::regclass::text, a.attname) is not null) s;`);
lines.push(`commit;`);
lines.push(`-- Verification: restored fingerprint vs backup fingerprint, per table.`);
for (const [table, t] of Object.entries(backup.tables)) {
  const skip = `'{}'::text[]`;
  lines.push(
    `select ${`'${table}'`} as tbl, ${t.count} as expected_rows, count(*) as rows, md5(coalesce(string_agg(j::text, '|' order by j::text), '')) = '${t.fingerprint}' as fingerprint_ok from (select to_jsonb(x) - (select coalesce(array_agg(attname::text), ${skip}) from pg_attribute where attrelid = '${table}'::regclass and attgenerated <> '') as j from ${q(table)} x) s;`,
  );
}
console.log(lines.join('\n'));
