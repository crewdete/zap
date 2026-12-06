/**
 * CORS origin policy of the browser-facing Edge Functions (docs/SECURITY_AUDIT.md § Phase 10).
 * Pure TypeScript (no Deno APIs) so the web unit tests check it too.
 *
 * ALLOWED_ORIGINS (function secret) = comma-separated exact origins, e.g.
 *   https://app.example.com,http://tauri.localhost
 * - unset/empty → "*" (local development only; production MUST set it);
 * - set → the request's Origin is echoed only when it is in the list, otherwise no
 *   Access-Control-Allow-Origin header is sent and the browser blocks the response.
 * The APIs use bearer tokens, never cookies, so credentials are never allowed.
 */

export function parseAllowedOrigins(raw: string | undefined | null): string[] {
  return (raw ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

/** Value for Access-Control-Allow-Origin, or null to send none. */
export function allowOriginFor(origin: string | null, allowed: string[]): string | null {
  if (allowed.length === 0) return '*';
  if (!origin) return null;
  return allowed.includes(origin) ? origin : null;
}
