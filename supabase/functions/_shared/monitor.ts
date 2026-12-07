/**
 * Edge Function failure reporting (docs/MONITORING.md). Wraps a Deno.serve handler: any 5xx
 * response, or an exception that escapes the handler, is sent to the monitoring server
 * (secret SENTRY_DSN; nothing is sent when it is unset). Sending never delays or changes the
 * response. Events carry the function name, method, status, the error code from the JSON
 * body (never the body itself), release and environment, scrubbed by ./monitoringCore.ts.
 */
import {
  buildEnvelope,
  parseDsn,
  type MonitoringEvent,
} from "./monitoringCore.ts";

const DSN = parseDsn(Deno.env.get("SENTRY_DSN"));
const RELEASE = Deno.env.get("ZPC_RELEASE") || "unknown";
const ENVIRONMENT = Deno.env.get("ZPC_ENVIRONMENT") || "unknown";

declare const EdgeRuntime:
  { waitUntil?: (p: Promise<unknown>) => void } | undefined;

export function reportEdgeEvent(
  event: Omit<MonitoringEvent, "platform" | "release" | "environment">,
) {
  if (!DSN) return;
  const body = buildEnvelope(
    {
      ...event,
      platform: "javascript",
      release: RELEASE,
      environment: ENVIRONMENT,
    },
    DSN,
  );
  const sending = fetch(DSN.envelopeUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-sentry-envelope" },
    body,
    signal: AbortSignal.timeout(3000),
  })
    .then((r) => r.body?.cancel())
    .catch((e) =>
      console.error(
        "monitoring: send failed",
        e instanceof Error ? e.message : e,
      ),
    );
  try {
    if (typeof EdgeRuntime !== "undefined" && EdgeRuntime?.waitUntil)
      EdgeRuntime.waitUntil(sending);
  } catch {
    /* fire and forget */
  }
}

async function errorCode(res: Response): Promise<string> {
  try {
    const json = (await res.clone().json()) as { error?: unknown };
    const e = json?.error;
    if (typeof e === "string") return e;
    if (
      e &&
      typeof e === "object" &&
      typeof (e as { code?: unknown }).code === "string"
    )
      return (e as { code: string }).code;
  } catch {
    /* not JSON */
  }
  return "unknown";
}

export function monitored(
  name: string,
  handler: (req: Request) => Response | Promise<Response>,
): (req: Request) => Promise<Response> {
  return async (req) => {
    try {
      const res = await handler(req);
      if (res.status >= 500) {
        const code = await errorCode(res);
        reportEdgeEvent({
          type: "EdgeFunctionFailure",
          message: `${name} responded ${res.status} (${code})`,
          url: req.url,
          tags: {
            function: name,
            method: req.method,
            status: String(res.status),
            code,
          },
        });
      }
      return res;
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      reportEdgeEvent({
        type: err.name,
        message: `${name}: ${err.message}`,
        stack: err.stack,
        url: req.url,
        tags: {
          function: name,
          method: req.method,
          status: "500",
          code: "uncaught",
        },
      });
      throw e;
    }
  };
}
