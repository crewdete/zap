# Zap Pro Connect — Authentication & Access Control

> Implemented in Phase 02. Related documents: [PERMISSIONS_MATRIX.md](PERMISSIONS_MATRIX.md),
> [BUSINESS_RULES.md](BUSINESS_RULES.md), [TECHNICAL_ARCHITECTURE.md](TECHNICAL_ARCHITECTURE.md),
> [I18N.md](I18N.md).

## 1. Principles

- **The database decides.** Role, scope, active state and condominium assignments are read from
  `public.profiles` / `public.user_condominiums` by RLS helpers in the `private` schema. Nothing is
  trusted from frontend state or JWT `user_metadata` (users can write their own metadata; an E2E
  test proves a forged `role: admin` grants nothing).
- **Route guards are UX only.** `/admin/*` is hidden from non-admins, but every read and write is
  authorized again by Postgres RLS, column grants and triggers.
- **No public registration.** Sign-up is disabled in Supabase Auth (`enable_signup = false`) and
  the app has no sign-up route. Accounts are created by administrators (staff management is a
  later phase) or by the first-admin procedure in § 6.
- **Only the publishable key reaches the browser.** `src/lib/env.ts` refuses to start with a
  `sb_secret_…` key or a `service_role` JWT; `npm run check:secrets` scans the production bundle;
  an E2E test inspects every script the browser loads.

## 2. Roles and navigation

| Role (`app_role`) | Label (pt-BR) | Home | Areas |
|---|---|---|---|
| `admin` | Administrador (ADM) | `/admin` | administration + operations |
| `coordinator` (scope `all`) | Coordenador — shown as "Coordenador geral · Todos os condomínios" | `/app` | operations |
| `coordinator` (scope `assigned`) | Coordenador — "Condomínios atribuídos" | `/app` | operations |
| `supervisor` | Encarregado | `/app` | operations |

"General coordinator" is **not** a role: it is a coordinator whose `condominium_scope` is `all`
(BR-05). Navigation items for modules of later phases are shown disabled with a "coming soon"
badge; none links to a fake page.

## 3. Session lifecycle

| Event | Behaviour |
|---|---|
| Sign in | `signInWithPassword`; then `getUser()` (server validation) and the profile is loaded through RLS. Missing profile ⇒ sign-out with a "no profile" message. Inactive profile ⇒ sign-out with a "deactivated" message. |
| Refresh / new tab | Session restored from `localStorage` (`zpc.auth`), validated with `getUser()` before any protected UI renders. |
| Token refresh | `autoRefreshToken`; if refresh fails the client emits `SIGNED_OUT` and the user sees "session expired". |
| Session revoked on the server | Detected on the next validation (reload, focus, every 60 s) ⇒ "session expired". |
| Deactivation or suspension while signed in | Immediately: the user's Auth sessions are deleted and the Auth user is banned, so RLS returns nothing for the still-valid JWT, refresh fails and sign-in is refused (BR-17, BR-53, BR-54). UI: the profile re-check (focus, visibility change, every 60 s) signs the user out with a "deactivated" or "suspended" message. |
| "End sessions" by ADM | All sessions of that user are deleted; every device is signed out at its next request (BR-54). |
| Invitation (Phase 03) | ADM invites from Equipe → Convidar; the e-mail ([`supabase/templates/invite.html`](../supabase/templates/invite.html)) links to `/reset-password?token_hash=…&type=invite`; the person sets a password (same policy as recovery), is signed out with "account activated" and signs in. ADM never sees or sets a password (BR-60). |
| Sign out | `signOut({ scope: 'local' })` — ends this device's session and revokes its refresh token. |
| Password changed via recovery | `signOut({ scope: 'global' })` — every session of the user is revoked; the user signs in again. |
| Unauthorized area | Access-denied page inside the shell (`/admin` for non-admins). Unknown paths ⇒ not-found. |
| Protected route while signed out | Redirect to `/login`, then back to the requested path after sign-in (same-origin paths only, no open redirect). |

