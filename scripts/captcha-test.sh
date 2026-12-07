#!/usr/bin/env bash
# =============================================================================
# CAPTCHA (Cloudflare Turnstile) server-side enforcement test (docs/SECURITY_AUDIT.md).
#
# Starts a DISPOSABLE Supabase stack (own project id, ports shifted +1000, so it can run next
# to the developer's stack and never touches it) with Auth CAPTCHA enabled, and checks against
# the real Supabase Auth server (GoTrue) and the real Cloudflare siteverify API, using
# Cloudflare's documented TEST secrets (not credentials):
#   1x0000000000000000000000000000000AA  always passes
#   2x0000000000000000000000000000000AA  always fails
# Phase A (always-pass secret): sign-in WITHOUT a token is refused, both at Supabase Auth and
#   through the app's username sign-in function (auth-login); with a token a session is issued
#   (proves the token is forwarded and accepted). Also the real sign-in page in a browser.
# Phase B (always-fail secret): a token that Cloudflare rejects never yields a session
#   (no fail-open path).
# Usage: scripts/captcha-test.sh
# =============================================================================
set -euo pipefail
ROOT="$(git rev-parse --show-toplevel)"
PROJECT=zpc-captcha-test
CLI="npx -y supabase@3.5.0"
WORK="$(mktemp -d)"
AUTH="supabase_auth_${PROJECT}"
PASS_SECRET=1x0000000000000000000000000000000AA
FAIL_SECRET=2x0000000000000000000000000000000AA
TEST_TOKEN=XXXX.DUMMY.TOKEN.XXXX
EMAIL=u-captchatest@accounts.zappro.invalid
USERNAME=captcha.test
PASSWORD=48151623

cleanup() { (cd "$WORK" && $CLI stop --no-backup >/dev/null 2>&1) || true; rm -rf "$WORK"; }
trap cleanup EXIT

fail() { echo "FAIL  $*"; exit 1; }
pass() { echo "PASS  $*"; }

cp -r "$ROOT/supabase" "$WORK/supabase"
rm -rf "$WORK/supabase/.temp" "$WORK/supabase/.branches"
cd "$WORK"
cfg=supabase/config.jsonc
sed -i "s/\"project_id\": \"zap-pro-connect\"/\"project_id\": \"${PROJECT}\"/" "$cfg"
sed -i -E 's/("(port|shadow_port)": )543([0-9]{2})/\1553\3/; s/"inspector_port": 8083/"inspector_port": 8093/' "$cfg"
# Enable CAPTCHA in this disposable copy only (the repository keeps it off for local work).
python3 - "$cfg" <<'EOF'
import re, sys
p = sys.argv[1]; s = open(p).read()
s, n = re.subn(r'("captcha": \{\s*"enabled": )false', r'\1true', s)
assert n == 1, "captcha block not found"
open(p, 'w').write(s)
EOF
grep -q "\"project_id\": \"${PROJECT}\"" "$cfg"
grep -q '"port": 55321' "$cfg"

start_stack() {
  {
    node "$ROOT/web/scripts/generate-vapid.mjs"
    echo "SUPABASE_AUTH_CAPTCHA_SECRET=$1"
  } > supabase/.env
  $CLI start -x imgproxy,studio,logflare,vector,supavisor,postgres-meta,realtime,storage-api,mailpit >/dev/null 2>&1
  # Behind a TLS-intercepting proxy (this development sandbox) the container must trust its CA;
  # on GitHub runners there is none and the container's own trust store is used.
  if [ -f /root/.ccr/ca-bundle.crt ]; then
    docker cp /root/.ccr/ca-bundle.crt "$AUTH:/etc/ssl/certs/ca-certificates.crt"
    docker restart "$AUTH" >/dev/null
  fi
  API=$($CLI status -o env | sed -n 's/^API_URL="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p')
  ANON=$($CLI status -o env | sed -n 's/^PUBLISHABLE_KEY="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p')
  SECRET=$($CLI status -o env | sed -n 's/^SECRET_KEY="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p')
  for _ in $(seq 1 30); do curl -sf "$API/auth/v1/health" -H "apikey: $ANON" >/dev/null && break; sleep 1; done
}

# POST helper: prints "<http status> <body>"
post() { curl -s -o /tmp/zpc-captcha-body -w '%{http_code}' -X POST "$API$1" -H "apikey: $ANON" -H 'Content-Type: application/json' -d "$2"; echo " $(head -c 300 /tmp/zpc-captcha-body)"; }
signin_body() { printf '{"email":"%s","password":"%s"%s}' "$EMAIL" "$PASSWORD" "$1"; }
with_token() { printf ',"gotrue_meta_security":{"captcha_token":"%s"}' "$1"; }

echo "== Phase A: CAPTCHA on, always-pass test secret"
start_stack "$PASS_SECRET"
# The test account is created with the admin API (service key), which CAPTCHA does not cover.
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$API/auth/v1/admin/users" -H "apikey: $SECRET" \
  -H "Authorization: Bearer $SECRET" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\",\"email_confirm\":true}")
