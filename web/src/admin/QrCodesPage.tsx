import { useI18n } from '../i18n/I18nProvider';
import {
  EmptyState,
  LoadError,
  LoadingBlock,
  PageHeader,
  TestDataNote,
} from '../components/AdminUi';
import { CondoCard, CondoCardGrid } from '../components/CondoCard';
import { getSupabase } from '../lib/supabase';
import { unwrap, useLoad } from '../lib/useLoad';
import { qrBuildIsProduction } from '../lib/publicUrl';
import type { CondominiumRow } from './types';

interface CondoQrSummary extends CondominiumRow {
  active: number;
  total: number;
}

/**
 * QR Codes, first level (1.4.0): one card per condominium (the same card as Ocorrências,
 * without notification counters). Each card opens that condominium's QR Codes.
 */
export function QrCodesPage() {
  const { t, formatNumber } = useI18n();
  const { state, reload } = useLoad(async () => {
    const supabase = getSupabase();
    const [condos, qrs] = await Promise.all([
      supabase
        .from('condominiums')
        .select('id, name, address, is_active, archived_at, created_at')
        .order('name'),
      // By the QR Code's own condominium: environment QR Codes and the Master QR Code (BR-114).
      supabase.from('qr_codes').select('is_active, condominium_id'),
    ]);
    const counts = new Map<string, { active: number; total: number }>();
    for (const q of unwrap(qrs) as { is_active: boolean; condominium_id: string }[]) {
      const c = counts.get(q.condominium_id) ?? { active: 0, total: 0 };
      c.total += 1;
      if (q.is_active) c.active += 1;
      counts.set(q.condominium_id, c);
    }
    return (unwrap(condos) as CondominiumRow[]).map<CondoQrSummary>((c) => ({
      ...c,
      ...(counts.get(c.id) ?? { active: 0, total: 0 }),
    }));
  }, []);

  return (
    <div className="page">
      <PageHeader
        title={t('admin.qr.title')}
        subtitle={t('admin.qr.chooseCondominium')}
        // The test warning only where QR Codes are not for real use (as on the detail page).
        badge={qrBuildIsProduction() ? undefined : <TestDataNote />}
      />
      {state.status === 'loading' && <LoadingBlock />}
      {state.status === 'error' && <LoadError onRetry={reload} />}
      {state.status === 'ready' && state.data.length === 0 && (
        <EmptyState icon="building" title={t('admin.condominiums.empty')} />
      )}
      {state.status === 'ready' && state.data.length > 0 && (
        <CondoCardGrid testId="qr-condominiums">
          {state.data.map((c) => (
            <CondoCard
              key={c.id}
              to={`/admin/qr-codes/c/${c.id}`}
              title={c.name}
              ariaLabel={t('admin.qr.openCondominium', { name: c.name })}
              testId="qr-condo-card"
              data={{ 'data-condominium': c.name }}
              meta={
                <>
                  <span className="text-secondary" data-testid="qr-condo-count">
                    {t('admin.qr.activeCount', { count: formatNumber(c.active) })}
                  </span>
                  {!c.is_active && <span className="text-secondary">{t('admin.qr.archived')}</span>}
                </>
              }
            />
          ))}
        </CondoCardGrid>
      )}
    </div>
  );
}
