import { getSupabase } from '../lib/supabase';

/**
 * Browser push (Phase 05, docs/NOTIFICATION_SYSTEM.md § 4–7). Optional: internal notifications
 * work without it. Permission is only ever requested from a user's click (browser rules), and
 * the app never asks again on its own after a dismissal or a denial.
 */

export type PushSupport = 'ok' | 'unsupported' | 'unconfigured' | 'ios-install';
export type PushPermission = 'default' | 'granted' | 'denied';

const VAPID_PUBLIC_KEY = (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined) ?? '';

function isIos(): boolean {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function isStandalone(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function pushSupport(): PushSupport {
  // The desktop app uses native Windows notifications instead (docs/DESKTOP.md).
  if (!VAPID_PUBLIC_KEY || '__TAURI_INTERNALS__' in window) return 'unconfigured';
  if (isIos() && !isStandalone()) return 'ios-install';
  if (
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  ) {
    return 'unsupported';
  }
  return 'ok';
}

export function pushPermission(): PushPermission {
  return 'Notification' in window ? Notification.permission : 'denied';
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Registers the Service Worker (staff app only; the public form never does). */
export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  try {
    return await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  } catch {
    return null;
  }
}

async function saveSubscription(sub: PushSubscription): Promise<void> {
  const json = sub.toJSON();
  const { error } = await getSupabase().rpc('push_subscribe', {
    p_endpoint: sub.endpoint,
    p_p256dh: json.keys?.p256dh ?? '',
    p_auth: json.keys?.auth ?? '',
    p_user_agent: navigator.userAgent.slice(0, 500),
  });
  if (error) throw error;
}

/** Called from a click: asks the browser, then subscribes and stores this device. */
export async function enablePush(): Promise<PushPermission> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission;
  const registration = (await registerServiceWorker()) ?? (await navigator.serviceWorker.ready);
  const existing = await registration.pushManager.getSubscription();
  const sub =
    existing ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(VAPID_PUBLIC_KEY),
    }));
  await saveSubscription(sub);
  return 'granted';
}

/**
 * After login: when permission was already granted on this device, (re)subscribes and binds
 * the subscription to the signed-in user. No prompt is involved (permission already given).
 */
export async function syncPushSubscription(): Promise<boolean> {
  if (pushSupport() !== 'ok' || pushPermission() !== 'granted') return false;
  try {
    const registration = (await registerServiceWorker()) ?? (await navigator.serviceWorker.ready);
    const sub =
      (await registration.pushManager.getSubscription()) ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(VAPID_PUBLIC_KEY),
      }));
    await saveSubscription(sub);
    return true;
  } catch {
    return false; // e.g. the push service is unreachable: internal notifications still work
  }
}

/** On logout: this device stops receiving the user's notifications. */
export async function disablePushForThisDevice(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration('/');
  const sub = await registration?.pushManager.getSubscription();
  if (!sub) return;
  await getSupabase().rpc('push_unsubscribe', { p_endpoint: sub.endpoint });
  await sub.unsubscribe().catch(() => undefined);
}

const PROMPT_KEY = 'zpc.push.prompt.';

/** The opt-in prompt is shown once per user and device until answered or dismissed. */
export function promptDismissed(userId: string): boolean {
  try {
    return localStorage.getItem(PROMPT_KEY + userId) !== null;
  } catch {
    return true;
  }
}

export function dismissPrompt(userId: string): void {
  try {
    localStorage.setItem(PROMPT_KEY + userId, new Date().toISOString());
  } catch {
    // storage unavailable: the prompt simply shows again next session
  }
}