[ "$code" = 200 ] || fail "admin create user ($code)"
# Its staff profile (username sign-in), as the first-administrator procedure does.
docker exec -i "supabase_db_${PROJECT}" psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q -c \
  "insert into public.profiles (id, full_name, username, email, role, condominium_scope)
   select id, 'Captcha Test', '$USERNAME', null, 'admin', 'all' from auth.users where email = '$EMAIL'" \
  || fail "profile insert"
for _ in $(seq 1 30); do
  curl -s -o /dev/null -X OPTIONS "$API/functions/v1/auth-login" && break; sleep 1
done

r=$(post '/auth/v1/token?grant_type=password' "$(signin_body '')")
case "$r" in 400*captcha*|401*captcha*) pass "sign-in without a token refused (${r:0:3})";; *) fail "sign-in without a token: $r";; esac
echo "$r" | grep -q access_token && fail "a session was issued without a token"

r=$(post '/auth/v1/token?grant_type=password' "$(signin_body "$(with_token '')")")
case "$r" in 400*captcha*|401*captcha*) pass "sign-in with an empty token refused (${r:0:3})";; *) fail "empty token: $r";; esac

r=$(post '/auth/v1/recover' "{\"email\":\"$EMAIL\"}")
case "$r" in 400*captcha*|401*captcha*) pass "password recovery without a token refused (${r:0:3})";; *) fail "recovery without a token: $r";; esac

r=$(post '/auth/v1/token?grant_type=password' "$(signin_body "$(with_token "$TEST_TOKEN")")")
case "$r" in 200*access_token*) pass "sign-in with a token Cloudflare accepts issues a session";; *) fail "valid test token: $r";; esac

# The app's sign-in path: username + password through auth-login, which forwards the token.
login_body() { printf '{"username":"%s","password":"%s"%s}' "$USERNAME" "$PASSWORD" "$1"; }
r=$(post '/functions/v1/auth-login' "$(login_body '')")
case "$r" in 400*captcha_failed*) pass "username sign-in without a token refused (auth-login 400)";; *) fail "auth-login without a token: $r";; esac
r=$(post '/functions/v1/auth-login' "$(login_body ",\"captcha_token\":\"$TEST_TOKEN\"")")
case "$r" in 200*access_token*) pass "username sign-in with an accepted token issues a session (auth-login)";; *) fail "auth-login with token: $r";; esac

# Browser: the real sign-in page with Cloudflare's always-pass TEST site key.
if [ -d "$ROOT/web/node_modules/@playwright/test" ]; then
  (cd "$ROOT/web" && VITE_SUPABASE_URL="$API" VITE_SUPABASE_PUBLISHABLE_KEY="$ANON" \
    VITE_TURNSTILE_SITE_KEY=1x00000000000000000000AA VITE_PUBLIC_FORM_BASE_URL= \
    npx vite --port 3100 --strictPort >"$WORK/vite.log" 2>&1) &
  VITE_PID=$!
  for _ in $(seq 1 60); do curl -sf http://127.0.0.1:3100/login >/dev/null && break; sleep 1; done
  (cd "$ROOT/web" && APP_URL=http://127.0.0.1:3100 USERNAME="$USERNAME" PASSWORD="$PASSWORD" \
    node e2e/captcha/login-with-turnstile.mjs) || { kill $VITE_PID; pkill -f "vite --port 3100" || true; fail "browser sign-in with Turnstile"; }
  kill $VITE_PID 2>/dev/null || true; pkill -f "vite --port 3100" || true
else
  echo "SKIP  browser step (web dependencies not installed)"
fi

$CLI stop --no-backup >/dev/null 2>&1

echo "== Phase B: CAPTCHA on, always-fail test secret"
start_stack "$FAIL_SECRET"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$API/auth/v1/admin/users" -H "apikey: $SECRET" \
  -H "Authorization: Bearer $SECRET" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\",\"email_confirm\":true}")
[ "$code" = 200 ] || fail "admin create user ($code)"
r=$(post '/auth/v1/token?grant_type=password' "$(signin_body "$(with_token "$TEST_TOKEN")")")
echo "$r" | grep -q access_token && fail "a token Cloudflare rejects still issued a session: $r"
case "$r" in 4*captcha*) pass "a token Cloudflare rejects is refused (${r:0:3})";; *) fail "rejected token: $r";; esac
r=$(post '/auth/v1/recover' "{\"email\":\"$EMAIL\",\"gotrue_meta_security\":{\"captcha_token\":\"$TEST_TOKEN\"}}")
case "$r" in 4*captcha*) pass "recovery with a rejected token refused (${r:0:3})";; *) fail "recovery with rejected token: $r";; esac

echo "CAPTCHA ENFORCEMENT TEST PASSED"
