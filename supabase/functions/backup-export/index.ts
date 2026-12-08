/**
 * Production backup export (docs/BACKUP.md). NOT public: every request needs
 *   Authorization: Bearer <backup token>
 * whose SHA-256 must equal private.backup_settings.token_sha256 (constant-time comparison);
 * the function refuses everything while no hash is set. No CORS: browsers cannot
 * call it; it is meant for scripts/backup-run.sh (GitHub Actions schedule or by hand).
 *
 *   GET ?part=db                      → JSON: every public table, auth users + identities, the
 *                                        configuration rows of private settings tables, the
 *                                        list of Storage objects, and an md5 fingerprint per
 *                                        table (verified after a restore).
 *   GET ?part=object&bucket=B&name=N  → the raw bytes of one Storage object (photos, videos),
 *                                        streamed, so large files are never held in memory.
 * Read-only: it never writes to the database or Storage.
 */
import postgres from "npm:postgres@3.4.5";

const DB_URL = Deno.env.get("SUPABASE_DB_URL") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

// Server secrets and short-lived ledgers are left out on purpose (a restored project gets new
// secrets; attempt counters expire anyway).
const EXTRA_TABLES = [
  "auth.users",
  "auth.identities",
  "private.public_form_settings",
  "private.occurrence_media_settings",
  "private.push_settings",
];

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

async function authorised(req: Request): Promise<boolean> {
  const given = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (given.length < 32 || !DB_URL) return false;
  const sql = postgres(DB_URL, { prepare: false, max: 1 });
  let stored = "";
  try {
    const [r] = await sql`select token_sha256 from private.backup_settings where id`;
    stored = r?.token_sha256 ?? "";
  } finally {
    await sql.end({ timeout: 5 });
  }
  if (!/^[0-9a-f]{64}$/.test(stored)) return false;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(given)));
  const hex = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= hex.charCodeAt(i) ^ stored.charCodeAt(i);
  return diff === 0;
}

async function exportDatabase() {
  const sql = postgres(DB_URL, { prepare: false, max: 1 });
  try {
    await sql`set timezone = 'UTC'`;
    const tables = await sql<{ t: string }[]>`
      select c.oid::regclass::text as t
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where c.relkind = 'r'
         and (n.nspname = 'public' or c.oid::regclass::text = any(${EXTRA_TABLES}))
       order by 1`;
    const out: Record<string, unknown> = {};
    for (const { t } of tables) {
      const cols = await sql<{ name: string; generated: boolean }[]>`
        select a.attname as name, (a.attgenerated <> '') as generated
          from pg_attribute a
         where a.attrelid = ${t}::regclass and a.attnum > 0 and not a.attisdropped
         order by a.attnum`;
      const skip = cols.filter((c) => c.generated).map((c) => c.name);
      const [r] = await sql.unsafe(
        `select coalesce(jsonb_agg(j order by j::text), '[]'::jsonb) as rows,
                md5(coalesce(string_agg(j::text, '|' order by j::text), '')) as fingerprint,
                count(*)::int as n
           from (select to_jsonb(x) - $1::text[] as j from ${t} x) s`,
        [skip],
      );
      out[t] = {
        columns: cols.filter((c) => !c.generated).map((c) => c.name),
        count: r.n,
        fingerprint: r.fingerprint,
        rows: r.rows,
      };
    }
    const objects = await sql`
      select bucket_id, name, metadata->>'mimetype' as mimetype, (metadata->>'size')::bigint as size,
             created_at
        from storage.objects order by bucket_id, name`;
    const buckets = await sql`select id, public, file_size_limit, allowed_mime_types from storage.buckets order by id`;
    const [m] = await sql`select max(version) as v from supabase_migrations.schema_migrations`;
    return {
      format: "zpc-backup/1",
      created_at: new Date().toISOString(),
      project_url: SUPABASE_URL,
      schema_version: m.v,
      tables: out,
      storage: { buckets, objects },
    };
  } finally {
    await sql.end({ timeout: 5 });
  }
}

Deno.serve(async (req) => {
  if (req.method !== "GET") return json(405, { error: "method_not_allowed" });
  if (!(await authorised(req))) return json(401, { error: "unauthorized" });
  const url = new URL(req.url);
  const part = url.searchParams.get("part");
  try {
    if (part === "db") return json(200, await exportDatabase());
    if (part === "object") {
      const bucket = url.searchParams.get("bucket") ?? "";
      const name = url.searchParams.get("name") ?? "";
      if (!bucket || !name) return json(400, { error: "bucket_and_name_required" });
      const path = name.split("/").map(encodeURIComponent).join("/");
      const res = await fetch(
        `${SUPABASE_URL}/storage/v1/object/${encodeURIComponent(bucket)}/${path}`,
        { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } },
      );
      if (!res.ok) return json(res.status === 404 ? 404 : 502, { error: "object_unavailable" });
      return new Response(res.body, {
        headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" },
      });
    }
    return json(400, { error: "unknown_part" });
  } catch (e) {
    console.error("backup-export failed", e instanceof Error ? e.message : e);
    return json(500, { error: "export_failed" });
  }
});
