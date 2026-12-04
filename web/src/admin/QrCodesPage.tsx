import { useI18n } from '../i18n/I18nProvider';
import { PageHeader, TestDataNote } from '../components/AdminUi';
import { QrCodeList } from './QrCodeList';

export function QrCodesPage() {
  const { t } = useI18n();
  return (
    <div className="page">
      <PageHeader
        title={t('admin.qr.title')}
        subtitle={t('admin.qr.subtitle')}
        badge={<TestDataNote />}
      />
      <QrCodeList />
    </div>
  );
}
