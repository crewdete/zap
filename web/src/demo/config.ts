/**
 * Demonstration mode (Phase 06.1, docs/DEMO_ENVIRONMENT.md).
 *
 * Off unless the bundle is BUILT with VITE_DEMO_MODE=true (the demo runner does this). In a
 * normal build DEMO_BUILD is the constant `false`, so the demo page, its role buttons and the
 * demo account list are removed from the bundle. Even in a demo build the mode stays inactive
 * unless the Supabase URL is a local or private-network address: the demo can never be pointed
 * at a hosted (production) project. Demo accounts exist only in the local demo database.
 */
export const DEMO_BUILD: boolean = __DEMO_BUILD__;

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function isPrivateIPv4(host: string): boolean {
  const m = IPV4.exec(host);
  if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number) as [number, number, number, number];
  if ([a, b, c, d].some((n) => n > 255)) return false;
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

/** True for localhost, loopback, RFC 1918 addresses and *.local mDNS names. */
export function isLocalOrPrivateHost(url: string | undefined): boolean {
  if (!url) return false;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host === 'localhost' || host === '[::1]' || host.endsWith('.local')) return true;
  return isPrivateIPv4(host);
}

/** Demo mode is active only in a demo build that talks to a local/private Supabase stack. */
export function isDemoMode(): boolean {
  return (
    DEMO_BUILD && isLocalOrPrivateHost(import.meta.env.VITE_SUPABASE_URL as string | undefined)
  );
}
