import { useI18n } from '../i18n/I18nProvider';
import { Icon } from '../components/Icon';
import { isDesktopApp } from '../lib/publicUrl';

/**
 * Direct download of the current Windows installer: GitHub serves the asset of the latest
 * release under this fixed name (published by .github/workflows/desktop-release.yml), so the
 * link never changes between versions. VITE_DESKTOP_DOWNLOAD_URL overrides it.
 */
export const OFFICIAL_DESKTOP_DOWNLOAD_URL =
  'https://github.com/crewdete/zap/releases/latest/download/ZapProConnect-Setup.exe';
export const DESKTOP_DOWNLOAD_URL =
  (import.meta.env.VITE_DESKTOP_DOWNLOAD_URL as string | undefined)?.trim() ||
  OFFICIAL_DESKTOP_DOWNLOAD_URL;
const URL_ = DESKTOP_DOWNLOAD_URL;

/**
 * Whether to offer the Windows app: only when a hosted installer URL is configured (https),
 * only on a Windows desktop browser (not phones/tablets), never inside the app itself.
 */
export function shouldOfferDesktop(
  url: string = URL_,
  ua: string = typeof navigator === 'undefined' ? '' : navigator.userAgent,
  inApp: boolean = isDesktopApp(),
): boolean {
  if (inApp || !/^https:\/\/\S+$/.test(url)) return false;
  return /Windows NT/i.test(ua) && !/Mobile|Android|iPhone|iPad|Windows Phone/i.test(ua);
}

export function DesktopDownload() {
  const { t } = useI18n();
  if (!shouldOfferDesktop()) return null;
  return (
    <a className="desktop-download" href={URL_} rel="noopener" data-testid="desktop-download">
      <Icon name="download" className="icon icon--sm" />
      {t('desktop.download')}
    </a>
  );
}

/** Sidebar item of the website (all roles): downloads the installer directly. Not in the app. */
export function SidebarDesktopDownload() {
  const { t } = useI18n();
  if (isDesktopApp() || !/^https:\/\/\S+$/.test(URL_)) return null;
  return (
    <a className="nav-item" href={URL_} download data-testid="sidebar-desktop-download">
      <Icon name="download" />
      <span>{t('desktop.sidebarDownload')}</span>
    </a>
  );
}
