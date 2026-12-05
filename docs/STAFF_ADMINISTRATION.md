# Zap Pro Connect — Staff Administration

> Status: **implemented in Phase 03**. Rules: BR-01..BR-06, BR-16..BR-21, BR-53..BR-56, BR-60.
> Migration: `20261205100000_staff_status_and_session_revocation.sql`.
> Edge Function: `supabase/functions/admin-users`. UI: `/admin/team`, `/admin/team/new`,
> `/admin/team/:id`.

## 1. Roles and scope

| Role | Scope | Condominium assignments |
|---|---|---|
| ADM (`admin`) | always `all` | none (refused, BR-20) |
| Coordinator (`coordinator`) | `assigned` or `all` (TODOS = **general coordinator**, a scope, not a role) | required when `assigned`; **none** when `all` |
| Field supervisor (`supervisor`, encarregado) | `assigned` or `all` (TODOS, since Phase 04, owner decision) | required when `assigned`; **none** when `all` |

**TODOS (Phase 04, A3, BR-02, BR-62).**
- In the invitation and staff screens, a "TODOS" option sits above the list of condominiums.
- While it is checked, the individual choices are shown checked and locked, so the screen can
  never show a mixed state.
- Saving TODOS removes any individual assignment rows.
- The database refuses a person with scope `all` who also holds `user_condominiums` rows
  (`private.check_staff_assignments`, SQLSTATE `23514`), so no contradictory state can be
  stored.
- Unchecking TODOS requires choosing condominiums again.

Anyone with TODOS (general coordinator or encarregado with TODOS) automatically gains every
condominium created later (scope is evaluated at
query time, BR-06). Changing role or scope takes effect **on the next query**, for open sessions
too, because every policy reads `profiles` / `user_condominiums`, never JWT claims.

**BR-56:** an active person with scope `assigned` must have at least one assignment. Enforced by
deferred constraint triggers on `profiles` and `user_condominiums` (checked at commit, so a
replace-all of assignments in one transaction works).

## 2. Account status (owner decision, Phase 03)

| Status | Meaning | Data | Sign-in | Assignments |
|---|---|---|---|---|
| Active | normal | ✅ | ✅ | kept |
| **Suspended** (`suspended_at`, `suspension_reason` required) | temporary block | ❌ immediately | ❌ (Auth ban) | kept |
| **Deactivated** (`is_active = false`, `deactivated_at`) | left the company | ❌ immediately | ❌ (Auth ban) | kept (history) |

Both are reversible by ADM ("Reativar"). Nothing is deleted. The last active, non-suspended
administrator cannot be demoted, suspended or deactivated (BR-18).

## 3. Effective revocation (BR-54) — fixes the Phase 02 one-hour limitation

In Phase 02 a deactivated user's access token stayed valid at the Auth level until expiry (up to 1
hour), with data protected only by `is_active`. Phase 03 closes this in three layers:

1. **Database session check.** Every RLS helper now goes through `private.effective_user_id()`,
   which requires an active, non-suspended profile **and** that the JWT's `session_id` still
   exists in `auth.sessions` (and has not passed `not_after`). A token whose session was revoked
   reads nothing, immediately.
2. **Session deletion.** Trigger `profiles_revoke_sessions` deletes the user's `auth.sessions`
   (refresh tokens cascade) when the account is suspended or deactivated, or when ADM uses
   **Encerrar sessões** (`admin_revoke_staff_sessions`, sets `sessions_revoked_at`).
3. **Auth ban.** The `admin-users` function bans the Auth user (`ban_duration 876000h`) so new
   sign-ins fail (`user_banned`); reactivation lifts it (`none`).

The open app notices on its next check (focus / visibility / every 60 s) and returns to the login
page. **Limits:** the access token itself still exists until it expires. It is useless against
the database (PostgREST/RLS) and Auth (`/user` fails), but a future component that trusted the
JWT signature alone, without the database, would not see the revocation. Every server component
must therefore call the database (or `GET /auth/v1/user`), as `admin-users` does. If the Auth ban
call fails after the database change, data access is already blocked and the UI warns the
administrator to retry.

## 4. Self-protection (BR-55)

Nobody can change their own role, scope, status, suspension or session revocation, **administrators
included** (trigger `profiles_guard_update`, error 42501). The UI shows a notice and disables those
controls on the administrator's own page. Non-admins cannot change any of these fields for anyone,
nor their own email. URL or API manipulation does not help: the checks are in the database.

## 5. Creating accounts: invitation (BR-60, owner decision)

There is no public registration. ADM invites a person:

1. Browser → `admin-users` (`invite`) with the **administrator's own JWT**.
2. The function validates the caller (`GET /auth/v1/user` + profile through RLS: active,
   non-suspended ADM).
3. Creates the Auth user **without a password** and unconfirmed (Auth admin API, service key).
4. Calls `admin_create_staff_profile` **with the administrator's JWT** (SECURITY INVOKER: RLS,
   grants, BR-56 and audit apply; the audit log names the administrator). On failure the Auth user
   is deleted and nothing is sent.
5. Only then sends the invitation e-mail (`supabase/templates/invite.html`, pt-BR/en/es). The link
   is `/reset-password?token_hash=…&type=invite`; the person chooses their own password there.
   ADM never sees or sets a password.

"Reenviar e-mail de acesso" re-sends the invitation if the account was never activated, otherwise a
password-reset link. Refused for suspended/deactivated accounts. The team list shows
"Convite pendente" until the person activates the account (`admin_staff_auth_status`, ADM-only).

## 6. Where privileged credentials live

The service key is used **only** inside the `admin-users` Edge Function, for the Auth admin API
(create user, invite, email change, ban/unban, rollback). It is provided by the Supabase platform
and never reaches the browser (bundle scan `npm run check:secrets`). All database writes use the
caller's JWT.

## 7. Actions

| UI | Server |
|---|---|
| Convidar pessoa | `admin-users` → `invite` |
| Dados pessoais (name, phone) | `profiles` update (RLS) |
| E-mail | `admin-users` → `update_email` (Auth + profile; reverts Auth on failure) |
| Perfil e acesso | RPC `admin_set_staff_access(user, role, scope, condominium_ids)` (replace-all) |
| Suspender / Desativar / Reativar | `admin-users` → `set_status` → RPC `admin_set_staff_status` + Auth ban/unban |
| Encerrar sessões | RPC `admin_revoke_staff_sessions` |
| Reenviar e-mail de acesso | `admin-users` → `resend_access_email` |
| Permissões efetivas | read-only summary derived from saved role/scope/assignments |

## 8. Tests

pgTAP `02_management.test.sql` (revocation with a still-valid JWT, suspension, deactivation,
self-change refusal, last admin, BR-56, promotions, non-admin denial, audit) and E2E
`web/e2e/admin.spec.ts` (invitation via Mailpit, immediate revocation of an open session with
refresh-token check, reactivation, self-change refusal through UI and API, non-admin denial of the
function and RPCs).
