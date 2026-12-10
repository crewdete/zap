import { useParams } from 'react-router';
import { useI18n } from '../i18n/I18nProvider';
import {
  EmptyState,
  LoadError,
  LoadingBlock,
  PageHeader,
  TestDataNote,
} from '../components/AdminUi';
import { getSupabase } from '../lib/supabase';
import { unwrap, useLoad } from '../lib/useLoad';
import { qrBuildIsProduction } from '../lib/publicUrl';
import { QrCodeList } from './QrCodeList';
import type { CondominiumRow } from './types';

/**
 * QR Codes, second level (1.4.0): only this condominium's QR Codes, in level/environment
 * folders (collapsed by default), with search, status filter, generation and batch generation.
 */
export function QrCondominiumPage() {
  const { condominiumId = '' } = useParams();
  const { t } = useI18n();
  const { state, reload } = useLoad(
    async () =>
      unwrap(
        await getSupabase()
          .from('condominiums')
          .select('id, name, address, is_active, archived_at, created_at')
          .eq('id', condominiumId)
          .maybeSingle<CondominiumRow>(),
      ),
    [condominiumId],
  );
  const back = { to: '/admin/qr-codes', label: t('admin.qr.backToCondominiums') };

  if (state.status === 'loading') return <LoadingBlock />;
  if (state.status === 'error')
    return (
      <div className="page">
        <PageHeader title={t('admin.qr.title')} back={back} />
        <LoadError onRetry={reload} />
      </div>
    );
  const condo = state.data;
  if (!condo)
    return (
      <div className="page">
        <PageHeader title={t('admin.qr.title')} back={back} />
        <EmptyState icon="building" title={t('occurrences.errors.notFound')} />
      </div>
    );
  return (
    <div className="page" data-testid="qr-condominium-page" data-condominium={condo.name}>
      <PageHeader
        title={condo.name}
        subtitle={t('admin.qr.condominiumSubtitle')}
        back={back}
        badge={qrBuildIsProduction() ? undefined : <TestDataNote />}
      />
      <QrCodeList condominium={condo} hideHeading />
    </div>
  );
}
