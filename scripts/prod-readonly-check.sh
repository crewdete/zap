#!/usr/bin/env bash
# =============================================================================
# READ-ONLY check of a hosted Supabase project against the configuration ZAP PRO | CONNECT
# requires (docs/DEPLOYMENT.md § 3). Uses only GET requests of the Supabase Management API:
# it changes nothing, runs no migration and never prints a secret value (only secret NAMES).
#
#   SUPABASE_ACCESS_TOKEN=<personal access token> scripts/prod-readonly-check.sh <project-ref>
#
# The token stays in the environment of this shell; it is never written to disk or logged.
# Field names follow the Management API (GET /v1/projects/{ref}/config/auth). A field the API
# does not return is reported as UNKNOWN (check it in the dashboard), never as a pass.
# Not yet exercised with a Management API token (none is available in the build environment).
# =============================================================================
set -uo pipefail
REF="${1:?usage: prod-readonly-check.sh <project-ref>}"
: "${SUPABASE_ACCESS_TOKEN:?set SUPABASE_ACCESS_TOKEN (personal access token)}"
API="https://api.supabase.com/v1/projects/$REF"
URL="https://zappro-beige.vercel.app"
FAILS=0

get() { curl -sS --fail -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" "$API$1"; }
pass() { echo "PASS     $*"; }
bad() { echo "FAIL     $*"; FAILS=$((FAILS + 1)); }
unknown() { echo "UNKNOWN  $*"; }

check() { # check <label> <jq expression on auth config> <expected>
  local v; v=$(jq -r "$2 // \"__missing__\"" <<<"$AUTH")
  if [ "$v" = "__missing__" ]; then unknown "$1 (not returned by the API)"
  elif [ "$v" = "$3" ]; then pass "$1 = $v"
  else bad "$1 = $v (expected $3)"; fi
}

echo "== project"
P=$(curl -sS --fail -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" "https://api.supabase.com/v1/projects/$REF") \
  || { echo "cannot read project $REF (token or ref wrong)"; exit 2; }
jq -r '"name: \(.name)  region: \(.region)  status: \(.status)  postgres: \(.database.version // "?")"' <<<"$P"

echo "== authentication"
AUTH=$(get /config/auth) || { echo "cannot read auth config"; exit 2; }
check "Site URL" '.site_url' "$URL"
allow=$(jq -r '.uri_allow_list // ""' <<<"$AUTH")
if [ -z "$allow" ]; then pass "no redirect URLs (no e-mail links exist)"; else bad "redirect allowlist should be empty: $allow"; fi
check "self sign-up disabled" '.disable_signup' true
check "refresh token rotation" '.refresh_token_rotation_enabled' true
check "minimum password length" '.password_min_length' 8
req=$(jq -r '.password_required_characters // ""' <<<"$AUTH")
if [ -z "$req" ]; then pass "no password character-class requirement (8-digit passwords)"; else bad "password requirements '$req' would refuse 8-digit passwords"; fi
check "secure password change off" '.security_update_password_require_reauthentication' false
check "Send Email hook enabled" '.hook_send_email_enabled' true
check "Send Email hook discards" '.hook_send_email_uri' 'pg-functions://postgres/public/zpc_send_email_discard'
echo "INFO     CAPTCHA: $(jq -r '.security_captcha_enabled // "not returned"' <<<"$AUTH") (optional; needs VITE_TURNSTILE_SITE_KEY too)"
smtp=$(jq -r '.smtp_host // ""' <<<"$AUTH")
[ -z "$smtp" ] && pass "no SMTP (the system sends no e-mail)" || echo "INFO     SMTP host set ($smtp): unused, the Send Email hook discards every message"

echo "== Edge Functions"
FN=$(get /functions) || FN='[]'
for f in auth-login admin-users occurrence-media public-form dispatch-push health; do
  row=$(jq -c --arg f "$f" '.[] | select(.slug == $f)' <<<"$FN")
  if [ -z "$row" ]; then bad "function $f not deployed"; continue; fi
  jwt=$(jq -r '.verify_jwt' <<<"$row")
  case "$f" in
    auth-login|public-form|dispatch-push|health) want=false ;;
    *) want=true ;;
  esac
  [ "$jwt" = "$want" ] && pass "function $f (verify_jwt=$jwt)" || bad "function $f verify_jwt=$jwt (expected $want)"
done

echo "== Edge secrets (names only)"
SEC=$(get /secrets) || SEC='[]'
for s in VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY VAPID_SUBJECT; do
  jq -e --arg s "$s" 'any(.[]; .name == $s)' <<<"$SEC" >/dev/null && pass "secret $s present" || unknown "secret $s missing (Web Push stays off until set)"
done
for s in ALLOWED_ORIGINS PUBLIC_FORM_CLIENT_IP ZPC_RELEASE ZPC_ENVIRONMENT; do
  jq -e --arg s "$s" 'any(.[]; .name == $s)' <<<"$SEC" >/dev/null && echo "INFO     secret $s set (overrides the hosted default)" || pass "secret $s unset (hosted default)"
done
jq -e 'any(.[]; .name == "SENTRY_DSN")' <<<"$SEC" >/dev/null && pass "secret SENTRY_DSN present" || unknown "SENTRY_DSN not set (monitoring off)"
jq -e 'any(.[]; .name == "PUSH_TEST_ENDPOINT_ORIGINS")' <<<"$SEC" >/dev/null && bad "PUSH_TEST_ENDPOINT_ORIGINS must not exist in production" || pass "no test-only push origins"

echo "== health endpoint"
code=$(curl -s -o /dev/null -w '%{http_code}' "https://$REF.supabase.co/functions/v1/health")
[ "$code" = 200 ] && pass "health 200" || bad "health returned $code"

echo
[ "$FAILS" -eq 0 ] && echo "ALL CHECKS PASSED (review UNKNOWN lines in the dashboard)" || echo "$FAILS check(s) failed"
exit $(( FAILS > 0 ))
