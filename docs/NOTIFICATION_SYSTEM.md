# Zap Pro Connect — Notification System

> Status: **designed, not implemented** (planned for Phase 05; tables `notifications`,
> `push_subscriptions`, `push_deliveries` in [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md)).
> Confirmed requirements: internal notification system; Web Push API; Service Worker; Supabase Realtime.
> Recipient rules below are **[RECOMMENDED]** pending Q-P5 / Q-P7.

## 1. Channels

| Channel | Purpose | Delivery | Source of truth |
|---|---|---|---|
| **Internal notifications** | Persistent inbox inside the app (unread badge, list, mark as read). | Row in `notifications`; live update via Supabase Realtime. | `notifications` table |
| **Browser push** | Alert when the app is closed or in background. | Web Push (VAPID) → Service Worker `push` event → `showNotification`. | Derived from `notifications` (never the only record). |

Every push corresponds to a stored internal notification, so nothing is lost when push is
unavailable (permission denied, unsupported browser, expired subscription).

## 2. Event → recipient rules (proposed)

Recipients are always computed **server-side**, and only among active staff who can access the
occurrence's condominium (`private.can_access_condominium`).

| Event | Recipients (proposed) | Open |
|---|---|---|
| New occurrence (manifestation received) | Coordinators with access; supervisors with access | Admins? (Q-P7) |
| Coordinator acknowledged (execution may start) | Supervisors with access | Assigned supervisor only? (Q-P5) |
| Supervisor started / completed execution | Coordinators with access | |
| Occurrence closed | Coordinators and supervisors who acted on it | |
| Occurrence reopened | Coordinators and supervisors with access | |
| Comment / attachment added | Staff who acted on the occurrence | |
| Account deactivated / role changed | Not notified via this system (handled by Auth) | |

Users never receive notifications about condominiums outside their scope; when a user loses
access, existing notifications remain but links resolve to "not available" because RLS denies the
underlying occurrence.

## 3. Architecture

```
workflow RPC / create_manifestation (same transaction)
   └─► private.fan_out_notifications(event)          -- SECURITY DEFINER
         ├─ insert notifications (one per recipient)     ──► Realtime → open tabs update badge
         └─ insert push_deliveries (one per active subscription)
                     │
                     ▼  (Database Webhook / pg_net trigger, or pg_cron every N seconds)
            Edge Function dispatch-push  (service role, VAPID private key)
               ├─ send Web Push (TTL, urgency, topic = occurrence id to collapse)
               ├─ 404/410 from push service → push_subscriptions.revoked_at = now()
               └─ update push_deliveries status / attempts (retry with backoff)
```

Design choices:
- **Outbox pattern** (`push_deliveries`): notification creation stays transactional with the
  business event; sending (network I/O) happens asynchronously and is retryable.
- **Payload minimization**: push payload contains only title, short body, occurrence URL and
  notification id — no resident free text — because push payloads transit third-party push
  services and may be shown on lock screens. The app fetches details after opening (RLS applies).
- **Realtime**: clients subscribe to `notifications` filtered by `recipient_id = auth.uid()`;
  RLS guarantees isolation. Occurrence lists may additionally subscribe to `occurrences` changes.

## 4. Service Worker responsibilities

- `push`: parse payload, `showNotification(title, { body, tag, data: { url, notificationId } })`.
- `notificationclick`: focus an existing app window or open `data.url`.
- `pushsubscriptionchange`: re-subscribe and update the server.
- App-shell caching only for static assets; **never cache authenticated API responses**.
- The public resident route must not register push or request notification permission.

## 5. Subscription lifecycle

1. After login, the app offers to enable notifications (explicit user action — required by
   browsers, and on iOS only available when installed to the Home Screen, iOS 16.4+).
2. `PushManager.subscribe({ userVisibleOnly: true, applicationServerKey: VAPID public key })`.
3. Store `endpoint`, `p256dh`, `auth` in `push_subscriptions` (own rows only, RLS).
4. On logout: delete the current device's subscription.
5. On deactivation: `admin-users` revokes all subscriptions of the user; `dispatch-push` also
   skips inactive recipients.

## 6. User preferences

Per-user/per-event opt-outs are not specified (OPEN). The design allows adding a
`notification_preferences` table without changing the outbox.

## 7. External requirements

VAPID key pair (public in frontend env, private as Edge Function secret); HTTPS origin;
production domain (subscriptions are bound to the origin — changing domains invalidates them).
