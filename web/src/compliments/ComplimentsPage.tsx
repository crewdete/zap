import { useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { EmptyState, LoadError, LoadingBlock, PageHeader } from '../components/AdminUi';
import { Icon } from '../components/Icon';
import { getSupabase } from '../lib/supabase';
import { unwrap, useLoad } from '../lib/useLoad';
import { areaBase, preview } from '../lib/occurrences';
import {
  COMPLIMENT_COLUMNS,
  complimentPlace,
  groupByCondominium,
  type ComplimentRow,
} from '../lib/compliments';
import { CardPlace } from '../occurrences/OccurrenceLocation';

const LIMIT = 1000;

/**
 * Elogios (BR-107): one folder per condominium with compliments; each folder opens to the
 * compliment cards. Read-only for every role: no status, assignment or actions.
 */
export function ComplimentsPage() {
  const { t, formatDateTime, formatNumber } = useI18n();
  const { profile } = useAuth();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const { state, reload } = useLoad(async () => {
    const rows = unwrap(
      await getSupabase()
        .from('compliments')
        .select(COMPLIMENT_COLUMNS)
        .order('submitted_at', { ascending: false })
        .limit(LIMIT),
    ) as unknown as ComplimentRow[];
    return groupByCondominium(rows);
  }, []);
  if (!profile) return null;
  const base = areaBase(profile.role);
  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="page">
      <PageHeader title={t('compliments.title')} subtitle={t('compliments.subtitle')} />
      {state.status === 'loading' && <LoadingBlock />}
      {state.status === 'error' && <LoadError onRetry={reload} message="compliments.loadError" />}
      {state.status === 'ready' && state.data.length === 0 && (
        <EmptyState icon="heart" title={t('compliments.empty')} />
      )}
      {state.status === 'ready' && state.data.length > 0 && (
        <ul className="cmp-folders" data-testid="cmp-folders">
          {state.data.map((f) => {
            const isOpen = open.has(f.condominiumId);
            const panelId = `cmp-folder-${f.condominiumId}`;
            return (
              <li
                key={f.condominiumId}
                className="cmp-folder"
                data-testid="cmp-folder"
                data-condominium={f.name}
                data-open={isOpen}
              >
                <button
                  type="button"
                  className="condo-card cmp-folder__toggle"
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  onClick={() => toggle(f.condominiumId)}
                  data-testid="cmp-folder-toggle"
                >
                  <span className="condo-card__head">
                    <Icon name="building" className="icon" />
                    <span className="condo-card__name">{f.name}</span>
                    <span className="cmp-folder__chevron" aria-hidden="true">
                      {isOpen ? '−' : '+'}
                    </span>
                  </span>
                  <span className="condo-card__meta">
                    <span className="text-secondary" data-testid="cmp-folder-count">
                      {t('compliments.count', { count: formatNumber(f.items.length) })}
                    </span>
                    <span className="text-secondary">
                      {t(isOpen ? 'compliments.close' : 'compliments.open')}
                    </span>
                  </span>
                </button>
                {isOpen && (
                  <ul className="occ-cards cmp-folder__cards" id={panelId} data-testid="cmp-list">
                    {f.items.map((c) => (
                      <li key={c.id}>
                        <Link
                          to={`${base}/compliments/${c.id}`}
                          className="occ-card"
                          data-testid="cmp-card"
                          data-protocol={c.protocol}
                        >
                          <span className="occ-card__top">
                            <span className="occ-card__protocol">{c.protocol}</span>
                            {c.attachment_count > 0 && (
                              <span className="badge" data-testid="cmp-card-attachments">
                                <Icon name="image" className="icon icon--sm" />
                                {formatNumber(c.attachment_count)}
                              </span>
                            )}
                            <span className="occ-card__date" data-testid="cmp-card-date">
                              {formatDateTime(c.submitted_at)}
                            </span>
                          </span>
                          <span className="text-sm text-secondary" data-testid="cmp-card-condo">
                            {c.condominium_name}
                          </span>
                          <CardPlace place={complimentPlace(t, c)} />
                          <span
                            className={
                              c.observation ? 'occ-card__obs' : 'occ-card__obs text-tertiary'
                            }
                            data-testid="cmp-card-text"
                          >
                            {c.observation
                              ? preview(c.observation)
                              : t('occurrences.noObservation')}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
