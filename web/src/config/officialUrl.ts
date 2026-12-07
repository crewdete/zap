/**
 * The official public URL of ZAP PRO | CONNECT (docs/DEPLOYMENT.md § 2). Single source of truth:
 *  - vite.config.ts uses it as the default VITE_PUBLIC_FORM_BASE_URL / VITE_PUBLIC_APP_URL of
 *    PRODUCTION builds only (Vercel production deployment, Windows app), never of previews;
 *  - lib/publicUrl.ts accepts this exact host in printed QR Codes, while every other
 *    *.vercel.app host (preview / per-deployment URLs) stays refused.
 * Printed QR Codes carry this URL forever: changing it needs a redirect from the old host.
 */
export const OFFICIAL_PUBLIC_URL = 'https://zappro-beige.vercel.app';
export const OFFICIAL_PUBLIC_HOST = new URL(OFFICIAL_PUBLIC_URL).hostname;

/**
 * Build-time defaults for the public URLs (used by vite.config.ts). Only PRODUCTION builds get
 * the official URL: the Vercel production deployment (VERCEL_ENV=production) and the Windows app
 * (Vite mode "desktop"). Preview and local builds get nothing, so previews never generate QR
 * Codes and send auth links to their own origin. A value set in the environment always wins.
 * Returns Vite `define` entries.
 */
export function publicUrlDefaults(
  vercelEnv: string | undefined,
  mode: string,
  env: Record<string, string | undefined>,
): Record<string, string> {
  if (vercelEnv !== 'production' && mode !== 'desktop') return {};
  const defaults: Record<string, string> = {};
  for (const key of ['VITE_PUBLIC_FORM_BASE_URL', 'VITE_PUBLIC_APP_URL']) {
    if (!env[key]?.trim()) defaults[`import.meta.env.${key}`] = JSON.stringify(OFFICIAL_PUBLIC_URL);
  }
  return defaults;
}
