import type { AppRole } from '../auth/types';

/**
 * Demo-only identities (fictional people). They are created exactly like this by
 * `web/scripts/demo.mjs` in the LOCAL demo database and exist nowhere else. The shared demo
 * password comes from the demo build (VITE_DEMO_PASSWORD, written by the demo runner).
 */
export interface DemoAccount {
  key: 'admin' | 'coordinator' | 'supervisor';
  role: AppRole;
  email: string;
  name: string;
}

export const DEMO_ACCOUNTS: readonly DemoAccount[] = [
  { key: 'admin', role: 'admin', email: 'adm@demo.zap.test', name: 'Helena Duarte (demo)' },
  {
    key: 'supervisor',
    role: 'supervisor',
    email: 'encarregado@demo.zap.test',
    name: 'Joana Prado (demo)',
  },
  {
    key: 'coordinator',
    role: 'coordinator',
    email: 'coordenacao@demo.zap.test',
    name: 'Marcos Vieira (demo)',
  },
];

export function demoPassword(): string {
  return (import.meta.env.VITE_DEMO_PASSWORD as string | undefined) ?? '';
}

export interface DemoForm {
  label: string;
  token: string;
}

/** Demo QR forms written by the runner after seeding (local tokens, not production QR Codes). */
export function demoForms(): DemoForm[] {
  try {
    const raw = (import.meta.env.VITE_DEMO_FORMS as string | undefined) ?? '[]';
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.filter(
      (f): f is DemoForm =>
        !!f &&
        typeof (f as DemoForm).label === 'string' &&
        typeof (f as DemoForm).token === 'string' &&
        /^[A-Za-z0-9_-]{8,128}$/.test((f as DemoForm).token),
    );
  } catch {
    return [];
  }
}
