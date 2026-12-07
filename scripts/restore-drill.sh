#!/usr/bin/env bash
# =============================================================================
# Backup restore drill (docs/BACKUPS.md § Restore drill). DISPOSABLE environments only.
#   1. a disposable stack (own project id) at this commit, with realistic records;
#   2. a logical backup, as recommended for Supabase projects (`supabase db dump`: roles,
#      schema, and data with COPY);
#   3. the stack and its volumes are DESTROYED;
#   4. a new empty stack is created and the backup restored into it;
#   5. the data fingerprint must equal the one taken before the backup, and users sign in.
# Never touches the developer's stack; needs the default ports (stop it first).
# Usage: scripts/restore-drill.sh
# =============================================================================
set -euo pipefail
ROOT="$(git rev-parse --show-toplevel)"
PROJECT=zpc-restore-drill
CLI="npx -y supabase@3.5.0"
WORK="$(mktemp -d)"
WT="$WORK/drill"
DB="supabase_db_${PROJECT}"
psql_() { docker exec -i "$DB" psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q "$@"; }
run_sql() { psql_ -o /dev/null "$@"; }
cleanup() {
  (cd "$WT" 2>/dev/null && $CLI stop --no-backup >/dev/null 2>&1) || true
  git -C "$ROOT" worktree remove --force "$WT" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT
cd "$ROOT"
if docker ps --format '{{.Names}}' | grep -q '^supabase_db_'; then
  echo "A local Supabase stack is running (ports in use). Stop it first: npx supabase stop" >&2
  exit 2
fi
signin() {
  local api key
  api=$($CLI status -o env | sed -n 's/^API_URL="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p')
  key=$($CLI status -o env | sed -n 's/^PUBLISHABLE_KEY="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p')
  curl -s -o /dev/null -w '%{http_code}' -X POST "$api/auth/v1/token?grant_type=password" \
    -H "apikey: $key" -H 'Content-Type: application/json' \
    -d '{"email":"up-sup@upgrade.test","password":"Upgrade-Test-1"}'
}
start() { $CLI start -x imgproxy,studio,logflare,vector,supavisor,postgres-meta,edge-runtime >/dev/null 2>&1; }

echo "== 1. disposable stack with records"
git -C "$ROOT" worktree add --quiet --detach "$WT" HEAD
cd "$WT"
sed -i "s/\"project_id\": \"zap-pro-connect\"/\"project_id\": \"${PROJECT}\"/" supabase/config.jsonc
node web/scripts/generate-vapid.mjs > supabase/.env
start
run_sql < "$ROOT/supabase/tests/upgrade/seed-baseline.sql"
psql_ < "$ROOT/supabase/tests/upgrade/fingerprint.sql" > "$WORK/before.txt"
cat "$WORK/before.txt"

echo "== 2. backup (roles, schema, data)"
$CLI db dump --local --role-only -f "$WORK/roles.sql" >/dev/null 2>&1
$CLI db dump --local -f "$WORK/schema.sql" >/dev/null 2>&1
$CLI db dump --local --data-only --use-copy -f "$WORK/data.sql" >/dev/null 2>&1
ls -la "$WORK"/*.sql | awk '{print "  " $5 " bytes  " $9}'

echo "== 3. destroy the stack and its volumes"
$CLI stop --no-backup >/dev/null 2>&1
if docker volume ls -q | grep -q "${PROJECT}"; then echo "volumes still present"; exit 1; fi
echo "destroyed"

echo "== 4. new empty stack, restore"
# A new project gets its schema from the same migrations; then the data backup is restored
# with triggers disabled (session_replication_role = replica), as in Supabase's restore guide.
start
before_rows=$(psql_ -tAc "select count(*) from public.occurrences")
[ "$before_rows" = 0 ] || { echo "new stack is not empty"; exit 1; }
# The migrations of the new stack already wrote their singleton rows (settings, buckets): the
# tables present in the backup are emptied first on this NEW, disposable target only.
tables=$(grep -oE '^COPY "[^"]+"\."[^"]+"' "$WORK/data.sql" | sed 's/^COPY //' | paste -sd, -)
echo "restoring $(echo "$tables" | tr ',' '\n' | wc -l) tables"
{ echo "set session_replication_role = replica;"; echo "truncate $tables cascade;"; cat "$WORK/data.sql"; } \
  | docker exec -i "$DB" psql -v ON_ERROR_STOP=1 -U supabase_admin -d postgres -q -o /dev/null --single-transaction

echo "== 5. compare"
psql_ < "$ROOT/supabase/tests/upgrade/fingerprint.sql" > "$WORK/after.txt"
diff -u "$WORK/before.txt" "$WORK/after.txt" || { echo "FAIL: restored data differs"; exit 1; }
echo "PASS  restored data identical to the data before the backup"
code=$(signin); [ "$code" = 200 ] || { echo "FAIL: sign-in after restore (HTTP $code)"; exit 1; }
echo "PASS  users sign in on the restored environment"
echo "RESTORE DRILL PASSED"
