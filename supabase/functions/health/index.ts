/**
 * Availability probe (docs/MONITORING.md). GET → 200 {"status":"ok"} when the API and the
 * database answer, 503 {"status":"degraded"} otherwise. Public (verify_jwt = false) and
 * deliberately uninformative: no counts, no data, no configuration, no error details.
 * A 503 is also reported to the monitoring server by ./_shared/monitor.ts.
 */
import { monitored } from "../_shared/monitor.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const RELEASE = Deno.env.get("ZPC_RELEASE") || "unknown";

const HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

async function databaseAnswers(): Promise<boolean> {
  if (!SUPABASE_URL || !SERVICE_KEY) return false;
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/condominiums?select=id&limit=1`,
      {
        headers: {
          apikey: SERVICE_KEY,
          Authorization: `Bearer ${SERVICE_KEY}`,
        },
        signal: AbortSignal.timeout(4000),
      },
    );
    await res.body?.cancel();
    return res.ok;
  } catch {
    return false;
  }
}

Deno.serve(
  monitored("health", async (req) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      return new Response(JSON.stringify({ error: "method_not_allowed" }), {
        status: 405,
        headers: HEADERS,
      });
    }
    const ok = await databaseAnswers();
    const body = JSON.stringify(
      ok
        ? { status: "ok", release: RELEASE, time: new Date().toISOString() }
        : {
            status: "degraded",
            error: "database_unavailable",
            time: new Date().toISOString(),
          },
    );
    return new Response(req.method === "HEAD" ? null : body, {
      status: ok ? 200 : 503,
      headers: HEADERS,
    });
  }),
);
