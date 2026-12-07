/**
 * Wraps a Deno.serve handler: applies the function's CORS headers and the origin policy
 * (./corsPolicy.ts, secret ALLOWED_ORIGINS) to EVERY response, preflight included.
 */
import { allowOriginFor, effectiveAllowedOrigins } from './corsPolicy.ts';

const ALLOWED = effectiveAllowedOrigins(
  Deno.env.get('ALLOWED_ORIGINS'),
  Deno.env.get('ZPC_ENVIRONMENT'),
  Deno.env.get('SUPABASE_URL'),
);

export function withCors(
  base: Record<string, string>,
  handler: (req: Request) => Response | Promise<Response>,
): (req: Request) => Promise<Response> {
  return async (req) => {
    const res = await handler(req);
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(base)) headers.set(k, v);
    headers.delete('Access-Control-Allow-Origin');
    const allow = allowOriginFor(req.headers.get('origin'), ALLOWED);
    if (allow) headers.set('Access-Control-Allow-Origin', allow);
    if (allow !== '*') headers.append('Vary', 'Origin');
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  };
}
