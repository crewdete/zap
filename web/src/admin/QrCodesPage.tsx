import { useI18n } from '../i18n/I18nProvider';
import { PageHeader, TestDataNote } from '../components/AdminUi';
import { QrCodeList } from './QrCodeList';
import { qrBuildIsProduction } from '../lib/publicUrl';

export function QrCodesPage() {
  const { t } = useI18n();
  return (
    <div className="page">
      <PageHeader
        title={t('admin.qr.title')}
        subtitle={t('admin.qr.subtitle')}
        // The test warning only where QR Codes are not for real use (as on the detail page).
        badge={qrBuildIsProduction() ? undefined : <TestDataNote />}
      />
      <QrCodeList />
    </div>
  );
}
