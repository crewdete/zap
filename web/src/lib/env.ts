/**
 * Frontend configuration. Only PUBLIC values may reach the browser bundle.
 * The Supabase secret / service-role key is refused here as a last line of
 * defence (docs/TECHNICAL_ARCHITECTURE.md § 6).
 */

export class ConfigError extends Error {}

function decodeJwtRole(key: string): string | null {
  const parts = key.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const json = atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'));
    const payload: unknown = JSON.parse(json);
    if (payload && typeof payload === 'object' && 'role' in payload) {
      return String((payload as { role: unknown }).role);
    }
  } catch {
    return null;
  }
  return null;
}

/** Throws if the key is missing or is a privileged (secret / service_role) key. */
export function assertPublicKey(key: string | undefined): string {
  if (!key) throw new ConfigError('VITE_SUPABASE_PUBLISHABLE_KEY is not set.');
  if (key.startsWith('sb_secret_') || decodeJwtRole(key) === 'service_role') {
    throw new ConfigError(
      'A privileged Supabase key was provided to the frontend. Use the publishable (anon) key only.',
    );
  }
  return key;
}

export function assertUrl(url: string | undefined): string {
  if (!url) throw new ConfigError('VITE_SUPABASE_URL is not set.');
  try {
    new URL(url);
  } catch {
    throw new ConfigError('VITE_SUPABASE_URL is not a valid URL.');
  }
  return url;
}

export function readConfig() {
  return {
    supabaseUrl: assertUrl(import.meta.env.VITE_SUPABASE_URL as string | undefined),
    supabaseKey: assertPublicKey(
      import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined,
    ),
  };
}
