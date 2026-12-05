# Zap Pro Connect — Notification System

> Status: **implemented in Phase 05** (tables `notifications`, `push_subscriptions`,
> `private.push_deliveries` in [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) § 19–21; Edge Function
> `dispatch-push`; `web/public/sw.js`; `web/src/notifications/`).
> Confirmed rules: BR-45 to BR-50, BR-80 ([BUSINESS_RULES.md § 5](BUSINESS_RULES.md#5-notifications)).
> Production delivery needs per-environment configuration (§ 10) and is not active anywhere yet.
> Markers: **[CONFIRMED]** · **[RECOMMENDED]** · **[OPEN]**.

## 1. Channels

| Channel | Purpose | Delivery | Status |
|---|---|---|---|
| **Internal notifications** | Persistent inbox inside the app (unread counter, list, mark as read). Always available, independently of push permission (BR-45). | Row in `notifications`; live update via Supabase Realtime. | CONFIRMED |
| **Browser push** | Alert when the app is closed or in the background. | Web Push API (VAPID) → Service Worker `push` event → `showNotification`. | CONFIRMED (approved) |

Every push corresponds to a stored internal notification, so nothing is lost when push is
unavailable (permission denied, unsupported browser, expired subscription).

**Not in scope [CONFIRMED]:** custom notification sounds, custom audio, custom vibration
patterns, and WhatsApp Business API integration. Standard device/browser notification behaviour
is used. Ordinary sharing of occurrence links (copy link or the device share sheet) is allowed;
the link still requires login and RLS applies.

## 2. Event → recipient rules

**[CONFIRMED]** Push is sent for **new manifestations** and **relevant occurrence status
changes**, to administrators and staff, always respecting role and condominium access (BR-46, BR-47).
Recipients are computed **server-side**, only among active users who can access the occurrence's
condominium (`private.can_access_condominium`).

**[CONFIRMED — owner matrix, Phase 05]** (`private.occurrence_recipients`):

| Event | ADM | Coordinators with access | Encarregados with access |
|---|---|---|---|
| New manifestation / occurrence created | ✔ | ✔ | ✔ |
| Encarregado: ASSUMIDO | | ✔ | |
| Encarregado: EXECUÇÃO | | ✔ | |
| Encarregado: CONCLUÍDO (awaiting validation) | | ✔ | |
| Coordinator: CIENTE | | | the assignee; all encarregados with access if nobody assumed |
| Occurrence closed (CONCLUSÃO VALIDADA) | | ✔ | the assignee |
| Occurrence reopened | | ✔ | the assignee |
| Coordinator: MONITORAMENTO · observations / interventions | — | — | — |

Duplicates are impossible (unique `(event_id, recipient_id)`).
The actor of an event is never notified about their own action. When a user loses access,
existing notifications remain, but their links resolve to "not available" because RLS denies the
underlying occurrence.

## 3. Architecture (implemented)

```
workflow function / manifestation insert (same transaction)
   └─► private.occurrence_notify(event, type, recipients)        -- SECURITY DEFINER
         ├─ insert notifications (actor and users without access removed) ──► Realtime → open tabs update
         └─ insert private.push_deliveries (one per active subscription)
                     │  statement trigger push_deliveries_wake → pg_net POST (x-dispatch-secret)
                     ▼
            Edge Function dispatch-push (service role, VAPID private key; JWT check off,
            authorised by the database-held secret, constant-time comparison)
               ├─ push_claim_deliveries: skips inactive recipients / revoked subscriptions
               ├─ RFC 8291 aes128gcm encryption + RFC 8292 VAPID (WebCrypto only),
               │  TTL 86400, Urgency normal, Topic = occurrence id (collapses repeats)
               ├─ endpoint allowlist: HTTPS + known push services only (no SSRF)
               └─ push_report_delivery: 2xx sent · 404/410 expired + subscription revoked ·
                  other errors retried with exponential backoff (max 5) · other 4xx failed
```

- **Outbox:** notifications are created with the business event; sending happens afterwards and
  is retried. If `push_settings.dispatch_url` is null (default), nothing is sent and internal
  notifications still work.
- **Lock-screen-safe payload (BR-80):** `{ title, body: "Protocolo ZP-…. Toque para abrir.", url,
  tag, notificationId }`, in the recipient's language. Never the condominium, environment,
  observation or any name. Details load after opening, under RLS.
- **Realtime:** the app listens to `notifications`, `occurrences` and `occurrence_events` (RLS
  filters what each user receives) and reloads its own query, debounced; after a reconnection,
  `online` or the tab becoming visible again it reloads once to catch up (`web/src/lib/realtime.ts`).
- **Read state:** opening an occurrence marks its notifications read; the bell offers "mark all
  as read"; the occurrence cards show unread counts per condominium.

## 4. Permission request flow (implemented)

Residents are never asked; the public form never registers a Service Worker.
1. After login, if push is supported and `Notification.permission === 'default'`, a non-blocking
   card ("Receber avisos de ocorrências?") appears. Only its button calls
   `Notification.requestPermission()` (user gesture).
2. Any answer, or "Agora não", hides the card for good on that device (`localStorage`, per user).
   Notifications can still be enabled later from the bell's "Notificações no navegador" section.
3. `granted` → `PushManager.subscribe` → `push_subscribe`. On later visits the subscription is
   re-synchronised silently.
4. `denied` → the bell explains how to allow notifications in the browser settings. The app is
   fully usable (BR-49).
5. iOS/iPadOS outside an installed Home Screen app: the card explains how to add the app to the
   Home Screen instead of asking.

## 5. Notification click (implemented)

`notificationclick` focuses an open app window and navigates it, or opens a new one, to
`/occurrences/<id>`. That route redirects to `/admin/occurrences/<id>` or `/app/occurrences/<id>`
by role; when signed out it goes through login and back. Only `/occurrences/<uuid>` URLs are
followed; any other URL in a payload opens the app home.

## 6. Service Worker (`web/public/sw.js`)

- `push`: `showNotification(title, { body, icon, badge, tag, data: { url, notificationId } })`,
  default sound and vibration (no `vibrate`, `silent` or sound options).
- `notificationclick`: § 5. `pushsubscriptionchange`: tells open windows to re-register.
- **No fetch handler**: nothing is cached, authenticated responses included.

## 7. Subscription lifecycle

1. `push_subscribe` stores `endpoint`, `p256dh`, `auth` (an endpoint re-used by another user
   moves to that user).
2. Logout calls `push_unsubscribe` for the device and unsubscribes it.
3. Suspension or deactivation revokes all the user's subscriptions (trigger); `dispatch-push`
   also skips inactive recipients.
4. 404/410 from the push service revokes the subscription.
5. Subscriptions are bound to the origin, so the **production domain (D-01)** decides which are
   valid in production; development/staging subscriptions do not carry over.

## 8. Platform support and limitations [CONFIRMED limitation]

- Web Push needs a supporting browser and platform, plus a secure (HTTPS) origin.
- **iOS / iPadOS:** Web Push works only when the web app has been **installed to the Home Screen**
  (iOS/iPadOS 16.4 or later) and permission is granted from within the installed app. Regular
  Safari tabs, and in-app browsers, cannot receive push. Internal notifications still work in
  every case.
- Desktop Chrome, Edge and Firefox, and Android Chrome, support push in normal browser tabs.
- The OS or browser may group, silence or delay notifications (Focus modes, battery saving). This
  is outside the application's control.

## 9. User preferences

Per-user or per-event opt-outs are not specified (OPEN). The design allows adding a
`notification_preferences` table later without changing the outbox.

## 10. Configuration per environment (pending for staging/production)

- VAPID key pair: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` as Edge Function secrets;
  the public key also as `VITE_VAPID_PUBLIC_KEY` in the web build. Local/dev keys:
  `node web/scripts/generate-vapid.mjs` into `supabase/.env` (gitignored).
- `private.push_settings.dispatch_url` = the environment's `dispatch-push` URL (null disables push).
- `PUSH_TEST_ENDPOINT_ORIGINS`: **local tests only** (mock push service); empty elsewhere.
- An HTTPS origin and the production domain (D-01). None of this is configured for production.

## 11. Verification (Phase 05)

- pgTAP: recipients per event, actor exclusion, scope, deduplication, outbox, backoff, 410
  revocation, deactivation, service-only functions.
- E2E: real delivery from the database outbox through `dispatch-push` to a local mock push
  service; the test decrypts the payload, verifies the VAPID signature (`aud`, `exp`, `sub`),
  TTL, Topic and Urgency, and the absence of sensitive text. The real Service Worker displays a
  push delivered through the Chrome DevTools Protocol.
- **Phase 06:** retries are now re-triggered automatically by the `pg_cron` job `zap-push-retry`
  (every minute, only when deliveries are due); before, a rescheduled delivery waited for the next
  new notification.
- **Not verified here:** delivery through real push services (FCM, Mozilla, Apple) and OS banners;
  headless browsers cannot subscribe to them. To be verified on staging with real devices.

## 12. Staging validation procedure (Phase 06)

Real-device delivery is **not verified**. The step-by-step procedure for staging (keys, sender
contact, HTTPS, Service Worker, subscription, granted/denied, expired subscription, deep links,
Chrome/Edge/Firefox, Android, iOS Home Screen) is in
[PRODUCTION_READINESS.md §4](PRODUCTION_READINESS.md#4-web-push--staging-validation-procedure).
