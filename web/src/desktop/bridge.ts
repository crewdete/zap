/**
 * Desktop-only features (docs/DESKTOP.md), loaded with a dynamic import ONLY when the page
 * runs inside the Tauri window; the website never executes this module.
 */
import { getCurrent, onOpenUrl } from '@tauri-apps/plugin-deep-link';
import { getCurrentWindow, UserAttentionType } from '@tauri-apps/api/window';
import { invoke } from '@tauri-apps/api/core';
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

/**
 * Visual-only attention (no sound, no pop-up): flashes the taskbar button until the window is
 * brought to the foreground (Windows FlashWindowEx through Tauri). `false` stops it.
 */
export async function attention(on: boolean): Promise<void> {
  try {
    await getCurrentWindow().requestUserAttention(on ? UserAttentionType.Critical : null);
  } catch {
    /* not available: nothing to show */
  }
}

/** Whether the app window is the one the user is looking at. */
export async function windowFocused(): Promise<boolean> {
  try {
    return await getCurrentWindow().isFocused();
  } catch {
    return document.hasFocus();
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

/**
 * "Abrir formulário": the public QR form in the default browser, outside the app window.
 * The shell accepts only the official public form address (open_public_form, public_form.rs).
 */
export async function openPublicForm(url: string): Promise<boolean> {
  try {
    await invoke('open_public_form', { url });
    return true;
  } catch {
    return false;
  }
}
