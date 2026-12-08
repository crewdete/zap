import { useParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { EmptyState, LoadError, LoadingBlock, PageHeader } from '../components/AdminUi';
import { Icon } from '../components/Icon';
import { getSupabase } from '../lib/supabase';
import { unwrap, useLoad } from '../lib/useLoad';
import { areaBase } from '../lib/occurrences';
import { COMPLIMENT_COLUMNS, complimentPlace, type ComplimentRow } from '../lib/compliments';
import { DetailPlaceRows } from '../occurrences/OccurrenceLocation';
import { CategoryTag, MediaList, type MediaItem } from '../occurrences/OccurrenceUi';

/**
 * One compliment, read-only (BR-107): full text, date, condominium, location and the resident's
 * attachments. There is no status, assignment, execution, completion or any other action.
 */
export function ComplimentDetailPage() {
  const { id = '' } = useParams();
  const { t, formatDateTime } = useI18n();
  const { profile } = useAuth();
  const { state, reload } = useLoad(async () => {
    const supabase = getSupabase();
    const [row, files] = await Promise.all([
      supabase.from('compliments').select(COMPLIMENT_COLUMNS).eq('id', id).maybeSingle(),
      supabase
        .from('manifestation_attachments')
        .select('id, kind')
        .eq('manifestation_id', id)
        .order('created_at'),
    ]);
    return {
      compliment: unwrap(row) as unknown as ComplimentRow | null,
      files: unwrap(files) as MediaItem[],
    };
  }, [id]);
  if (!profile) return null;
  const back = { to: `${areaBase(profile.role)}/compliments`, label: t('compliments.back') };

  if (state.status === 'loading') return <LoadingBlock />;
  if (state.status === 'error')
    return <LoadError onRetry={reload} message="compliments.loadError" />;
  const { compliment: c, files } = state.data;
  if (!c) {
    return (
      <div className="page">
        <PageHeader title={t('compliments.title')} back={back} />
        <EmptyState icon="heart" title={t('compliments.notFound')} />
      </div>
    );
  }
  const place = complimentPlace(t, c);

  return (
    <div className="page occ-detail" data-testid="cmp-detail">
      <PageHeader title={c.protocol} back={back} />
      <header className="occ-head">
        <p className="occ-head__cause">
          <CategoryTag code="compliment" size="lg" />
        </p>
        <p className="occ-head__place" data-testid="cmp-place">
          <Icon name="building" className="icon icon--sm" />
          {[c.condominium_name, place.current].join(' · ')}
        </p>
      </header>
      <div className="occ-layout occ-layout--single">
        <section className="card occ-primary" aria-labelledby="cmp-text-title">
          <div className="occ-primary__head">
            <h2 id="cmp-text-title" className="card__title">
              <Icon name="message" className="icon icon--sm" />
              {t('compliments.text')}
            </h2>
            <span className="occ-primary__tag">{t('compliments.readOnly')}</span>
          </div>
          <p
            className={c.observation ? 'occ-observation' : 'occ-observation occ-observation--empty'}
            data-testid="cmp-text"
          >
            {c.observation ?? t('occurrences.noObservation')}
          </p>
          <dl className="occ-primary__meta">
            <div>
              <dt>{t('occurrences.protocol')}</dt>
              <dd data-testid="cmp-protocol">{c.protocol}</dd>
            </div>
            <div>
              <dt>{t('compliments.condominium')}</dt>
              <dd data-testid="cmp-condo">{c.condominium_name}</dd>
            </div>
            <div>
              <dt>{t('occurrences.submittedAt')}</dt>
              <dd data-testid="cmp-date">{formatDateTime(c.submitted_at)}</dd>
            </div>
            <DetailPlaceRows place={place} />
          </dl>
        </section>
        <section
          className="card occ-media"
          aria-labelledby="cmp-media-title"
          data-testid="cmp-media"
        >
          <h2 id="cmp-media-title" className="card__title">
            {t('occurrences.residentAttachments')}
          </h2>
          {files.length === 0 ? (
            <p className="text-sm text-secondary">{t('occurrences.noAttachments')}</p>
          ) : (
            <MediaList items={files} source="resident" testId="cmp-resident-media" />
          )}
        </section>
      </div>
    </div>
  );
}
