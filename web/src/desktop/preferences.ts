/**
 * Device preferences of the Windows app (stored in the app's own WebView profile, so they are
 * per Windows user and never shared with other accounts or devices).
 */
const NOTIFY_KEY = 'zpc.desktop.notifications';
const SNOOZE_KEY = 'zpc.desktop.updateSnoozed';
/** A postponed update is offered again after this long (or when a newer one appears). */
export const UPDATE_SNOOZE_MS = 24 * 60 * 60 * 1000;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* storage unavailable: the preference lasts for this session only */
  }
}

/** "Permitir notificações": on unless the user turned it off. */
export function notificationsAllowed(): boolean {
  return read(NOTIFY_KEY) !== 'off';
}
export function setNotificationsAllowed(on: boolean): void {
  write(NOTIFY_KEY, on ? null : 'off');
}

/** Whether the update to `version` was postponed less than UPDATE_SNOOZE_MS ago. */
export function updateSnoozed(version: string, now: number = Date.now()): boolean {
  const raw = read(SNOOZE_KEY);
  if (!raw) return false;
  const [v, at] = raw.split('@');
  return v === version && now - Number(at) < UPDATE_SNOOZE_MS;
}
export function snoozeUpdate(version: string, now: number = Date.now()): void {
  write(SNOOZE_KEY, `${version}@${now}`);
}
