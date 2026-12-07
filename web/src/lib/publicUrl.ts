/**
 * Public URLs (docs/QR_CODE_SYSTEM.md § 2, docs/DEPLOYMENT.md § 3).
 *
 * QR base URL — what a PRINTED QR Code encodes. It must be permanent: an absolute https URL
 *     on the official public URL (VITE_PUBLIC_FORM_BASE_URL; config/officialUrl.ts). localhost,
 *     IP addresses, Vercel preview/temporary hosts (every *.vercel.app host except the official
 *     production one) and desktop-app origins are refused, and QR generation is blocked
 *     with a clear error instead of producing a QR that will break later.
 *     Only development and local demo builds may use a loopback http(s) URL, and those labels
 *     keep the visible TEST marker.
 * (No e-mail links exist: staff sign in with a username, docs/AUTHENTICATION.md.)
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

/**
 * True when QR Codes made with these settings are for real use: the base resolves to a
 * permanent https URL. False for loopback bases (development / local demo) and when QR
 * generation is blocked (no valid base). Drives the "test environment" warning.
 */
export function isProductionQrBase(
  configured: string | undefined,
  fallbackOrigin: string,
  allowLoopback: boolean,
): boolean {
  try {
    return resolveQrBase(configured, fallbackOrigin, allowLoopback).production;
  } catch {
    return false;
  }
}

/** Whether this build makes production QR Codes (see isProductionQrBase). */
export function qrBuildIsProduction(): boolean {
  return isProductionQrBase(
    import.meta.env.VITE_PUBLIC_FORM_BASE_URL as string | undefined,
    isDesktopApp() ? '' : window.location.origin,
    loopbackAllowed(),
  );
}

/** QR base of this build (throws PublicUrlError when QR generation must be blocked). */
export function qrBase(): QrBase {
  return resolveQrBase(
    import.meta.env.VITE_PUBLIC_FORM_BASE_URL as string | undefined,
    isDesktopApp() ? '' : window.location.origin,
    loopbackAllowed(),
  );
}
