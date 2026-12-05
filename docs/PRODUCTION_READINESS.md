# Production readiness — Phase 06

Status: **prepared, not deployed.** No production domain, hosting, Supabase project, push
credentials or production QR Codes exist or were created. Everything below needs **owner
approval** before it is carried out. Nothing in this repository registers accounts or creates
paid services.

## 1. Decisions the owner must make

| ID | Decision | Why it matters | Blocks |
|---|---|---|---|
| D-01 | **Production domain** (e.g. a subdomain of the owner's company domain) | Printed into every QR Code; changing it later means reprinting every QR | Production QR Codes, auth redirects, email links, push origin |
| D-02 | **Frontend hosting** | Serves the SPA, the Service Worker and security headers | Deployment |
| D-03 | **Supabase project** (region, plan, who owns the account) | Database, Auth, Storage, Edge Functions, cron | Deployment |
| D-04 | **Email sender** (SMTP provider and from-address for invitations / password reset) and confirmation of the client-IP header behind the hosted gateway | Supabase's built-in mailer is rate-limited and not for production | Staff onboarding |
| D-05 | **VAPID subject** (a `mailto:` or `https:` contact for push services) | Required by push services | Push in production |

Staging: **none exists.** Recommended: a second, free-tier Supabase project plus a preview deploy on
the chosen host, created by the owner (or with the owner's approval and account).

## 2. Domain-dependent configuration

Once D-01 is chosen (example `https://app.example.com`, public form on the same origin):

| Where | Setting | Value |
|---|---|---|
| Web build | `VITE_PUBLIC_FORM_BASE_URL` | `https://app.example.com` (QR Codes encode `<base>/q/<token>`) |
| Web build | `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_VAPID_PUBLIC_KEY` | From the production project (public values only) |
| Supabase Auth | Site URL | `https://app.example.com` |
| Supabase Auth | Additional redirect URLs | `https://app.example.com/reset-password` (+ invitation landing) |
| Supabase Auth | Email templates | Links use the Site URL; the invite template is in `supabase/templates/` |
| Edge Function secrets | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Generated once (`node web/scripts/generate-vapid.mjs`), stored **only** as function secrets |
| Edge Function secrets | `PUBLIC_FORM_CLIENT_IP` | Confirm on the hosted gateway (default `xff-right`) |
| Database | `private.push_settings.dispatch_url` / auth secret | URL of the production `dispatch-push` function and a random shared secret |
| Edge Functions | CORS | Currently `*` (bearer tokens, no cookies); may be narrowed to the production origin |
| Hosting | HTTPS | Mandatory: Service Workers and push only work on HTTPS |

**QR URL stability.** A QR Code contains only `<base>/q/<public_token>`. The token is random and
independent of names, so renaming a condominium or environment never invalidates printed codes.
The base URL is the only thing that must never change; if it ever must, keep the old host
redirecting `/q/*` to the new one permanently. Production QR Codes are generated **only after**
D-01 is recorded.

**Service Worker.** `sw.js` is served from the site root so its scope covers `/`; it must be
served with `Cache-Control: no-cache` so updates reach users. It does no offline caching.

## 3. Media — confirmed limits and known limitation

Unchanged (BR-64, owner-confirmed): up to 5 photos ≤ 10 MB and 1 video ≤ 100 MB and ≤ 120 s per
submission; staff use the same limits; abandoned uploads removed after 24 h; stored files kept
indefinitely.

- **Video duration is checked in the browser only.** The Edge Runtime has no `ffprobe`/`ffmpeg`
  (verified in this phase). Server-side enforcement is *feasible* by reading container metadata
  (MP4/MOV `mvhd` duration ÷ timescale, WebM `Duration` element) from the first/last bytes of the
  stored object with a ranged read, without decoding. Not implemented: it needs an owner decision
  on what to do with a non-conforming file (reject the submission vs. keep and flag). Size and real
  content type **are** verified on the server.
- **Failed uploads do not create records**: slots stay unused until a submission or action
  references a verified upload; unused slots and their files are removed once older than their
  lifetime (24 h). Removal is opportunistic, a few at a time: `public-form` cleans resident slots
  and (added this phase) `occurrence-media` cleans staff slots whenever a new upload is
  requested. If no uploads happen at all, abandoned files wait until the next one; a `pg_cron`
  sweep can be added if the owner wants a fixed schedule.

## 4. Web Push — staging validation procedure

Real-device delivery has **not** been verified. In this repository push is tested end to end
against a mock push service (encryption, VAPID signature, 410 revocation, retries). On staging:

1. Generate a VAPID pair; set the public key in the web build and the three VAPID secrets in the
   Edge Functions; set `VAPID_SUBJECT`.
2. Point `private.push_settings` at the staging `dispatch-push` URL with a random secret; confirm
   the `zap-push-retry` cron job exists (`select * from cron.job`).
3. Serve the app over **HTTPS**; open DevTools → Application → Service Workers: `sw.js` active.
4. Sign in as an encarregado, accept the in-app prompt, then the browser prompt → a row appears
   in `push_subscriptions`.
5. Submit a manifestation via a staging QR Code → notification appears with the app closed;
   lock-screen text contains no observation text; clicking opens `/occurrences/<id>` (login first
   if needed) and lands on the right occurrence.
6. **Denied**: block notifications for the site → the app keeps working, the bell shows
   "Bloqueadas", the app never re-prompts.
7. **Expired**: remove the subscription in the browser (or wait for the push service to return
   410) → the next delivery marks it revoked; the user can re-enable from the bell.
8. Repeat on: Chrome and Edge (Windows/macOS), Firefox, Chrome on Android, Safari on iOS ≥ 16.4
   **after "Add to Home Screen"** (iOS does not deliver web push to a normal Safari tab).
9. Record device, browser, version, result and screenshots in this document before production.

## 5. Hosting options (for D-02)

Any static host with HTTPS, SPA fallback (`/* → /index.html`) and custom headers works, e.g.
Cloudflare Pages, Netlify, Vercel, or a Supabase-adjacent static host. Requirements:

- SPA fallback for `/admin/*`, `/app/*`, `/q/*`, `/occurrences/*`, `/reset-password`.
- `sw.js` and `index.html` with `Cache-Control: no-cache`; hashed assets cacheable for a year.
- Security headers (to configure on the host, then verify): `Strict-Transport-Security`,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`,
  `Permissions-Policy` (camera only where needed), `frame-ancestors 'none'`, and a CSP allowing
  `self`, the Supabase project URL (`https` + `wss`) and `blob:`/`data:` for image previews.

## 6. Deployment prerequisites (checklist)

- [ ] D-01…D-05 approved and recorded.
- [ ] Staging project created by/with the owner; migrations applied with `supabase db push`;
      pgTAP suite run against staging.
- [ ] Edge Functions deployed (`public-form`, `occurrence-media`, `admin-users`, `dispatch-push`)
      with secrets set; `verify_jwt` as in `supabase/config.jsonc`.
- [ ] Storage buckets private (migration creates them; verify).
- [ ] SMTP configured; invitation and reset emails received and links working.
- [ ] Push procedure §4 completed on real devices.
- [ ] Security headers verified; external penetration test (recommended).
- [ ] Backups enabled on the Supabase plan; restore procedure tested once.
- [ ] First admin account created by the owner; seed/test data never loaded in production.
- [ ] Only then: production QR Codes generated and printed.
