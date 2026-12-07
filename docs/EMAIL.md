# E-mail (Phase 10)

Every e-mail ZAP PRO | CONNECT sends is an **access e-mail sent by Supabase Auth**. The app has no other operational e-mail; occurrence alerts are in-app, realtime and push (docs/NOTIFICATION_SYSTEM.md).

| E-mail | Sent when | Template | Link / code |
|---|---|---|---|
| Access invitation | An admin invites a staff member, or re-sends access to someone who never signed in | `supabase/templates/invite.html` | `{{ .RedirectTo }}?token_hash=…&type=invite` → `/reset-password` (the person sets a password) |
| Password reset | "Forgot password", or an admin re-sends access to an active account | `supabase/templates/recovery.html` | `{{ .RedirectTo }}?token_hash=…&type=recovery` → `/reset-password` |
| E-mail change | A signed-in user changes their address through the Auth API. Sent to **both** addresses; both links must be followed (`double_confirm_changes`) | `supabase/templates/email_change.html` | `{{ .ConfirmationURL }}` |
| Re-authentication | A password change that needs a recent sign-in (`secure_password_change`) | `supabase/templates/reauthentication.html` | 6-digit code |

An address changed by an admin (staff administration, `update_email`) is applied by the service role. Supabase Auth sends no change e-mail for it; the Edge Function sends a fresh access e-mail to the new address instead.

## 1. Content and language

- **Brand:** "ZAP PRO | CONNECT". The subject is `ZAP PRO | CONNECT — <subject>`.
- Each e-mail says why it was received, what to do, and gives the secure button with a fallback link. It also gives the expiry ("1 hour, single use"), a security warning ("if you did not ask for this, ignore it; your account is unchanged") and an automatic-message footer.
- **No support contact.** None is configured; add one to `web/scripts/email-templates.mjs` when there is a real address.
- **Language:** pt-BR, en or es, the recipient's own.
  - Supabase Auth exposes the user's metadata to templates as `.Data`. The templates read `.Data.locale`, and pt-BR is used when it is absent.
  - Migration `20261210100200_auth_locale_metadata.sql` keeps `auth.users.raw_user_meta_data.locale` equal to `profiles.preferred_locale`. It uses a trigger, plus a one-time backfill that adds only that one key.
  - The invite form asks for the new staff member's language (default: the admin's own). The `admin-users` function stores it in both places before the invitation is sent.
- Templates and subjects are **generated** by `node web/scripts/email-templates.mjs` (edit the text there, never the HTML). `--check` fails when the files or the subjects in `supabase/config.jsonc` are out of date; CI runs it.

## 2. Security settings (supabase/config.jsonc → hosted project: Authentication settings)

| Setting | Value | Why |
|---|---|---|
| Sign-up (`enable_signup`) | off | Accounts exist only by invitation |
| Confirm e-mail (`enable_confirmations`) | **on** | Supabase Auth skips the double confirmation of an e-mail change while this is off: one link, from either address, finalized the change (reproduced in Phase 10, GoTrue `emailChangeVerify`). Because sign-up is off, this never blocks a sign-in. |
| Secure e-mail change (`double_confirm_changes`) | on | Both the old and the new address must confirm |
| Secure password change | on | Re-authentication e-mail for stale sessions |
| OTP / link expiry (`otp_expiry`) | 3600 s | The "1 hour" stated in every e-mail |
| Minimum interval between e-mails per user (`max_frequency`) | 1 s locally. **60 s recommended in production.** | Throttles repeated sends (HTTP 429) |
| Emails per hour (`rate_limit.email_sent`) | Hosted default 30/h with custom SMTP | Raise only if invitations in bulk need it |

Links are single-use. Supabase deletes the one-time token on use, and a new e-mail of the same type replaces the previous one.

## 3. Provider (production)

Supabase's built-in mailer is only for testing: it sends to team members only and is heavily rate-limited. Production needs **custom SMTP**.

**Recommendation: Resend.** Its free plan covers 3,000 e-mails a month and 100 a day, far above an invitation-only staff system. It has a documented Supabase SMTP integration and verifies the domain with SPF and DKIM records.
- **Alternatives:** Postmark (excellent transactional deliverability, paid after the trial) and Amazon SES (cheapest at volume, needs AWS account set-up and a sandbox exit).
- **No account has been created**, and nothing paid has been used. Creating the account is the owner's decision.

### Can production e-mail be sent without a custom domain? (Part 2 evaluation, 2026-12-07)

**No reliable option exists.** The official app URL `zappro-beige.vercel.app` is a Vercel subdomain, and only Vercel controls its DNS. Nobody else can publish the SPF/DKIM/DMARC records for it, so no provider can send authenticated mail as `@zappro-beige.vercel.app`.

