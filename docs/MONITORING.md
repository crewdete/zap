# Monitoring (Phase 10)

| What | How | Where |
|---|---|---|
| Frontend errors | `window.onerror`, unhandled promise rejections, React render crashes (root error boundary with a reload screen) | `web/src/monitoring/` |
| Edge Function failures | Every 5xx response, and any exception escaping a handler, in all functions | `supabase/functions/_shared/monitor.ts` |
| Release / environment | Every event carries `release` = `<version>+<commit12>` (also in `/version.json` and the account menu) and `environment` | build (`vite.config.ts`), Edge secrets `ZPC_RELEASE` / `ZPC_ENVIRONMENT` |
| Availability | `GET /functions/v1/health` (API + database) and `GET /version.json` (web app), checked every 15 min | `supabase/functions/health`, `.github/workflows/uptime.yml` |
| Alerts | Error alerts: rules in the monitoring server. Availability alerts: a failed scheduled run (GitHub notifies by e-mail) | see § 4 |

## 1. Protocol and provider

Events use the **Sentry envelope protocol**, sent by a ~150-line client shared by the web app and the Edge Functions (`_shared/monitoringCore.ts`). It needs no SDK dependency and adds no bundle weight beyond that file. Any compatible server works:

- **Sentry** (sentry.io). The free "Developer" plan (one user, 5k errors a month) is enough for this system.
- **GlitchTip**, open source and self-hostable: same protocol, free.

**No account has been created**, and nothing paid is required. Without a DSN, nothing is sent and the app behaves exactly as before.

## 2. Privacy (PII filtering)

Every event is built by `buildEnvelope()`, which scrubs all text:

- **Never sent:** user id, name or e-mail; request bodies, headers or cookies; occurrence text and attachments; breadcrumbs.
- **URLs:** origin + path only. The query and fragment are dropped (auth links carry `token_hash` / `access_token` there). `/q/<token>` becomes `/q/[token]`, and UUIDs become `[id]`.
- **Messages and stack traces:**
  - e-mails become `[email]`, JWTs `[jwt]`, and `Bearer …` becomes `Bearer [redacted]`;
  - `token=`, `code=`, `password=` and similar parameters are redacted;
  - long hex/base64 secrets and QR-like tokens become `[redacted]`, and long digit runs (phones) become `[number]`.
- **Edge:** only the function name, method, status and the JSON error *code* of the response are sent, never the body.
- **Volume:** at most 10 events per page load, with duplicates dropped.

Unit tests are in `web/src/lib/monitoring.test.ts`. The E2E tests assert that the QR token, e-mails, a JWT and a bearer token never reach the server.

## 3. Configuration

| Variable | Where | Value |
|---|---|---|
| `VITE_SENTRY_DSN` | Vercel project `zappro` → Environment Variables (Production, and Preview if wanted) | The project's **public** DSN, `https://<key>@<host>/<project>`. It only allows sending events. |
| `VITE_APP_ENV` | Vercel (optional) | Overrides the environment name; by default Vercel's `VERCEL_ENV` (`production` / `preview`) |
| `SENTRY_DSN` | Supabase → Edge Functions → Secrets | The same DSN, or a separate server-side project |
| `ZPC_RELEASE` | Supabase secrets | The release deployed with the functions, e.g. `1.0.0+<commit12>`. Update it at each function deploy. |
| `ZPC_ENVIRONMENT` | Supabase secrets | `production` |
| `UPTIME_APP_URL` | GitHub → Settings → Variables → Actions | `https://zappro-beige.vercel.app` |
| `UPTIME_HEALTH_URL` | same | `https://<project-ref>.supabase.co/functions/v1/health` |

**CSP:** `vercel.json` `connect-src` already allows `*.ingest.sentry.io` (US/DE). A self-hosted server needs its origin added there.

## 4. Alerts

- **Errors:** in Sentry/GlitchTip, create an alert rule: "a new issue is created" plus "more than 10 events in 1 hour", notifying the team's e-mail. Filter by `environment:production`.
- **Availability:** `uptime.yml` fails after three attempts 20 s apart. GitHub e-mails failed scheduled runs to the workflow owner. Check Settings → Notifications → Actions, "Send notifications for failed workflows only".
- The workflow is a **no-op until both variables are set**, so nothing runs against a temporary URL.

## 5. Local verification (what was proven, and what was not)

`e2e/monitoringMock.ts` is a local ingest server on port 9417.

- **Edge** (`e2e/phase10-monitoring.spec.ts`):
  - `health` answers 200 with `{status, release, time}` only, and 405 for POST.
  - With PostgREST stopped it answers **503 `degraded`**, and a real envelope arrives at the mock from the Edge Runtime container, via `SENTRY_DSN=http://e2e@172.18.0.1:9417/42`.
  - The envelope has function, status, error code, release and environment, and no query string or e-mail.
- **Frontend** (`e2e/prod/monitoring.spec.ts`, on the production build under the real CSP, plus the mock origin):
  - an uncaught error and an unhandled rejection on the public form both arrive with `release` equal to `/version.json`, `environment: e2e-production` and `surface: public-form`;
  - none of the QR token, the e-mails, the JWT or the bearer token appears in the event.

**Not verified:** delivery to a real Sentry/GlitchTip project, and alert e-mails. Both need an account and a DSN; until an event is *seen in the hosted project*, monitoring is "configured, awaiting real-world verification".
