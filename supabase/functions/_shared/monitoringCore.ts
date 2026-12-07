/**
 * Error monitoring core (docs/MONITORING.md). Pure: no Deno or DOM API, so the web app
 * (web/src/monitoring) and the Edge Functions (./monitor.ts) share it, and unit tests run it.
 *
 * Events use the Sentry envelope protocol (sentry_version 7), accepted by Sentry and by
 * compatible open-source servers (e.g. GlitchTip). No SDK dependency.
 *
 * Privacy: events carry no user identity, no request bodies, headers or cookies, and every
 * string goes through scrub() first. URLs lose their query and fragment (auth links carry
 * token_hash / access_token there), and the QR token in /q/<token> is masked.
 */

export interface Dsn {
  publicKey: string;
  /** Envelope endpoint, with the authentication query (no secret: only the public key). */
  envelopeUrl: string;
  raw: string;
}

/** Parses a DSN such as https://<public key>@o1.ingest.sentry.io/123. Null when invalid. */
export function parseDsn(raw: string | undefined | null): Dsn | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const publicKey = decodeURIComponent(url.username);
  const segments = url.pathname.split("/").filter(Boolean);
  const projectId = segments.pop();
  if (!publicKey || !projectId || !/^\d+$/.test(projectId)) return null;
  const prefix = segments.length ? `/${segments.join("/")}` : "";
  const query = `sentry_key=${encodeURIComponent(publicKey)}&sentry_version=7&sentry_client=zpc-monitor%2F1.0`;
  return {
    publicKey,
    envelopeUrl: `${url.protocol}//${url.host}${prefix}/api/${projectId}/envelope/?${query}`,
    raw: raw.trim(),
  };
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const JWT = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;
const BEARER = /\b(Bearer|apikey)\s+[^\s,;"']+/gi;
const QR_PATH = /\/q\/[A-Za-z0-9_-]+/g;
const SECRET_PARAM =
  /\b(token_hash|access_token|refresh_token|code|token|apikey|key|password)=([^&\s#"']+)/gi;
const UUID =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
// Hex / base64url secrets (token hashes, keys). QR tokens (22 chars) are caught by QR_PATH in
// URLs and by MIXED_TOKEN in text.
const LONG_TOKEN = /\b[A-Za-z0-9_]{32,}\b/g;
const MIXED_TOKEN =
  /\b(?=[A-Za-z0-9_]*\d)(?=[A-Za-z0-9_]*[a-z])(?=[A-Za-z0-9_]*[A-Z])[A-Za-z0-9_]{20,31}\b/g;
const LONG_NUMBER = /\b\d[\d .-]{7,}\d\b/g;

/** Removes personal data and credentials from free text (messages, stack traces). */
export function scrub(text: string, max = 2000): string {
  return text
    .replace(JWT, "[jwt]")
    .replace(BEARER, "$1 [redacted]")
    .replace(EMAIL, "[email]")
    .replace(SECRET_PARAM, "$1=[redacted]")
    .replace(QR_PATH, "/q/[token]")
    .replace(UUID, "[id]")
    .replace(LONG_TOKEN, "[redacted]")
    .replace(MIXED_TOKEN, "[redacted]")
    .replace(LONG_NUMBER, "[number]")
    .slice(0, max);
}

/**
 * A URL reduced to origin + path: never the query or the fragment. The QR token and ids in
 * the path are masked; bundle file names (QrCodeDetailPage-CJ8bK2Zp.js) are kept readable.
 */
export function scrubUrl(raw: string): string {
  let path: string;
  try {
    const u = new URL(raw);
    path = `${u.origin}${u.pathname}`;
  } catch {
    path = raw.split(/[?#]/)[0] ?? "";
  }
  return path
    .replace(EMAIL, "[email]")
    .replace(QR_PATH, "/q/[token]")
    .replace(UUID, "[id]")
    .slice(0, 500);
}

export interface Frame {
  filename: string;
  function: string;
  lineno?: number;
  colno?: number;
}

/** Parses V8 ("at fn (file:1:2)") and Firefox/Safari ("fn@file:1:2") stack lines. */
export function parseStack(stack: string | undefined): Frame[] {
  if (!stack) return [];
  const frames: Frame[] = [];
  for (const line of stack.split("\n").slice(0, 40)) {
    const m =
      /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/.exec(line) ??
      /^\s*(.*?)@(.+?):(\d+):(\d+)\s*$/.exec(line);
    if (!m) continue;
    frames.push({
      function: scrub(m[1] || "?", 200),
      filename: scrubUrl(m[2]!),
      lineno: Number(m[3]),
      colno: Number(m[4]),
    });
  }
  return frames.reverse(); // Sentry lists the outermost frame first
}

export interface MonitoringEvent {
  message: string;
  type?: string;
  stack?: string;
  level?: "error" | "warning";
  platform: "javascript" | "node";
  release: string;
  environment: string;
  url?: string;
  tags?: Record<string, string>;
}

function eventId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Builds the envelope body (three JSON lines) for one event. Everything is scrubbed here. */
export function buildEnvelope(
  event: MonitoringEvent,
  dsn: Dsn,
  now = new Date(),
): string {
  const id = eventId();
  const value = scrub(event.message || "Error", 1000);
  const tags: Record<string, string> = {};
  for (const [k, v] of Object.entries(event.tags ?? {}))
    tags[k] = scrub(String(v), 200);
  const body = {
    event_id: id,
    timestamp: now.getTime() / 1000,
    platform: event.platform,
    level: event.level ?? "error",
    release: event.release,
    environment: event.environment,
    tags,
    exception: {
      values: [
        {
          type: scrub(event.type || "Error", 100),
          value,
          stacktrace: { frames: parseStack(event.stack) },
        },
      ],
    },
    ...(event.url ? { request: { url: scrubUrl(event.url) } } : {}),
  };
  return [
    JSON.stringify({ event_id: id, sent_at: now.toISOString(), dsn: dsn.raw }),
    JSON.stringify({ type: "event" }),
    JSON.stringify(body),
  ].join("\n");
}
