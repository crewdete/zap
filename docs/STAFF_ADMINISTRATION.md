# Zap Pro Connect — Staff Administration

> Status: **implemented in Phase 03; account creation replaced by username accounts (no e-mail)**.
> Rules: BR-01..BR-06, BR-16..BR-21, BR-53..BR-56, BR-60.
> Migrations: `20261205100000_staff_status_and_session_revocation.sql`, `20261211100000_username_sign_in.sql`.
> Edge Function: `supabase/functions/admin-users`. UI: `/admin/team`, `/admin/team/new`,
> `/admin/team/:id`.

## 1. Roles and scope

| Role | Scope | Condominium assignments |
|---|---|---|
| ADM (`admin`) | always `all` | none (refused, BR-20) |
| Coordinator (`coordinator`) | `assigned` or `all` (TODOS = **general coordinator**, a scope, not a role) | required when `assigned`; **none** when `all` |
| Field supervisor (`supervisor`, encarregado) | `assigned` or `all` (TODOS, since Phase 04, owner decision) | required when `assigned`; **none** when `all` |

**TODOS (Phase 04, A3, BR-02, BR-62).**
- In the account creation and staff screens, a "TODOS" option sits above the list of condominiums.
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
nor their own username. URL or API manipulation does not help: the checks are in the database.

## 5. Creating accounts (ADM only, no e-mail)

There is no public registration, no invitation and no e-mail. Only an ADM creates accounts
(Equipe → **Criar conta**), and an ADM may create another ADM:

1. The ADM enters the full name, a **username** (`^[a-z0-9][a-z0-9._-]{2,31}$`, unique, case
   insensitive), optional phone, the role (ADM / COORDENADOR / ENCARREGADO), the scope/condominiums
   and the language.
2. Browser → `admin-users` (`create_account`) with the **administrator's own JWT**. The function
   validates the caller (`GET /auth/v1/user` + profile through RLS: active, non-suspended ADM).
3. It generates the password on the server: **exactly 8 decimal digits** from the platform CSPRNG
   without modulo bias (`supabase/functions/_shared/password.ts`).
4. It creates the Auth user, **confirmed and active at once**, with a private random address
   `u-<32 hex>@accounts.zappro.invalid` (RFC 2606 `.invalid`: undeliverable). The address is never
   stored in `profiles`, never returned to the browser and never shown.
5. It calls `admin_create_account_profile` **with the administrator's JWT** (RLS, grants, BR-56
   and audit apply; the audit log names the administrator). On failure the Auth user is deleted.
6. The response carries the username and the password **once** (`Cache-Control: no-store`). The
   UI shows them in a one-time credentials panel with a copy button; leaving the page discards them.
   The password is never stored, logged or viewable again; Supabase Auth keeps only its bcrypt hash.

Non-admins cannot create accounts: the function refuses them (403) and the RPC re-checks
`private.is_admin()` in the database.

## 6. New password (replaces e-mail recovery)

There is no "forgot password". A person who lost the password asks an ADM, who uses **Gerar nova
senha** on the person's page (`admin-users` → `reset_password`):

- a new 8-digit password is generated on the server and shown once to the ADM;
- the old password stops working immediately;
- every open session of the person is ended (`admin_revoke_staff_sessions`) and any sign-in
  lockout is lifted (`admin_clear_login_lockout`), both audited;
- an ADM cannot reset their own password here (another ADM must do it), so a stolen ADM session
  cannot silently take over the account's password.

## 7. Where privileged credentials live

The service key is used **only** inside the `admin-users` Edge Function, for the Auth admin API
(create user, set password, ban/unban, rollback), and inside `auth-login` for the two sign-in
ledger RPCs. It is provided by the Supabase platform and never reaches the browser (bundle scan
`npm run check:secrets`). All database writes on behalf of an ADM use the caller's JWT.

## 8. Actions

| UI | Server |
|---|---|
| Criar conta | `admin-users` → `create_account` |
| Dados pessoais (name, phone) | `profiles` update (RLS) |
| Perfil e acesso | RPC `admin_set_staff_access(user, role, scope, condominium_ids)` (replace-all) |
| Suspender / Desativar / Reativar | `admin-users` → `set_status` → RPC `admin_set_staff_status` + Auth ban/unban |
| Encerrar sessões | RPC `admin_revoke_staff_sessions` |
| Gerar nova senha | `admin-users` → `reset_password` |
| Permissões efetivas | read-only summary derived from saved role/scope/assignments |

## 9. Tests

pgTAP `02_management.test.sql` and `08_username_sign_in.test.sql` (revocation with a still-valid
JWT, suspension, deactivation, self-change refusal, last admin, BR-56, non-admin denial, username
rules, sign-in ledger and lockout, audit). E2E `web/e2e/accounts.spec.ts` (ADM creates ADM /
COORDENADOR / ENCARREGADO and each signs in with the shown credentials; non-admins cannot create,
reset or self-promote; new password; lockout and no enumeration; no e-mail anywhere) and
`web/e2e/admin.spec.ts` (immediate revocation of an open session with refresh-token check,
reactivation, self-change refusal through UI and API).
