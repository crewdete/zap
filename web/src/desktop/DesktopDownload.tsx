import { useI18n } from '../i18n/I18nProvider';
import { Icon } from '../components/Icon';
import { isDesktopApp } from '../lib/publicUrl';

const URL_ = (import.meta.env.VITE_DESKTOP_DOWNLOAD_URL as string | undefined)?.trim() ?? '';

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
