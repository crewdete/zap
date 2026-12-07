# E-mail — none

ZAP PRO | CONNECT sends **no e-mail of any kind** (owner decision, final production
implementation). Staff sign in with a **username and an 8-digit password** created by an
administrator ([AUTHENTICATION.md](AUTHENTICATION.md), [STAFF_ADMINISTRATION.md](STAFF_ADMINISTRATION.md)).
Occurrence alerts are in-app, realtime and Web Push ([NOTIFICATION_SYSTEM.md](NOTIFICATION_SYSTEM.md)).

| Former e-mail flow | Replacement |
|---|---|
| Access invitation | ADM creates the account; the username and a random 8-digit password are shown **once** |
| Password reset ("forgot password") | ADM uses **Gerar nova senha**; open sessions end |
| E-mail change / re-authentication | Accounts have no e-mail address to change |
| Occurrence e-mails | Never existed; in-app + push only |

## How "no e-mail" is guaranteed

1. **No e-mail address exists.** `profiles.email` is empty for every account created by
   `admin-users`. The Auth user carries a private random address
   `u-<32 hex>@accounts.zappro.invalid`; `.invalid` is reserved by RFC 2606 and can never be
   delivered. It is never stored in `profiles`, returned to the browser, or shown.
2. **Nothing can be sent.** The Supabase Auth *Send Email* hook points at
   `public.zpc_send_email_discard` (migration `20261211100000_username_sign_in.sql`), which returns
   `{}` for every message: Auth hands every e-mail to this function instead of a mailer, and it is
   dropped. No SMTP provider is configured.
3. **No route asks for one.** `/forgot-password`, `/reset-password` and the invitation flow were
   removed; the router sends those paths to *not found*. No form has an e-mail field.
4. **Tested.** `web/e2e/accounts.spec.ts` test 9 checks the UI (no e-mail field, no recovery
   routes) and the local mail catcher (no message is ever received during account creation,
   sign-in or password reset).

## Production settings

See [AUTHENTICATION.md § 4.1](AUTHENTICATION.md): Send Email hook → `zpc_send_email_discard`,
sign-ups off, secure password change off, no redirect URLs, no SMTP.

History: the Phase 10 e-mail templates (invite, recovery, e-mail change, re-authentication) and
their generator were removed with this change; see [CHANGELOG.md](CHANGELOG.md).
