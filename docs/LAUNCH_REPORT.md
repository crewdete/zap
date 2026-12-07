# ZAP PRO | CONNECT — Production launch report

Date: 2026-12-07 · Branch `claude/zap-pro-connect-phase-01-aqg6yl` · Official URL
`https://zappro-beige.vercel.app` · Supabase project `wuoctfmpcxwanspeyxcb` (São Paulo).

Legend: **Implemented** = in the repository · **Local** = tested on the local Supabase stack ·
**Prod-tested** = exercised against the production project/URL · **Deployed+verified** = live in
production and observed working there.

| # | Item | Implemented | Local | Prod-tested | Deployed+verified |
|---|---|---|---|---|---|
| 1 | Audit (repo, commits, Supabase, Vercel) | ✅ | — | ✅ | — |
| 2 | Username + 8-digit password sign-in (`auth-login`, lockout, no enumeration) | ✅ | ✅ E2E | ✅ generic 401, CORS | ✅ function live |
| 3 | ADM-only account creation (ADM/COORDENADOR/ENCARREGADO; ADM → ADM), credentials shown once | ✅ | ✅ E2E 1–3, 7 | ⏳ needs first ADM | ✅ function live |
| 4 | Non-admins cannot create accounts or self-promote; last ADM protected | ✅ | ✅ E2E 4–6, pgTAP | ✅ gateway refuses tokenless call | — |
| 5 | ADM password reset (new password once, sessions end) | ✅ | ✅ E2E 8 | ⏳ needs first ADM | ✅ function live |
| 6 | No e-mail anywhere (flows, templates, routes, fields removed; Send Email hook discards) | ✅ | ✅ E2E 9 | ⏳ hook to be enabled in dashboard | — |
| 7 | Database: 17 additive migrations, RLS, functions, storage, realtime, cron | ✅ | ✅ pgTAP | ✅ fingerprint = local | ✅ |
| 8 | Edge Functions (6) with intended `verify_jwt`, hosted CORS / client-IP defaults | ✅ | ✅ | ✅ smoke tests | ✅ |
| 9 | Push dispatch URL set; Web Push keys | ✅ URL | ✅ | — | ⏳ VAPID secrets by owner |
| 10 | Vercel production variables (URL + publishable key only) | ✅ | — | ✅ | ✅ live bundle calls `wuoctfmpcxwanspeyxcb` |
| 11 | Existing workflows (QR form, occurrences, dashboard, demo guard, desktop build) | ✅ | ✅ full E2E, prod-build, demo, Windows CI | ✅ public-form reachable | ✅ QR page + login live |
| 12 | Security review (advisors, residual risks) | ✅ | ✅ | ✅ advisors | — |
| 13 | Merge to `main` and production deployment verified on the official URL | ✅ | — | ✅ | ✅ `1.0.0+9336910d36c9` |

## Launch

Observed on 2026-12-07 after the merge (no test data created in production):

- CI on `9336910` green (web, pgTAP + E2E, production-build, demo, upgrade test, restore drill,
  CAPTCHA enforcement) and the Windows desktop build green.
- `main` fast-forwarded `c4b3c4a → 9336910`; Vercel deployment `dpl_CYAqJ1uh3zYwb8jtkb8ao1dbkotA`
  (target **production**, not a preview) built from it.
- `https://zappro-beige.vercel.app/version.json` → `release 1.0.0+9336910d36c9`, `environment production`.
- `/`, `/login`, `/admin`, `/app`, `/q/<token>`, `/sw.js` → 200; CSP, HSTS, `X-Frame-Options: DENY` served.
- Real browser on the official URL: `/admin` redirects to `/login`; the form has username and
  password only (no e-mail field); a wrong credential calls the production `auth-login` and shows
  "Usuário ou senha incorretos." (401 `invalid_credentials`); `/forgot-password` shows "Página não
  encontrada"; an unknown QR token shows "Formulário indisponível" via the production
  `public-form`; no console errors (CSP clean). The probe's ledger row was deleted afterwards.
- Production database still holds **0 users and 0 profiles**: account creation, sign-in with real
  credentials and password reset in production await the first administrator (owner action 5).

## Owner actions in the Supabase dashboard (cannot be done from here)

1. Authentication → Sign In / Providers → **Allow new users to sign up: off** (currently on).
2. Authentication → Hooks → **Send Email** → Postgres → `public.zpc_send_email_discard`.
3. Authentication → Passwords: minimum length **8**, no character requirements; secure password change off.
4. Authentication → URL Configuration: Site URL `https://zappro-beige.vercel.app`; no redirect URLs.
5. First administrator: [AUTHENTICATION.md § 6](AUTHENTICATION.md#6-first-administrator-provisioning).
6. Optional: Edge Functions → Secrets → `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`
   (and `VITE_VAPID_PUBLIC_KEY` in Vercel, then redeploy) to turn on Web Push.
