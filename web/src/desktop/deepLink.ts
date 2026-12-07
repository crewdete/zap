/**
 * zappro:// deep links (docs/DESKTOP.md § Deep links). Pure, so it is unit-tested.
 *
 *   zappro://login                                      → /login
 *   zappro://admin/occurrences/<id>                     → /admin/occurrences/<id>
 *
 * Only the app's own screens are reachable; anything else (other paths, credentials in the
 * URL, other schemes) is ignored. The fragment is dropped.
 */
export const DEEP_LINK_SCHEME = 'zappro';
const ALLOWED = [/^\/login$/, /^\/admin(\/[\w/-]*)?$/, /^\/app(\/[\w/-]*)?$/];

export function deepLinkPath(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== `${DEEP_LINK_SCHEME}:` || url.username || url.password) return null;
  // zappro://login?x parses as host "login"; zappro:///login as path.
  const path = `/${[url.hostname, ...url.pathname.split('/')].filter(Boolean).join('/')}`;
  if (path.includes('..') || !ALLOWED.some((re) => re.test(path))) return null;
  return `${path}${url.search}`;
}
