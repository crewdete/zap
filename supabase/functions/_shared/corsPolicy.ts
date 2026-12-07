/**
 * CORS origin policy of the browser-facing Edge Functions (docs/SECURITY_AUDIT.md § Phase 10).
 * Pure TypeScript (no Deno APIs) so the web unit tests check it too.
 *
 * ALLOWED_ORIGINS (function secret) = comma-separated exact origins, e.g.
 *   https://app.example.com,http://tauri.localhost
 * - unset/empty on a hosted project (SUPABASE_URL on *.supabase.co) or with
 *   ZPC_ENVIRONMENT=production → PRODUCTION_DEFAULT_ORIGINS (the official app URL and the
 *   Windows app), never "*": a forgotten secret fails closed;
 * - unset/empty elsewhere → "*" (local development only);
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

/**
 * Origins allowed when ALLOWED_ORIGINS is not set on a production/hosted project: the
 * official app URL (must equal web/src/config/officialUrl.ts, unit-tested) and the Windows
 * app's WebView2 origin.
 */
export const PRODUCTION_DEFAULT_ORIGINS = ['https://zappro-beige.vercel.app', 'http://tauri.localhost'];

/** The origin list in force for this function instance. */
export function effectiveAllowedOrigins(
  raw: string | undefined | null,
  environment: string | undefined | null,
  supabaseUrl: string | undefined | null,
): string[] {
  const configured = parseAllowedOrigins(raw);
  if (configured.length) return configured;
  let hosted = false;
  try {
    hosted = new URL(supabaseUrl ?? '').hostname.endsWith('.supabase.co');
  } catch {
    hosted = false;
  }
  return hosted || environment === 'production' ? [...PRODUCTION_DEFAULT_ORIGINS] : [];
}

/** Value for Access-Control-Allow-Origin, or null to send none. */
export function allowOriginFor(origin: string | null, allowed: string[]): string | null {
  if (allowed.length === 0) return '*';
  if (!origin) return null;
  return allowed.includes(origin) ? origin : null;
}