| Option | Result |
|---|---|
| Supabase built-in mailer | Testing only: delivers to project team members, about 2 e-mails/hour ([Supabase rate limits](https://supabase.com/docs/guides/platform/rate-limits), [SMTP guide](https://supabase.com/docs/guides/auth/auth-smtp)). It cannot deliver invitations to staff. |
| Resend shared domain `onboarding@resend.dev` | Delivers **only to the account owner's own address**; anyone else gets 403 ([Resend docs](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain)). |
| "Single sender" with a Gmail/Outlook address (Brevo, SendGrid…) | Free-mail domains cannot be authenticated by a third party. Brevo replaces such senders with its own address ([Brevo help](https://help.brevo.com/hc/en-us/articles/14925263522578)), and Gmail's DMARC policy is `quarantine`, so mail claiming to be `@gmail.com` from another server goes to spam. Not suitable. |
| **A domain you control + Resend (recommended)** | Resend's free plan covers 3,000 e-mails a month and 100 a day. Verify `mail.<domain>`, add the DNS records below, and send as `no-reply@mail.<domain>`. |

**Least complicated reliable path:**
1. Use a domain you already own, or register one (≈ US$10–15/year; owner's purchase). A subdomain (`mail.<domain>`) keeps the root domain's existing mail untouched.
2. Add it in Resend.
3. Publish the 3–4 DNS records it shows.
4. Paste the SMTP settings into Supabase (steps below).

The app itself can keep running on `zappro-beige.vercel.app`: the e-mail domain and the app URL are independent.

**What e-mail the system sends** (all from Supabase Auth, all with the branded pt-BR/en/es templates):
- invitation (`invite`);
- password recovery (`recovery`);
- e-mail change, confirmed by **both** addresses (`email_change`);
- reauthentication code (`reauthentication`).

These are not sent:
- sign-up confirmation: self sign-up is off, and invitations replace it;
- "password/e-mail changed" security notifications: not part of the approved scope; they can be enabled later in Supabase without code changes;
- occurrence notifications: in-app/push only.

### Set-up, once the final domain exists

1. In the provider, add and verify the domain `<final-domain>` (or a subdomain such as `mail.<final-domain>`).
2. DNS at the domain's registrar:
   - **SPF:** the TXT record the provider gives (e.g. `v=spf1 include:<provider> ~all`). Merge it into an existing SPF record; never publish two.
   - **DKIM:** the CNAME/TXT records the provider gives.
   - **DMARC:** `_dmarc.<final-domain>` TXT `v=DMARC1; p=none; rua=mailto:<a monitored mailbox>`. Move to `p=quarantine` once reports are clean.
   - **Return-path / MAIL FROM** record, if the provider uses one.
3. Create an SMTP credential (API key) in the provider.
4. Hosted Supabase → Authentication → Emails → SMTP settings:
   - Sender e-mail: `no-reply@<final-domain>`; sender name: `ZAP PRO | CONNECT`.
   - Host, port (465 or 587) and user from the provider; password: the API key.

   The key is entered only there. It is never committed, never a `VITE_` variable, never in the frontend.
5. Authentication → Emails → Templates: paste each subject (from `supabase/config.jsonc`) and body (from `supabase/templates/*.html`).
6. Authentication → URL configuration:
   - Site URL `https://zappro-beige.vercel.app` (the official app URL; DEPLOYMENT.md § 2.6).
   - Redirect URLs: `https://zappro-beige.vercel.app/reset-password` and `zappro://reset-password` (Windows app).
7. Send **one** real invitation to a mailbox you control, then check sender, SPF/DKIM "pass" in the headers, language, link, expiry and single use. Only after that is e-mail delivery verified.

The sender address and domain are deliberately **not** in the repository until the domain is final.

## 4. Local testing

Locally, Supabase sends every e-mail to Mailpit (`http://127.0.0.1:54324`); nothing leaves the machine. `web/e2e/phase10-email.spec.ts` covers:
- the invitation in each language (recipient, subject, language, link, expiry, warning), its completion and single use;
- recovery in a language chosen later in the app, and its expiry after 1 hour (simulated by backdating the token), single use and 429 throttling;
- the pt-BR fallback;
- an e-mail change confirmed by both addresses, with one confirmation not enough;
- delivery failure: mail server stopped → the account is kept and the admin is told `invitation_sent: false` → resend succeeds once mail is back.

Mailpit results prove the templates and flows. They **do not** prove production delivery, which needs step 3.7 above.
