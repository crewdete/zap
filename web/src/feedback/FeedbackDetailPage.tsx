import { useEffect } from 'react';
import { useParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { EmptyState, LoadError, LoadingBlock, PageHeader } from '../components/AdminUi';
import { Icon } from '../components/Icon';
import { getSupabase } from '../lib/supabase';
import { unwrap, useLoad } from '../lib/useLoad';
import { areaBase } from '../lib/occurrences';
import { FEEDBACK_COLUMNS, feedbackPlace, type FeedbackRow } from '../lib/feedback';
import { useNotifications } from '../notifications/NotificationsProvider';
import { DetailPlaceRows } from '../occurrences/OccurrenceLocation';
import { CategoryTag, MediaList, type MediaItem } from '../occurrences/OccurrenceUi';

/**
 * One compliment or suggestion, read-only (BR-107, BR-109): full text, date, condominium,
 * location and the resident's attachments. No status, assignment or any other action.
 * Opening it marks its notification read for this user only (BR-110).
 */
export function FeedbackDetailPage() {
  const { id = '' } = useParams();
  const { t, formatDateTime } = useI18n();
  const { profile } = useAuth();
  const { markRead } = useNotifications();
  const { state, reload } = useLoad(async () => {
    const supabase = getSupabase();
    const [row, files] = await Promise.all([
      supabase.from('feedback').select(FEEDBACK_COLUMNS).eq('id', id).maybeSingle(),
      supabase
        .from('manifestation_attachments')
        .select('id, kind')
        .eq('manifestation_id', id)
        .order('created_at'),
    ]);
    return {
      item: unwrap(row) as unknown as FeedbackRow | null,
      files: unwrap(files) as MediaItem[],
    };
  }, [id]);
  const unreadNow = state.status === 'ready' && state.data.item?.unread === true;
  useEffect(() => {
    if (unreadNow) void markRead({ manifestationId: id });
  }, [unreadNow, id, markRead]);
  if (!profile) return null;
  const condoId = state.status === 'ready' ? state.data.item?.condominium_id : undefined;
  const back = {
    to: `${areaBase(profile.role)}/feedback${condoId ? `/c/${condoId}` : ''}`,
    label: t('feedback.backToList'),
  };

  if (state.status === 'loading') return <LoadingBlock />;
  if (state.status === 'error') return <LoadError onRetry={reload} message="feedback.loadError" />;
  const { item: c, files } = state.data;
  if (!c) {
    return (
      <div className="page">
        <PageHeader title={t('feedback.title')} back={back} />
        <EmptyState icon="heart" title={t('feedback.notFound')} />
      </div>
    );
  }
  const place = feedbackPlace(t, c);

  return (
    <div className="page occ-detail" data-testid="fb-detail" data-kind={c.kind}>
      <PageHeader title={c.protocol} back={back} />
      <header className="occ-head">
        <p className="occ-head__cause">
          <CategoryTag code={c.category} size="lg" />
        </p>
        <p className="occ-head__place" data-testid="fb-place">
          <Icon name="building" className="icon icon--sm" />
          {[c.condominium_name, place.current].join(' · ')}
        </p>
      </header>
      <div className="occ-layout occ-layout--single">
        <section className="card occ-primary" aria-labelledby="fb-text-title">
          <div className="occ-primary__head">
            <h2 id="fb-text-title" className="card__title">
              <Icon name="message" className="icon icon--sm" />
              {t(c.kind === 'compliment' ? 'feedback.textCompliment' : 'feedback.textSuggestion')}
            </h2>
            <span className="occ-primary__tag">{t('feedback.readOnly')}</span>
          </div>
          <p
            className={c.observation ? 'occ-observation' : 'occ-observation occ-observation--empty'}
            data-testid="fb-text"
          >
            {c.observation ?? t('occurrences.noObservation')}
          </p>
          <dl className="occ-primary__meta">
            <div>
              <dt>{t('occurrences.protocol')}</dt>
              <dd data-testid="fb-protocol">{c.protocol}</dd>
            </div>
            <div>
              <dt>{t('feedback.condominium')}</dt>
              <dd data-testid="fb-condo">{c.condominium_name}</dd>
            </div>
            <div>
              <dt>{t('occurrences.submittedAt')}</dt>
              <dd data-testid="fb-date">{formatDateTime(c.submitted_at)}</dd>
            </div>
            <DetailPlaceRows place={place} />
          </dl>
        </section>
        <section className="card occ-media" aria-labelledby="fb-media-title" data-testid="fb-media">
          <h2 id="fb-media-title" className="card__title">
            {t('occurrences.residentAttachments')}
          </h2>
          {files.length === 0 ? (
            <p className="text-sm text-secondary">{t('occurrences.noAttachments')}</p>
          ) : (
            <MediaList items={files} source="resident" testId="fb-resident-media" />
          )}
        </section>
      </div>
    </div>
  );
}
