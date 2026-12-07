#!/usr/bin/env bash
# =============================================================================
# Upgrade / data-preservation test (docs/RELEASES.md § Upgrade test).
#
# Simulates updating a live installation from a previous release to this commit:
#   1. a DISPOSABLE Supabase stack (own project id → own containers and volumes) is started
#      from the previous release (git worktree at BASE_REF), with that release's migrations;
#   2. realistic records are created through that release's own functions
#      (supabase/upgrade-test/seed-baseline.sql) and fingerprinted;
#   3. this commit's migrations are applied INCREMENTALLY (`supabase migration up`, the local
#      equivalent of `supabase db push` in production) — no reset, no seed;
#   4. the fingerprint must be identical, preferences must be intact, users must still sign in.
# Also checks that no already-released migration file was edited.
#
# Never touches the developer's stack or data, but it needs the default local ports: stop
# your stack first with `npx supabase stop` (that keeps its data).
# Usage: scripts/upgrade-test.sh [BASE_REF]   (default: 83ff846, the release before Phase 10)
# =============================================================================
set -euo pipefail
BASE_REF="${1:-83ff846}"
ROOT="$(git rev-parse --show-toplevel)"
PROJECT=zpc-upgrade-test
CLI="npx -y supabase@3.5.0"
WORK="$(mktemp -d)"
WT="$WORK/baseline"
DB="supabase_db_${PROJECT}"
psql_() { docker exec -i "$DB" psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q "$@"; }
run_sql() { psql_ -o /dev/null "$@"; }

cleanup() {
  (cd "$WT" 2>/dev/null && $CLI stop --no-backup >/dev/null 2>&1) || true   # disposable volumes only
  git -C "$ROOT" worktree remove --force "$WT" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT
cd "$ROOT"

if docker ps --format '{{.Names}}' | grep -q '^supabase_db_'; then
  echo "A local Supabase stack is running (ports in use). Stop it first: npx supabase stop" >&2
  exit 2
fi

echo "== 0. released migrations are immutable (${BASE_REF} → HEAD)"
changed=$(git -C "$ROOT" diff --name-only --diff-filter=MDR "$BASE_REF" HEAD -- supabase/migrations || true)
if [ -n "$changed" ]; then echo "Released migrations were modified or removed:"; echo "$changed"; exit 1; fi
new=$(git -C "$ROOT" diff --name-only --diff-filter=A "$BASE_REF" HEAD -- supabase/migrations)
echo "new migrations:"; echo "${new:-  (none)}"

echo "== 1. previous release (${BASE_REF}) on a disposable stack"
git -C "$ROOT" worktree add --quiet --detach "$WT" "$BASE_REF"
cd "$WT"
sed -i "s/\"project_id\": \"zap-pro-connect\"/\"project_id\": \"${PROJECT}\"/" supabase/config.jsonc
grep -q "\"project_id\": \"${PROJECT}\"" supabase/config.jsonc
node web/scripts/generate-vapid.mjs > supabase/.env
$CLI start -x imgproxy,studio,logflare,vector,supavisor,postgres-meta,edge-runtime 2>&1 | grep -E "^Applying migration" || true

signin() {
  local api key
  api=$($CLI status -o env | sed -n 's/^API_URL="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p')
  key=$($CLI status -o env | sed -n 's/^PUBLISHABLE_KEY="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p')
  curl -s -o /dev/null -w '%{http_code}' -X POST "$api/auth/v1/token?grant_type=password" \
    -H "apikey: $key" -H 'Content-Type: application/json' \
    -d '{"email":"up-sup@upgrade.test","password":"Upgrade-Test-1"}'
}

echo "== 2. records created by the previous release"
run_sql < "$ROOT/supabase/upgrade-test/seed-baseline.sql"
psql_ < "$ROOT/supabase/upgrade-test/fingerprint.sql" > "$WORK/before.txt"
cat "$WORK/before.txt"
code=$(signin); [ "$code" = 200 ] || { echo "FIXTURE ERROR: sign-in fails before the upgrade (HTTP $code)"; exit 1; }
echo "existing user signs in before the upgrade: HTTP $code"

echo "== 3. incremental upgrade to HEAD (migration up; no reset, no seed)"
for f in $new; do cp "$ROOT/$f" supabase/migrations/; done
$CLI migration up
psql_ -tAc "select count(*) from supabase_migrations.schema_migrations" | sed 's/^/applied migrations: /'

echo "== 4. data, preferences and sign-in after the upgrade"
psql_ < "$ROOT/supabase/upgrade-test/fingerprint.sql" > "$WORK/after.txt"
if ! diff -u "$WORK/before.txt" "$WORK/after.txt"; then echo "FAIL: data changed by the upgrade"; exit 1; fi
echo "PASS  every table identical (rows and content), Auth users, identities and Storage objects"
mismatch=$(psql_ -tAc "select count(*) from auth.users u join public.profiles p on p.id = u.id
  where (u.raw_user_meta_data ->> 'locale') is distinct from p.preferred_locale")
[ "$mismatch" = 0 ] || { echo "FAIL: $mismatch users without their language in Auth metadata"; exit 1; }
kept=$(psql_ -tAc "select raw_user_meta_data ->> 'custom' from auth.users where email = 'up-sup@upgrade.test'")
[ "$kept" = kept ] || { echo "FAIL: other metadata keys were not kept"; exit 1; }
echo "PASS  languages mirrored for e-mails, other metadata kept"
uname=$(psql_ -tAc "select p.username from public.profiles p join auth.users u on u.id = p.id where u.email = 'up-sup@upgrade.test'")
[ "$uname" = up-sup ] || { echo "FAIL: existing account got username '$uname' (expected up-sup)"; exit 1; }
echo "PASS  existing accounts received a username from their e-mail (20261211100000)"
code=$(signin)
[ "$code" = 200 ] || { echo "FAIL: an existing user cannot sign in after the upgrade (HTTP $code)"; exit 1; }
echo "PASS  existing users still sign in"
echo "UPGRADE TEST PASSED (${BASE_REF} → $(git -C "$ROOT" rev-parse --short HEAD))"
