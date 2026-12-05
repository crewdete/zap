/**
 * Demo-only constants shared by the demo runner (web/scripts/demo.mjs) and checked against the
 * frontend's copy (src/demo/accounts.ts) by a unit test. LOCAL DEMO ONLY: these fictional
 * accounts are created only in the local demo database; the password is documented in
 * docs/DEMO_ENVIRONMENT.md and protects nothing real.
 */
export const DEMO_PASSWORD = 'Demo-Zap-2026';

/** Dedicated demonstration identities (reserved `.test` domain, fictional names). */
export const DEMO_STAFF = [
  {
    key: 'admin',
    role: 'admin',
    scope: 'all',
    condominiums: [],
    email: 'adm@demo.zap.test',
    name: 'Helena Duarte (demo)',
  },
  {
    key: 'coordinator',
    role: 'coordinator',
    scope: 'all',
    condominiums: [],
    email: 'coordenacao@demo.zap.test',
    name: 'Marcos Vieira (demo)',
  },
  {
    key: 'coordinator2',
    role: 'coordinator',
    scope: 'assigned',
    condominiums: ['C2', 'C4'],
    email: 'patricia@demo.zap.test',
    name: 'Patrícia Lopes (demo)',
  },
  {
    key: 'supervisor',
    role: 'supervisor',
    scope: 'assigned',
    condominiums: ['C1', 'C2'],
    email: 'encarregado@demo.zap.test',
    name: 'Joana Prado (demo)',
  },
  {
    key: 'supervisor2',
    role: 'supervisor',
    scope: 'assigned',
    condominiums: ['C1', 'C3'],
    email: 'diego@demo.zap.test',
    name: 'Diego Ramos (demo)',
  },
  {
    key: 'supervisor3',
    role: 'supervisor',
    scope: 'assigned',
    condominiums: ['C3'],
    email: 'rafael@demo.zap.test',
    name: 'Rafael Nunes (demo)',
  },
  {
    key: 'supervisor4',
    role: 'supervisor',
    scope: 'assigned',
    condominiums: ['C4'],
    email: 'bruno@demo.zap.test',
    name: 'Bruno Teixeira (demo)',
  },
];

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/** Same rule as src/demo/config.ts: localhost, loopback, RFC 1918, *.local. */
export function isLocalOrPrivateUrl(url) {
  let host;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host === 'localhost' || host === '[::1]' || host.endsWith('.local')) return true;
  const m = IPV4.exec(host);
  if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number);
  if ([a, b, c, d].some((n) => n > 255)) return false;
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}
