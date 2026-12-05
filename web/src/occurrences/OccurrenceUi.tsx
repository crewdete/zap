import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { Dialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import { Alert } from '../components/Alert';
import { MANIFESTATION_CATEGORIES, type CategoryCode } from '../lib/categories';
import {
  CLOSED_LABEL,
  COORDINATOR_LABEL,
  SUPERVISOR_LABEL,
  statusTone,
  type CoordinatorStatus,
  type SupervisorStatus,
} from '../lib/occurrences';
import { classify, videoDuration } from '../public/attachments';
import { attachmentUrl, uploadEvidence, MediaError } from './media';

export function CategoryTag({ code, size }: { code: CategoryCode; size?: 'lg' }) {
  const label = MANIFESTATION_CATEGORIES.find((c) => c.code === code)?.label ?? code;
  return (
    <span
      className={`category-tag category-tag--${code}${size === 'lg' ? ' category-tag--lg' : ''}`}
      data-testid="occ-category"
    >
      <span className="category-tag__dot" aria-hidden="true" />
      {label}
    </span>
  );
}

/** Both flows side by side, each with its label (colour is never the only signal). */
export function FlowBadges({
  supervisor,
  coordinator,
  closed,
}: {
  supervisor: SupervisorStatus;
  coordinator: CoordinatorStatus;
  closed: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="flow-badges">
      <span className="flow-badge" data-testid="occ-supervisor-status" data-status={supervisor}>
        <span className="flow-badge__who">{t('occurrences.supervisorFlow')}</span>
        <span className={statusTone(supervisor)}>{SUPERVISOR_LABEL[supervisor]}</span>
      </span>
      <span className="flow-badge" data-testid="occ-coordinator-status" data-status={coordinator}>
        <span className="flow-badge__who">{t('occurrences.coordinatorFlow')}</span>
        <span className={statusTone(coordinator)}>{COORDINATOR_LABEL[coordinator]}</span>
      </span>
      {closed && (
        <span className="badge badge--green closed-badge" data-testid="occ-closed">
          <span className="dot dot--green" aria-hidden="true" />
          {CLOSED_LABEL}
        </span>
      )}
    </div>
  );
}

export interface MediaItem {
  id: string;
  kind: 'photo' | 'video';
}

/** Attachment buttons; a click asks the server for a short-lived URL and opens a viewer. */
export function MediaList({
  items,
  source,
  testId,
}: {
  items: MediaItem[];
  source: 'resident' | 'staff';
  testId: string;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState<MediaItem | null>(null);
  return (
    <>
      <ul className="media-list" data-testid={testId}>
        {items.map((m, i) => (
          <li key={m.id}>
            <button
              type="button"
              className="media-chip"
              onClick={() => setOpen(m)}
              data-testid="media-open"
              aria-label={t('occurrences.openAttachment', {
                kind: t(m.kind === 'photo' ? 'occurrences.photo' : 'occurrences.video'),
                n: i + 1,
              })}
            >
              <Icon name={m.kind === 'photo' ? 'image' : 'video'} className="icon icon--sm" />
              {t(m.kind === 'photo' ? 'occurrences.photo' : 'occurrences.video')} {i + 1}
            </button>
          </li>
        ))}
      </ul>
      {open && <MediaViewer item={open} source={source} onClose={() => setOpen(null)} />}
    </>
  );
}

function MediaViewer({
  item,
  source,
  onClose,
}: {
  item: MediaItem;
  source: 'resident' | 'staff';
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [state, setState] = useState<{ url: string } | 'loading' | 'error'>('loading');
  useEffect(() => {
    let active = true;
    attachmentUrl(source, item.id).then(
      (r) => active && setState({ url: r.url }),
      () => active && setState('error'),
    );
    return () => {
      active = false;
    };
  }, [item.id, source]);
  return (
    <Dialog
      title={t(item.kind === 'photo' ? 'occurrences.photo' : 'occurrences.video')}
      onClose={onClose}
      wide
      testId="media-viewer"
      footer={
        <button type="button" className="btn btn--secondary" onClick={onClose}>
          {t('occurrences.close')}
        </button>
      }
    >
      {state === 'loading' && (
        <div className="spinner" role="status" aria-label={t('occurrences.mediaLoading')} />
      )}
      {state === 'error' && <Alert kind="error">{t('occurrences.mediaError')}</Alert>}
      {typeof state === 'object' &&
        (item.kind === 'photo' ? (
          <img className="media-viewer__img" src={state.url} alt="" data-testid="media-image" />
        ) : (
          <video
            className="media-viewer__video"
            src={state.url}
            controls
            data-testid="media-video"
          />
        ))}
    </Dialog>
  );
}

export interface MediaLimits {
  max_photos: number;
  max_photo_bytes: number;
  max_videos: number;
  max_video_bytes: number;
  max_video_seconds: number;
}

interface PickedFile {
  key: string;
  file: File;
  kind: 'photo' | 'video';
  percent: number;
  status: 'uploading' | 'done' | 'failed';
  uploadId?: string;
  abort?: () => void;
}

const mb = (bytes: number) => Math.round(bytes / (1024 * 1024));

/**
 * Evidence picker for the encarregado (photos/videos during EXECUÇÃO and at completion).
 * Files upload immediately; the parent receives the verified upload ids.
 */
export function EvidencePicker({
  occurrenceId,
  limits,
  onChange,
}: {
  occurrenceId: string;
  limits: MediaLimits;
  onChange: (state: { ids: string[]; busy: boolean }) => void;
}) {
  const { t } = useI18n();
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [problem, setProblem] = useState<{
    key: MessageKey;
    params?: Record<string, number>;
  } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const report = useRef(onChange);
  useEffect(() => {
    report.current = onChange;
  }, [onChange]);
  useEffect(() => {
    report.current({
      ids: files.filter((f) => f.status === 'done' && f.uploadId).map((f) => f.uploadId!),
      busy: files.some((f) => f.status === 'uploading'),
    });
  }, [files]);
  useEffect(() => () => files.forEach((f) => f.abort?.()), []); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (key: string, patch: Partial<PickedFile>) =>
    setFiles((list) => list.map((f) => (f.key === key ? { ...f, ...patch } : f)));

  const add = async (picked: FileList | null) => {
    setProblem(null);
    for (const file of Array.from(picked ?? [])) {
      const c = classify(file);
      if (!c) return setProblem({ key: 'occurrences.errors.fileType' });
      const max = c.kind === 'photo' ? limits.max_photo_bytes : limits.max_video_bytes;
      if (file.size > max) {
        return setProblem({
          key:
            c.kind === 'photo'
              ? 'occurrences.errors.photoTooBig'
              : 'occurrences.errors.videoTooBig',
          params: { mb: mb(max) },
        });
      }
      const sameKind = files.filter((f) => f.kind === c.kind && f.status !== 'failed').length;
      if (c.kind === 'photo' && sameKind >= limits.max_photos) {
        return setProblem({
          key: 'occurrences.errors.tooManyPhotos',
          params: { max: limits.max_photos },
        });
      }
      if (c.kind === 'video' && sameKind >= limits.max_videos) {
        return setProblem({
          key: 'occurrences.errors.tooManyVideos',
          params: { max: limits.max_videos },
        });
      }
      if (c.kind === 'video') {
        // Browser-only check (owner decision): the server cannot read durations.
        const seconds = await videoDuration(file);
        if (seconds !== null && seconds > limits.max_video_seconds) {
          return setProblem({
            key: 'occurrences.errors.videoTooLong',
            params: { seconds: limits.max_video_seconds },
          });
        }
      }
      const key = `${Date.now()}-${Math.random()}`;
      const job = uploadEvidence(occurrenceId, file, c.kind, c.mime, (percent) =>
        update(key, { percent }),
      );
      setFiles((list) => [
        ...list,
        { key, file, kind: c.kind, percent: 0, status: 'uploading', abort: job.abort },
      ]);
      job.done.then(
        (uploadId) => update(key, { status: 'done', uploadId, percent: 100 }),
        (e: unknown) => {
          update(key, { status: 'failed' });
          if (e instanceof MediaError && e.code === 'attachment_invalid') {
            setProblem({ key: 'occurrences.errors.fileInvalid' });
          }
        },
      );
    }
  };

  return (
    <div className="evidence" data-testid="evidence-picker">
      <p className="field__hint">
        {t('occurrences.evidenceLimits', {
          photos: limits.max_photos,
          photoMb: mb(limits.max_photo_bytes),
          videos: limits.max_videos,
          videoMb: mb(limits.max_video_bytes),
          seconds: limits.max_video_seconds,
        })}
      </p>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,video/mp4,video/quicktime,video/webm,.mov,.m4v"
        multiple
        className="visually-hidden"
        tabIndex={-1}
        data-testid="evidence-input"
        onChange={(e) => {
          void add(e.target.files);
          e.target.value = '';
        }}
      />
      <button
        type="button"
        className="btn btn--secondary btn--sm"
        onClick={() => input.current?.click()}
      >
        <Icon name="camera" className="icon icon--sm" />
        {t('occurrences.addFiles')}
      </button>
      {problem && (
        <p className="field__error" role="alert" data-testid="evidence-problem">
          {t(problem.key, problem.params)}
        </p>
      )}
      {files.length > 0 && (
        <ul className="evidence__list">
          {files.map((f) => (
            <li
              key={f.key}
              className="evidence__item"
              data-testid="evidence-item"
              data-status={f.status}
            >
              <Icon name={f.kind === 'photo' ? 'image' : 'video'} className="icon icon--sm" />
              <span className="evidence__name">{f.file.name}</span>
              <span className="evidence__status">
                {f.status === 'uploading'
                  ? t('occurrences.uploading', { percent: f.percent })
                  : f.status === 'done'
                    ? t('occurrences.uploaded')
                    : t('occurrences.uploadFailed')}
              </span>
              <button
                type="button"
                className="icon-btn"
                aria-label={t('occurrences.removeFile', { name: f.file.name })}
                onClick={() => {
                  f.abort?.();
                  setFiles((list) => list.filter((x) => x.key !== f.key));
                }}
              >
                <Icon name="close" className="icon icon--sm" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
