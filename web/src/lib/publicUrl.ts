/**
 * Public URLs (docs/QR_CODE_SYSTEM.md § 2, docs/DEPLOYMENT.md § 3).
 *
 * Two different questions:
 *  1. QR base URL — what a PRINTED QR Code encodes. It must be permanent: an absolute https URL
 *     on the official public URL (VITE_PUBLIC_FORM_BASE_URL; config/officialUrl.ts). localhost,
 *     IP addresses, Vercel preview/temporary hosts (every *.vercel.app host except the official
 *     production one) and desktop-app origins are refused, and QR generation is blocked
 *     with a clear error instead of producing a QR that will break later.
 *     Only development and local demo builds may use a loopback http(s) URL, and those labels
 *     keep the visible TEST marker.
 *  2. Auth redirect URL — where invite / recovery e-mail links land. It must be a web URL that
 *     an e-mail client can open, never the desktop app's internal origin.
 */

import { OFFICIAL_PUBLIC_HOST } from '../config/officialUrl';

export type PublicUrlProblem = 'missing' | 'invalid' | 'insecure' | 'forbiddenHost';

export class PublicUrlError extends Error {
  constructor(readonly problem: PublicUrlProblem) {
    super(`Public URL ${problem}`);
  }
}

/** True inside the Windows desktop application (Tauri 2 injects this object). */
export function isDesktopApp(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

const LOOPBACK = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/** Hosts that are never acceptable in a printed QR Code. */
export function isForbiddenQrHost(host: string): boolean {
  const h = host.toLowerCase();
  if (h === OFFICIAL_PUBLIC_HOST) return false; // the official production URL (stable alias)
  return (
    LOOPBACK.test(h) ||
    IPV4.test(h) ||
    h.startsWith('[') || // IPv6 literal
    h === 'tauri.localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.vercel.app') || // preview / temporary deployments
    h.endsWith('.vercel.sh') ||
    !h.includes('.')
  );
}

function normalise(url: URL): string {
  return url.origin + url.pathname.replace(/\/+$/, '');
}

export interface QrBase {
  url: string;
  /** False for loopback bases accepted in development / local demo builds only. */
  production: boolean;
}

/**
 * Validates the QR base URL.
 * @param configured VITE_PUBLIC_FORM_BASE_URL
 * @param fallbackOrigin the page origin, used ONLY when loopback is allowed
 * @param allowLoopback true in development and local demo builds
 */
export function resolveQrBase(
  configured: string | undefined,
  fallbackOrigin: string,
  allowLoopback: boolean,
): QrBase {
  const raw = configured?.trim() || (allowLoopback ? fallbackOrigin : '');
  if (!raw) throw new PublicUrlError('missing');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new PublicUrlError('invalid');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new PublicUrlError('invalid');
  if (url.username || url.password || url.search || url.hash) throw new PublicUrlError('invalid');
  if (allowLoopback && LOOPBACK.test(url.hostname)) {
    return { url: normalise(url), production: false };
  }
  if (url.protocol !== 'https:') throw new PublicUrlError('insecure');
  if (isForbiddenQrHost(url.hostname)) throw new PublicUrlError('forbiddenHost');
  return { url: normalise(url), production: true };
}

function loopbackAllowed(): boolean {
  return import.meta.env.DEV || __DEMO_BUILD__;
}

/** QR base of this build (throws PublicUrlError when QR generation must be blocked). */
export function qrBase(): QrBase {
  return resolveQrBase(
    import.meta.env.VITE_PUBLIC_FORM_BASE_URL as string | undefined,
    isDesktopApp() ? '' : window.location.origin,
    loopbackAllowed(),
  );
}

/**
 * Base URL for links sent by e-mail (invite, recovery). Prefers VITE_PUBLIC_APP_URL, then the
 * public form base, then — on the website only — the page origin. Never a desktop origin.
 */
export function publicAppBaseUrl(
  appUrl: string | undefined = import.meta.env.VITE_PUBLIC_APP_URL as string | undefined,
  formUrl: string | undefined = import.meta.env.VITE_PUBLIC_FORM_BASE_URL as string | undefined,
  origin: string = typeof window === 'undefined' ? '' : window.location.origin,
  desktop: boolean = isDesktopApp(),
): string {
  for (const candidate of [appUrl, formUrl, desktop ? '' : origin]) {
    const raw = candidate?.trim();
    if (!raw) continue;
    try {
      const url = new URL(raw);
      if (url.protocol === 'https:' || url.protocol === 'http:') return normalise(url);
    } catch {
      // try the next candidate
    }
  }
  throw new PublicUrlError('missing');
}

export function authRedirectUrl(path: string): string {
  return `${publicAppBaseUrl()}${path.startsWith('/') ? path : `/${path}`}`;
}

/**
 * Where a password-reset link should open. In the desktop app it is the app itself
 * (zappro://reset-password, docs/DESKTOP.md § Deep links; the Supabase redirect allowlist must
 * contain it, otherwise Supabase falls back to the website). Elsewhere, the website.
 */
export function recoveryRedirectUrl(desktop: boolean = isDesktopApp()): string {
  return desktop ? 'zappro://reset-password' : authRedirectUrl('/reset-password');
}
