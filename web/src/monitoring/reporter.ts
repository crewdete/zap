/**
 * Frontend error reporting (docs/MONITORING.md): uncaught errors, unhandled promise
 * rejections and React render crashes are sent to a Sentry-compatible server when
 * VITE_SENTRY_DSN is set (a public DSN: it only allows sending events). Off otherwise, and
 * always off in the demo build. Every event is scrubbed by the shared core: no user identity,
 * no query strings or fragments (auth links), QR tokens masked.
 */
import {
  buildEnvelope,
  parseDsn,
  type MonitoringEvent,
} from '../../../supabase/functions/_shared/monitoringCore';
import { APP_ENV, APP_RELEASE } from '../lib/version';

const MAX_EVENTS_PER_PAGE = 10;
let sent = 0;
const seen = new Set<string>();
let started = false;

const dsn = __DEMO_BUILD__ ? null : parseDsn(import.meta.env.VITE_SENTRY_DSN as string | undefined);

export const monitoringEnabled = dsn !== null;

function surface(): string {
  if (typeof window === 'undefined') return 'unknown';
  if ('__TAURI_INTERNALS__' in window) return 'desktop';
  return window.location.pathname.startsWith('/q/') ? 'public-form' : 'web';
}

export function captureError(error: unknown, tags: Record<string, string> = {}): void {
  if (!dsn || sent >= MAX_EVENTS_PER_PAGE) return;
  const err =
    error instanceof Error
      ? error
      : new Error(typeof error === 'string' ? error : 'Non-error thrown');
  const key = `${err.name}:${err.message}`;
  if (seen.has(key)) return;
  seen.add(key);
  sent += 1;
  const event: MonitoringEvent = {
    type: err.name,
    message: err.message,
    stack: err.stack,
    platform: 'javascript',
    release: APP_RELEASE,
    environment: APP_ENV,
    url: window.location.href,
    tags: { surface: surface(), ...tags },
  };
  try {
    void fetch(dsn.envelopeUrl, {
      method: 'POST',
      body: buildEnvelope(event, dsn),
      keepalive: true,
      // text/plain (the fetch default for a string) keeps this a simple CORS request.
    }).catch(() => undefined);
  } catch {
    /* never let reporting break the app */
  }
}

/** Installs the global handlers once. Safe to call when monitoring is off (no-op). */
export function startMonitoring(): void {
  if (!dsn || started) return;
  started = true;
  window.addEventListener('error', (e) => {
    // Resource load errors (img/script) have no error object: not application errors.
    if (e.error || e.message) captureError(e.error ?? e.message, { mechanism: 'onerror' });
  });
  window.addEventListener('unhandledrejection', (e) =>
    captureError(e.reason, { mechanism: 'unhandledrejection' }),
  );
}