Revocation (Phase 03 — fixes the Phase 02 limitation): an access JWT still stays
cryptographically valid until it expires (`jwt_expiry`, 3600 s), but every database helper now
requires the token's `session_id` to exist in `auth.sessions`. Suspension, deactivation and "end
sessions" delete those rows, so the token is refused on its very next request. Remaining limits
are listed in [STAFF_ADMINISTRATION.md § 3](STAFF_ADMINISTRATION.md#3-effective-revocation-br-54--fixes-the-phase-02-one-hour-limitation).

## 4. Password recovery

1. `/forgot-password` calls `resetPasswordForEmail(email, { redirectTo: <origin>/reset-password })`.
   The response is identical whether or not the account exists (no account enumeration).
2. The email ([`supabase/templates/recovery.html`](../supabase/templates/recovery.html), trilingual)
   links to `<redirectTo>?token_hash=…&type=recovery`.
3. `/reset-password` verifies the token once with `verifyOtp({ type: 'recovery', token_hash })`
   and removes it from the address bar. Works on any device or browser (no PKCE verifier needed)
   and is not consumed by email link scanners that only issue `GET`s.
4. New password: at least 10 characters with upper case, lower case and digits (mirrors
   `supabase/config.jsonc`); confirmed twice; then every session is revoked (§ 3).
5. Invalid, used or expired links show "link invalid or expired" with a way to request a new one.

**Hosted project configuration (required, not yet done — no hosted project exists):**

- Authentication → Email templates → *Reset password*: paste the content of
  `supabase/templates/recovery.html` and the subject from `supabase/config.jsonc`.
- Authentication → Email templates → *Invite user* (Phase 03): paste
  `supabase/templates/invite.html` and its subject from `supabase/config.jsonc`.
- Deploy the `admin-users` Edge Function (it reads the platform-provided service key; nothing to
  put in the frontend). Redirect URL `https://<domain>/reset-password` also covers invitations.
- Authentication → URL configuration: Site URL and redirect URL `https://<domain>/reset-password`
  (domain deferred, D-01).
- Custom SMTP provider (the built-in sender is for testing only).
- Authentication → Sign-ups disabled; anonymous sign-ins disabled; password policy as in
  `supabase/config.jsonc`.

## 5. Server-side enforcement (summary)

| Attempt by a non-admin | Blocked by | Tested |
|---|---|---|
| Change own `role`, `condominium_scope`, `is_active` | column grants + `profiles_guard_update` | pgTAP, E2E (REST) |
| Add a `user_condominiums` row | RLS (admin only) | pgTAP, E2E (REST) |
| Create a condominium | RLS (admin only) | pgTAP, E2E (REST) |
| Read the audit log | RLS (admin only) | pgTAP, E2E (REST) |
| Change another user's language | RLS (row hidden) + `profiles_guard_locale` (admins included) | pgTAP |
| Use a deactivated account's valid JWT | `private.is_active_staff()` in every helper | pgTAP, E2E (REST) |
| Use a suspended account's, or a revoked session's, still-valid JWT | `private.effective_user_id()` (status + `auth.sessions` check) | pgTAP, E2E (REST + refresh + sign-in) |
| Change own role / scope / status / assignments — **admins included** | `profiles_guard_update` (BR-55) | pgTAP, E2E (UI + REST) |
| Call `admin-users` or staff RPCs | `is_admin()` re-checked in the database | pgTAP, E2E |
| Create environments, building levels, QR Codes; read QR Codes (templates retired in Phase 04) | RLS and admin RPCs (admin only) | pgTAP, E2E (REST) |
| Forge `role` in JWT `user_metadata` | roles are read from `profiles`, never from claims | E2E |

## 6. First administrator provisioning

There is deliberately **no** application path to create an administrator without being one.
The first administrator is created once by the project owner, with owner-level access to the
Supabase project:

1. Supabase dashboard → Authentication → Users → **Add user** (or *Invite user*) with the owner's
   email. With *Add user*, set a strong password and tick *Auto confirm*.
2. Supabase dashboard → SQL editor, run (replace the two values):

   ```sql
   -- Creates the first administrator profile. Does nothing if an administrator already exists.
   insert into public.profiles (id, full_name, email, role)
   select u.id, 'Full Name', u.email, 'admin'
   from auth.users u
   where u.email = 'owner@example.com'
     and not exists (select 1 from public.profiles where role = 'admin');
   ```

3. Sign in at `/login`. The insert is recorded in `audit_log` (actor empty: SQL editor).

Since Phase 03, further administrators and staff are invited inside the application (Equipe →
Convidar). See [STAFF_ADMINISTRATION.md](STAFF_ADMINISTRATION.md).

## 7. Testing

| Suite | Command | Needs |
|---|---|---|
| Unit (i18n, access helpers, error mapping, key guard) | `cd web && npm test` | nothing |
| Database (RLS, grants, triggers per role) | `npx supabase test db` | local stack (`npx supabase start`) |
| End-to-end (real Auth, PostgREST, mail catcher) | `cd web && npx playwright test` | local stack + env below |
| Screenshots | `cd web && npm run e2e:screenshots` | local stack + env below |

E2E environment (local values only, printed by `npx supabase status -o env`):
`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`. The secret key is used only by
the Node test process to seed and inspect the local database. `e2e/seed-local.mjs` refuses any
non-localhost URL. `web/.env.local` (git-ignored) holds `VITE_SUPABASE_URL` and
`VITE_SUPABASE_PUBLISHABLE_KEY` for the dev server.
