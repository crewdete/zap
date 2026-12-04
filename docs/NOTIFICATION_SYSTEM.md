# Zap Pro Connect — Notification System

> Status: **approved in Phase 01.1, not implemented** (planned for Phase 05; tables `notifications`,
> `push_subscriptions`, `push_deliveries` in [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md)).
> Confirmed rules: BR-45 to BR-50 ([BUSINESS_RULES.md § 5](BUSINESS_RULES.md#5-notifications)).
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

**[RECOMMENDED]** fan-out, pending Q-P7 (which changes are relevant for which role), Q-P5
(ownership after ASSUMIDO) and Q-P14 (whether every category creates an occurrence):

| Event | Admins | Coordinators with access | Supervisors with access |
|---|---|---|---|
| New manifestation / occurrence created | ✔ | ✔ | ✔ |
| Supervisor: ASSUMIDO | | ✔ | |
| Coordinator: CIENTE (execution may begin) | | | ✔ |
| Supervisor: EXECUÇÃO | | ✔ | |
| Supervisor: CONCLUÍDO (awaiting validation) | | ✔ | |
| Coordinator: CONCLUSÃO VALIDADA / occurrence closed | | | ✔ (those who acted) |
| Occurrence reopened by coordinator | ✔ | ✔ | ✔ |
| Coordinator: MONITORAMENTO | | | — (not proposed) |

The actor of an event is never notified about their own action. When a user loses access,
existing notifications remain, but their links resolve to "not available" because RLS denies the
underlying occurrence.

## 3. Architecture

```
workflow RPC / create_manifestation (same transaction)
   └─► private.fan_out_notifications(event)          -- SECURITY DEFINER
         ├─ insert notifications (one per recipient)     ──► Realtime → open tabs update the counter
         └─ insert push_deliveries (one per active subscription of each recipient)
                     │
                     ▼  (Database Webhook / pg_net trigger, or a scheduled job every few seconds)
            Edge Function dispatch-push  (service role, VAPID private key)
               ├─ send Web Push (TTL, urgency, topic = occurrence id to collapse repeats)
               ├─ 404/410 from the push service → push_subscriptions.revoked_at = now()
               └─ update push_deliveries status / attempts (retry with backoff)
```

- **Outbox pattern** (`push_deliveries`): the notification is created in the same transaction as
  the business event. Sending (network I/O) happens asynchronously and can be retried.
- **Minimal payload:** title, short body (category, environment, new status), occurrence URL and
  notification id. Never the resident's observation text: push payloads pass through third-party
  push services and may appear on lock screens. Details are loaded after opening, under RLS.
- **Realtime:** clients subscribe to `notifications` filtered by `recipient_id = auth.uid()`;
  RLS guarantees isolation.

## 4. Permission request flow

**[CONFIRMED]** Permission is requested when an administrator or staff user accesses the
application. If it is denied, the app works normally and the user can enable notifications later
(BR-49). Residents are never asked.

**[RECOMMENDED]** implementation, which respects browser rules:
1. After login, if `Notification.permission === 'default'` and push is supported, show a small,
   non-blocking in-app prompt ("Ativar notificações"). Its button calls
   `Notification.requestPermission()`. Browsers (Safari/iOS in particular, and increasingly
   Chrome and Firefox) only allow or show the native prompt in response to a user gesture, so it
   cannot reliably be triggered on page load.
2. If `granted`: `PushManager.subscribe({ userVisibleOnly: true, applicationServerKey })`, then
   store the subscription.
3. If `denied`: never prompt again automatically. The settings page explains how to re-enable it
   in browser settings.
4. If dismissed: re-offer it in a later session (frequency to be decided in Phase 05).
5. On iOS/iPadOS outside an installed Home Screen app: instead of the prompt, show brief
   instructions for adding the app to the Home Screen.

## 5. Notification click

**[CONFIRMED]** Clicking a notification opens the corresponding occurrence (BR-48).
The Service Worker's `notificationclick` handler focuses an existing app window and navigates it
to `/app/occurrences/<id>` (or the admin equivalent), or opens a new window. If the session has
expired, the app routes through login and then returns to the occurrence.

## 6. Service Worker responsibilities

- `push`: parse the payload and call `showNotification(title, { body, tag, data: { url, notificationId } })`.
  Use default sound and vibration (no `vibrate` or `silent` customization).
- `notificationclick`: see § 5. Mark the notification as read.
- `pushsubscriptionchange`: re-subscribe and update the server.
- App-shell caching for static assets only. **Authenticated API responses are never cached.**
- The public resident route does not register push and does not request notification permission.

## 7. Subscription lifecycle

1. Store `endpoint`, `p256dh` and `auth` in `push_subscriptions` (own rows only, under RLS).
2. On logout, delete the current device's subscription.
3. On deactivation, `admin-users` revokes all of the user's subscriptions. `dispatch-push` also
   skips inactive recipients.
4. Subscriptions are bound to the origin, so the **production domain (deferred decision D-01)**
   determines which subscriptions are valid in production. Subscriptions made on development or
   staging origins do not carry over.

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

## 10. External requirements

A VAPID key pair (the public key goes in the frontend environment, the private key is an Edge
Function secret), an HTTPS origin, and the production domain (D-01).
