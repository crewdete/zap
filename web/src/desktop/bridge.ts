/**
 * Desktop-only features (docs/DESKTOP.md), loaded with a dynamic import ONLY when the page
 * runs inside the Tauri window; the website never executes this module.
 */
import { getCurrent, onOpenUrl } from '@tauri-apps/plugin-deep-link';
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from '@tauri-apps/plugin-notification';
import { disable, enable, isEnabled } from '@tauri-apps/plugin-autostart';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { deepLinkPath } from './deepLink';

function go(urls: string[] | null | undefined) {
  for (const raw of urls ?? []) {
    const path = deepLinkPath(raw);
    if (path && path !== `${window.location.pathname}${window.location.search}`) {
      window.location.assign(path);
      return;
    }
  }
}

let started = false;
/** Deep links: the one that launched the app, then any received while it runs. */
export async function startDesktop(): Promise<void> {
  if (started) return;
  started = true;
  try {
    go(await getCurrent());
    await onOpenUrl(go);
  } catch {
    /* deep links unavailable: the app still works */
  }
}

/** A native Windows notification. Asks for permission once; silent if refused. */
export async function notifyNative(title: string, body: string): Promise<void> {
  try {
    let granted = await isPermissionGranted();
    if (!granted) granted = (await requestPermission()) === 'granted';
    if (granted) sendNotification({ title, body });
  } catch {
    /* notifications unavailable */
  }
}

export const autostart = {
  isEnabled: () => isEnabled().catch(() => false),
  set: (on: boolean) => (on ? enable() : disable()),
};

/** A signed update, if the build has an update endpoint and one is published. */
export async function findUpdate(): Promise<Update | null> {
  try {
    return await check();
  } catch {
    return null; // not configured in this build, offline, or invalid signature
  }
}

/** Downloads, verifies the signature, installs and restarts. User data is untouched. */
export async function installUpdate(update: Update): Promise<void> {
  await update.downloadAndInstall();
  await relaunch();
}
