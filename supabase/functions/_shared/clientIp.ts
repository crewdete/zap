/**
 * Where the Edge Functions read the caller's address for rate limits and sign-in lockout
 * (public-form, auth-login; decision D-04, docs/DEPLOYMENT.md).
 *
 * PUBLIC_FORM_CLIENT_IP (optional secret):
 *   "xff-right" = last X-Forwarded-For entry (appended by the trusted gateway);
 *   "xff-left"  = first entry;
 *   any other value = the name of a header set by the gateway.
 * Unset: hosted projects (*.supabase.co) use "cf-connecting-ip", which the hosted edge
 * (Cloudflare) sets itself and a client cannot forge; checked on the production project,
 * where it equals the gateway's x-real-ip. Elsewhere (local stack behind Kong) "xff-right".
 */
export function clientIpSource(
  configured: string | undefined,
  supabaseUrl: string | undefined,
): string {
  if (configured && configured.trim()) return configured.trim().toLowerCase();
  let hosted = false;
  try {
    hosted = new URL(supabaseUrl ?? '').hostname.endsWith('.supabase.co');
  } catch {
    hosted = false;
  }
  return hosted ? 'cf-connecting-ip' : 'xff-right';
}

export function clientIpFrom(req: Request, source: string): string {
  if (source === 'xff-right' || source === 'xff-left') {
    const parts = (req.headers.get('x-forwarded-for') ?? '')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    return (source === 'xff-right' ? parts.at(-1) : parts[0]) ?? 'unknown';
  }
  return req.headers.get(source)?.trim() || 'unknown';
}
