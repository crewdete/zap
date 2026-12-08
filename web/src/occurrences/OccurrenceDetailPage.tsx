import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { EmptyState, LoadError, LoadingBlock, TextField } from '../components/AdminUi';
import { Alert } from '../components/Alert';
import { Dialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import { getSupabase } from '../lib/supabase';
import { unwrap, useLoad } from '../lib/useLoad';
import { useLiveReload } from '../lib/realtime';
import type { OccurrenceLocation } from '../lib/location';
import { DetailPlaceRows, loadOccurrenceLocations, placeOf } from './OccurrenceLocation';
import {
  allowedActions,
  areaBase,
  CLOSED_LABEL,
  COORDINATOR_LABEL,
  coordinatorSteps,
  EVENT_COLUMNS,
  executionBlocked,
  isClosed,
  isCompliment,
  MANIFESTATION_COLUMNS,
  OCCURRENCE_COLUMNS,
  statusTone,
  SUPERVISOR_LABEL,
  supervisorSteps,
  type CoordinatorStatus,
  type ManifestationRow,
  type OccurrenceAction,
  type OccurrenceEvent,
  type OccurrenceRow,
  type ResidentAttachment,
  type StaffAttachment,
  type SupervisorStatus,
} from '../lib/occurrences';
import { useNotifications } from '../notifications/NotificationsProvider';
import { CategoryTag, EvidencePicker, MediaList, type MediaLimits } from './OccurrenceUi';

interface Detail {
  occurrence: OccurrenceRow & { manifestations: ManifestationRow | null };
  condo: { id: string; name: string } | null;
  events: OccurrenceEvent[];
  resident: ResidentAttachment[];
  staff: StaffAttachment[];
  limits: MediaLimits | null;
  location: OccurrenceLocation | undefined;
}

function errorKey(error: { code?: string } | null): MessageKey {
  switch (error?.code) {
    case '42501':
      return 'occurrences.errors.forbidden';
    case 'P0002':
      return 'occurrences.errors.notFound';
    case 'ZP409':
      return 'occurrences.errors.conflict';
    case '23514':
      return 'occurrences.errors.invalid';
    default:
      return 'occurrences.errors.generic';
  }
}

export function OccurrenceDetailPage() {
  const { id = '' } = useParams();
  const { t, formatDateTime } = useI18n();
  const { profile } = useAuth();
  const { markRead } = useNotifications();
  const [action, setAction] = useState<OccurrenceAction | null>(null);
  const [notice, setNotice] = useState<MessageKey | null>(null);

  const { state, reload } = useLoad(async (): Promise<Detail | null> => {
    const supabase = getSupabase();
    const occ = unwrap(
      await supabase
        .from('occurrences')
        .select(
          `${OCCURRENCE_COLUMNS}, manifestations!occurrences_manifestation_fkey(${MANIFESTATION_COLUMNS})`,
        )
        .eq('id', id)
        .maybeSingle(),
    ) as unknown as Detail['occurrence'] | null;
    if (!occ) return null;
    const [condo, events, resident, staff, limits, locations] = await Promise.all([
      supabase.from('condominiums').select('id, name').eq('id', occ.condominium_id).maybeSingle(),
      supabase.from('occurrence_events').select(EVENT_COLUMNS).eq('occurrence_id', id).order('id'),
      supabase
        .from('manifestation_attachments')
        .select('id, kind, mime_type, size_bytes, created_at')
        .eq('manifestation_id', occ.manifestation_id)
        .order('created_at'),
      supabase
        .from('occurrence_attachments')
        .select('id, event_id, stage, kind, mime_type, size_bytes, uploaded_by_name, created_at')
        .eq('occurrence_id', id)
        .order('created_at'),
      supabase.rpc('occurrence_media_limits'),
      loadOccurrenceLocations([id]),
    ]);
    return {
      occurrence: occ,
      condo: unwrap(condo) as Detail['condo'],
      events: unwrap(events) as OccurrenceEvent[],
      resident: unwrap(resident) as ResidentAttachment[],
      staff: unwrap(staff) as StaffAttachment[],
      limits: (limits.data as MediaLimits | null) ?? null,
      location: locations.get(id),
    };
  }, [id]);

  // Opening the occurrence marks its notifications read (also when new ones arrive while open).
  const loadedVersion = state.status === 'ready' ? state.data?.events.length : undefined;
  useEffect(() => {
    if (loadedVersion !== undefined) void markRead({ occurrenceId: id });
  }, [loadedVersion, id, markRead]);

  useLiveReload(
    [
      { table: 'occurrences', filter: `id=eq.${id}` },
      { table: 'occurrence_events', filter: `occurrence_id=eq.${id}` },
    ],
    reload,
  );

  if (!profile) return null;
  const base = areaBase(profile.role);
  if (state.status === 'loading') return <LoadingBlock />;
  if (state.status === 'error')
    return <LoadError onRetry={reload} message="occurrences.loadError" />;
  if (!state.data) {
    return (
      <div className="page">
        <EmptyState icon="clipboard" title={t('occurrences.errors.notFound')} />
      </div>
    );
  }

  const { occurrence: o, condo, events, resident, staff, limits, location } = state.data;
  const m = o.manifestations;
  const closed = isClosed(o);
  const actions = allowedActions(o, profile);
  const compliment = isCompliment(o);
  const supSteps = supervisorSteps(o);
  const coordSteps = coordinatorSteps(o);
  const assignee = [...events]
    .reverse()
    .find(
      (e) =>
        e.event_type === 'supervisor_status' &&
        e.to_status === (compliment ? 'acknowledged' : 'assumed'),
    );
  const forced = events.find((e) => e.event_type === 'force_completed');
  const mine = o.assigned_to === profile.id;
  const place = placeOf(t, location, m);

  return (
    <div className="page occ-detail" data-testid="occ-detail">
      <header className="page__header occ-head" data-testid="occ-head">
        <Link className="back-link" to={`${base}/occurrences/c/${o.condominium_id}`}>
          <Icon name="chevronLeft" className="icon icon--sm" />
          {t('occurrences.backToList', { name: condo?.name ?? '' })}
        </Link>
        <h1 className="occ-head__protocol">
          <span className="visually-hidden">{t('occurrences.protocol')} </span>
          {o.protocol}
        </h1>
        <p className="occ-head__cause">
          <span className="visually-hidden">{t('occurrences.cause')}: </span>
          <CategoryTag code={o.category} size="lg" />
        </p>
        <p className="occ-head__place" data-testid="occ-place">
          <Icon name="building" className="icon icon--sm" />
          {[condo?.name, place.current].filter(Boolean).join(' · ')}
        </p>
      </header>

      {closed && (
        <div className="closed-banner" role="status" data-testid="occ-closed-banner">
          <Icon name="check" />
          {CLOSED_LABEL}
          {forced && (
            <span className="closed-banner__note" data-testid="occ-forced-banner">
              {t('occurrences.forcedBanner', {
                name: forced.actor_name ?? t('occurrences.deletedAccount'),
                date: formatDateTime(forced.created_at),
              })}
            </span>
          )}
        </div>
      )}
      {notice && (
        <Alert kind={notice === 'occurrences.errors.conflict' ? 'info' : 'error'}>
          {t(notice)}
        </Alert>
      )}

      <div className="occ-layout">
        <section
          className="card occ-primary"
          aria-labelledby="occ-resident-title"
          data-testid="occ-primary"
        >
          <div className="occ-primary__head">
            <h2 id="occ-resident-title" className="card__title">
              <Icon name="message" className="icon icon--sm" />
              {t('occurrences.observation')}
            </h2>
            <span className="occ-primary__tag">{t('occurrences.originalSubmission')}</span>
          </div>
          <p
            className={
              m?.observation ? 'occ-observation' : 'occ-observation occ-observation--empty'
            }
            data-testid="occ-observation"
          >
            {m?.observation ?? t('occurrences.noObservation')}
          </p>
          <dl className="occ-primary__meta">
            <div>
              <dt>{t('occurrences.submittedAt')}</dt>
              <dd>{formatDateTime(m?.submitted_at ?? o.opened_at)}</dd>
            </div>
            <DetailPlaceRows place={place} />
          </dl>
        </section>

        <div className="occ-side">
          <section className="card" aria-labelledby="occ-status-title" data-testid="occ-status">
            <h2 id="occ-status-title" className="card__title">
              {t('occurrences.cycle', { n: o.cycle })}
            </h2>
            <FlowSteps
              label={t('occurrences.supervisorFlow')}
              steps={supSteps.map((s) => SUPERVISOR_LABEL[s])}
              current={supSteps.indexOf(o.supervisor_status)}
              tone={statusTone(o.supervisor_status)}
              testId="occ-flow-supervisor"
            />
            <p className="text-sm text-secondary occ-assignee" data-testid="occ-assignee">
              {assignee
                ? t(compliment ? 'occurrences.acknowledgedBy' : 'occurrences.assignedTo', {
                    name: assignee.actor_name ?? t('occurrences.deletedAccount'),
                  })
                : t(compliment ? 'occurrences.notAcknowledged' : 'occurrences.notAssigned')}
            </p>
            <FlowSteps
              label={t('occurrences.coordinatorFlow')}
              steps={coordSteps.map((s) => COORDINATOR_LABEL[s])}
              current={coordSteps.indexOf(o.coordinator_status)}
              tone={statusTone(o.coordinator_status)}
              testId="occ-flow-coordinator"
            />
          </section>

          <section className="card" aria-labelledby="occ-actions-title" data-testid="occ-actions">
            <h2 id="occ-actions-title" className="card__title">
              {t('occurrences.actions')}
            </h2>
            {compliment && (
              <p className="text-sm text-secondary" data-testid="occ-compliment-hint">
                {t('occurrences.complimentHint')}
              </p>
            )}
            {profile.role === 'supervisor' && o.assigned_to && !mine && assignee?.actor_name && (
              <p className="text-sm text-secondary" data-testid="occ-assigned-other">
                {t('occurrences.assignedOther', { name: assignee.actor_name })}
              </p>
            )}
            {actions.includes('start_execution') && executionBlocked(o) && (
              <p className="hint-box" data-testid="occ-waiting-ack">
                <Icon name="lock" className="icon icon--sm" />
                {t('occurrences.waitingAck')}
              </p>
            )}
            {actions.length === 0 ? (
              <p className="text-sm text-secondary">{t('occurrences.noActions')}</p>
            ) : (
              <div className="occ-actions">
                {actions.map((a) => (
                  <button
                    key={a}
                    type="button"
                    className={
                      a === 'observe' || a === 'add_evidence'
                        ? 'btn btn--secondary'
                        : a === 'reopen' || a === 'force_complete'
                          ? 'btn btn--danger-outline'
                          : 'btn btn--primary'
                    }
                    disabled={a === 'start_execution' && executionBlocked(o)}
                    onClick={() => {
                      setNotice(null);
                      setAction(a);
                    }}
                    data-testid={`occ-action-${a}`}
                  >
                    {t(`occurrences.action.${a}`)}
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>

        <section
          className="card occ-media"
          aria-labelledby="occ-media-title"
          data-testid="occ-media"
        >
          <h2 id="occ-media-title" className="card__title">
            {t('occurrences.mediaTitle')}
          </h2>
          <div className="occ-media__groups">
            <div className="evidence-group">
              <h3 className="card__subtitle">{t('occurrences.residentAttachments')}</h3>
              {resident.length === 0 ? (
                <p className="text-sm text-secondary">{t('occurrences.noAttachments')}</p>
              ) : (
                <MediaList items={resident} source="resident" testId="occ-resident-media" />
              )}
            </div>
            <div className="evidence-group">
              <h3 className="card__subtitle">{t('occurrences.evidence')}</h3>
              {staff.length === 0 ? (
                <p className="text-sm text-secondary">{t('occurrences.noEvidence')}</p>
              ) : (
                (['execution', 'completion'] as const).map((stage) => {
                  const items = staff.filter((s) => s.stage === stage);
                  if (items.length === 0) return null;
                  return (
                    <div key={stage} className="evidence-stage">
                      <p className="evidence-stage__title">{t(`occurrences.stage.${stage}`)}</p>
                      <MediaList items={items} source="staff" testId={`occ-evidence-${stage}`} />
                      <p className="text-sm text-tertiary">
                        {t('occurrences.uploadedBy', {
                          name: items[0]!.uploaded_by_name ?? t('occurrences.deletedAccount'),
                          date: formatDateTime(items[items.length - 1]!.created_at),
                        })}
                      </p>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </section>

        <section className="card occ-history" aria-labelledby="occ-history-title">
          <h2 id="occ-history-title" className="card__title">
            <Icon name="history" className="icon icon--sm" />
            {t('occurrences.history')}
          </h2>
          <History events={events} staff={staff} />
        </section>
      </div>

      {action && (
        <ActionDialog
          action={action}
          compliment={compliment}
          occurrenceId={o.id}
          limits={limits}
          onClose={() => setAction(null)}
          onDone={(result) => {
            setAction(null);
            setNotice(result);
            reload();
          }}
        />
      )}
    </div>
  );
}

function FlowSteps({
  label,
  steps,
  current,
  tone,
  testId,
}: {
  label: string;
  steps: string[];
  current: number;
  tone: string;
  testId: string;
}) {
  return (
    <div className="flow" data-testid={testId}>
      <p className="flow__label">
        {label}:{' '}
        <span className={tone} data-testid={`${testId}-current`}>
          {steps[current]}
        </span>
      </p>
      <ol className="flow__steps">
        {steps.map((s, i) => (
          <li
            key={s}
            className={
              i < current
                ? 'flow__step is-done'
                : i === current
                  ? 'flow__step is-current'
                  : 'flow__step'
            }
            aria-current={i === current ? 'step' : undefined}
          >
            <span className="flow__dot" aria-hidden="true" />
            <span className="flow__name">{s}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function statusLabel(flow: string | null, code: string | null): string {
  if (!code) return '';
  if (flow === 'supervisor') return SUPERVISOR_LABEL[code as SupervisorStatus] ?? code;
  return COORDINATOR_LABEL[code as CoordinatorStatus] ?? code;
}

function History({ events, staff }: { events: OccurrenceEvent[]; staff: StaffAttachment[] }) {
  const { t, formatDateTime } = useI18n();
  return (
    <ol className="timeline" data-testid="occ-history">
      {events.map((e, i) => {
        const showCycle = i > 0 && events[i - 1]!.cycle !== e.cycle;
        const files = staff.filter((s) => s.event_id === e.id);
        let title: string;
        if (e.event_type === 'created') title = t('occurrences.event.created');
        else if (e.event_type === 'observation') title = t('occurrences.event.observation');
        else if (e.event_type === 'reopened') title = t('occurrences.event.reopened');
        else if (e.event_type === 'closed') title = t('occurrences.event.closed');
        else if (e.event_type === 'force_completed') title = t('occurrences.event.forceCompleted');
        else
          title = t('occurrences.event.status', {
            flow: t(
              e.flow === 'supervisor'
                ? 'occurrences.supervisorFlow'
                : 'occurrences.coordinatorFlow',
            ),
            from: statusLabel(e.flow, e.from_status),
            to: statusLabel(e.flow, e.to_status),
          });
        return (
          <li
            key={e.id}
            className={`timeline__item timeline__item--${e.event_type}`}
            data-testid="occ-event"
            data-type={e.event_type}
          >
            {showCycle && (
              <p className="timeline__cycle">{t('occurrences.cycle', { n: e.cycle })}</p>
            )}
            <span className="timeline__dot" aria-hidden="true" />
            <div className="timeline__body">
              <p className="timeline__title">{title}</p>
              <p className="timeline__meta">
                {e.actor_role
                  ? `${e.actor_name ?? t('occurrences.deletedAccount')} · ${t(`roles.${e.actor_role}`)} · `
                  : ''}
                <time dateTime={e.created_at}>{formatDateTime(e.created_at)}</time>
              </p>
              {e.note && <p className="timeline__note">{e.note}</p>}
              {files.length > 0 && (
                <MediaList items={files} source="staff" testId="occ-event-media" />
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

const RPC: Record<OccurrenceAction, string> = {
  assume: 'occurrence_assume',
  start_execution: 'occurrence_start_execution',
  complete: 'occurrence_complete',
  add_evidence: 'occurrence_add_observation',
  acknowledge: 'occurrence_acknowledge',
  monitor: 'occurrence_monitor',
  validate: 'occurrence_validate',
  reopen: 'occurrence_reopen',
  observe: 'occurrence_add_observation',
  force_complete: 'occurrence_force_complete',
};

function ActionDialog({
  action,
  compliment,
  occurrenceId,
  limits,
  onClose,
  onDone,
}: {
  action: OccurrenceAction;
  compliment: boolean;
  occurrenceId: string;
  limits: MediaLimits | null;
  onClose: () => void;
  onDone: (notice: MessageKey | null) => void;
}) {
  const { t } = useI18n();
  const [note, setNote] = useState('');
  const [uploads, setUploads] = useState<{ ids: string[]; busy: boolean }>({
    ids: [],
    busy: false,
  });
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  const withFiles = (action === 'complete' || action === 'add_evidence') && limits !== null;
  const needsReason = action === 'reopen' || action === 'force_complete';
  const noteLabel =
    action === 'reopen'
      ? t('occurrences.reason')
      : action === 'force_complete'
        ? t('occurrences.forceReason')
        : t('occurrences.note');
  const noteRequired = needsReason || action === 'observe';
  const onUploads = useCallback((s: { ids: string[]; busy: boolean }) => setUploads(s), []);

  const submit = async () => {
    setError(null);
    const text = note.trim();
    if (uploads.busy) return setError('occurrences.waitUploads');
    if (action === 'reopen' && !text) return setError('occurrences.reasonRequired');
    if (action === 'force_complete' && !text) return setError('occurrences.forceReasonRequired');
    if ((action === 'observe' || action === 'add_evidence') && !text && uploads.ids.length === 0) {
      return setError('occurrences.observationRequired');
    }
    const args: Record<string, unknown> = { p_occurrence_id: occurrenceId };
    if (needsReason) args.p_reason = text;
    else if (action !== 'assume') args.p_note = text || null;
    if (action === 'complete' || action === 'add_evidence')
      args.p_uploads = uploads.ids.length ? uploads.ids : null;
    if (action === 'add_evidence' && !text) args.p_note = null;
    setBusy(true);
    const { error: rpcError } = await getSupabase().rpc(RPC[action], args);
    setBusy(false);
    if (!rpcError) return onDone(null);
    const key = errorKey(rpcError);
    if (key === 'occurrences.errors.conflict' || key === 'occurrences.errors.notFound')
      return onDone(key);
    setError(key);
  };

  return (
    <Dialog
      title={t(`occurrences.action.${action}`)}
      description={
        compliment && action === 'acknowledge'
          ? t('occurrences.confirm.acknowledgeCompliment')
          : t(`occurrences.confirm.${action}`)
      }
      onClose={onClose}
      onSubmit={() => void submit()}
      testId="occ-action-dialog"
      footer={
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>
            {t('occurrences.cancel')}
          </button>
          <button
            type="submit"
            className={needsReason ? 'btn btn--danger' : 'btn btn--primary'}
            disabled={busy || uploads.busy}
            data-testid="occ-action-confirm"
          >
            {busy ? t('occurrences.saving') : t('occurrences.confirmButton')}
          </button>
        </>
      }
    >
      {action !== 'assume' && (
        <TextField
          id="occ-note"
          label={noteLabel}
          value={note}
          onChange={setNote}
          multiline
          rows={3}
          maxLength={2000}
          required={noteRequired}
        />
      )}
      {withFiles && limits && (
        <EvidencePicker occurrenceId={occurrenceId} limits={limits} onChange={onUploads} />
      )}
      {error && (
        <p className="field__error" role="alert" data-testid="occ-action-error">
          {t(error)}
        </p>
      )}
    </Dialog>
  );
}
