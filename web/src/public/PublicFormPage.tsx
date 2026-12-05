import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { LOCALE_NAMES, SUPPORTED_LOCALES, isLocale } from '../i18n/locales';
import { Icon } from '../components/Icon';
import { MANIFESTATION_CATEGORIES, type CategoryCode } from '../lib/categories';
import { levelLabel } from '../lib/structure';
import {
  ApiError,
  createUpload,
  putFile,
  randomKey,
  resolveForm,
  submitForm,
  type PublicForm,
} from './api';
import {
  PHOTO_ACCEPT,
  VIDEO_ACCEPT,
  classify,
  sizeProblem,
  toMb,
  videoDuration,
  type AttachmentKind,
  type FileProblem,
} from './attachments';

type LoadState =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'error'; key: MessageKey }
  | { status: 'ready'; form: PublicForm };

interface Attachment {
  id: string;
  file: File;
  kind: AttachmentKind;
  mime: string;
  preview: string | null;
  status: 'uploading' | 'done' | 'error';
  progress: number;
  uploadId: string | null;
  problem: FileProblem | null;
}

interface Receipt {
  protocol: string;
  at: Date;
}

/**
 * The fixed resident form (docs/QR_CODE_SYSTEM.md § 5). Anonymous and the same for every QR
 * Code; only the condominium, environment, level and guidance shown come from the QR token,
 * resolved by the server. Attachments are optional and never block sending: a failed upload
 * can be retried or removed.
 */
export function PublicFormPage({ token }: { token: string }) {
  const { t } = useI18n();
  const [load, setLoad] = useState<LoadState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [instance, setInstance] = useState(0);

  useEffect(() => {
    let alive = true;
    resolveForm(token).then(
      (form) => alive && setLoad({ status: 'ready', form }),
      (e: unknown) => {
        if (!alive) return;
        const code = e instanceof ApiError ? e.code : 'temporarily_unavailable';
        if (code === 'unavailable') setLoad({ status: 'unavailable' });
        else
          setLoad({
            status: 'error',
            key:
              code === 'rate_limited'
                ? 'publicForm.rateLimited'
                : code === 'network'
                  ? 'publicForm.errorNetwork'
                  : 'publicForm.loadErrorBody',
          });
      },
    );
    return () => {
      alive = false;
    };
  }, [token, attempt]);

  return (
    <div className="pf">
      <PublicHeader />
      <main className="pf__main" id="main">
        {load.status === 'loading' && (
          <p className="pf__state" role="status" aria-live="polite">
            {t('publicForm.loading')}
          </p>
        )}
        {load.status === 'unavailable' && (
          <section className="pf__card pf__state-card" data-testid="pf-unavailable">
            <Icon name="alert" className="icon pf__state-icon" />
            <h1 className="pf__title">{t('publicForm.unavailableTitle')}</h1>
            <p>{t('publicForm.unavailableBody')}</p>
          </section>
        )}
        {load.status === 'error' && (
          <section className="pf__card pf__state-card" data-testid="pf-load-error">
            <Icon name="alert" className="icon pf__state-icon" />
            <h1 className="pf__title">{t('publicForm.loadErrorTitle')}</h1>
            <p>{t(load.key)}</p>
            <button
              type="button"
              className="pf__btn pf__btn--secondary"
              onClick={() => {
                setLoad({ status: 'loading' });
                setAttempt((n) => n + 1);
              }}
            >
              {t('common.retry')}
            </button>
          </section>
        )}
        {load.status === 'ready' && receipt && (
          <Confirmation
            form={load.form}
            receipt={receipt}
            onAnother={() => {
              setReceipt(null);
              setInstance((n) => n + 1);
            }}
          />
        )}
        {load.status === 'ready' && !receipt && (
          <ResidentForm
            key={instance}
            token={token}
            form={load.form}
            onUnavailable={() => setLoad({ status: 'unavailable' })}
            onSent={(protocol) => {
              setReceipt({ protocol, at: new Date() });
              window.scrollTo({ top: 0 });
            }}
          />
        )}
      </main>
      <footer className="pf__footer">{t('publicForm.footer')}</footer>
    </div>
  );
}

function PublicHeader() {
  const { t, locale, setLocale } = useI18n();
  return (
    <header className="pf__header">
      <span className="pf__brand">
        <span className="pf__brand-mark" aria-hidden="true">
          <Icon name="building" className="icon icon--sm" />
        </span>
        {t('publicForm.footer')}
      </span>
      <label className="pf__lang">
        <Icon name="globe" className="icon icon--sm" />
        <span className="visually-hidden">{t('language.label')}</span>
        <select
          value={locale}
          onChange={(e) => isLocale(e.target.value) && setLocale(e.target.value)}
          data-testid="pf-language"
        >
          {SUPPORTED_LOCALES.map((l) => (
            <option key={l} value={l}>
              {LOCALE_NAMES[l]}
            </option>
          ))}
        </select>
      </label>
    </header>
  );
}

function Place({ form }: { form: PublicForm }) {
  const { t } = useI18n();
  const level = form.level
    ? levelLabel(t, form.level.kind, form.level.number, form.level.name)
    : null;
  return (
    <p className="pf__place" data-testid="pf-place">
      <span className="pf__place-condo">{form.condominium}</span>
      <span className="pf__place-env">
        <Icon name="building" className="icon icon--sm" />
        {[form.environment, level].filter(Boolean).join(' · ')}
      </span>
    </p>
  );
}

function ResidentForm({
  token,
  form,
  onSent,
  onUnavailable,
}: {
  token: string;
  form: PublicForm;
  onSent: (protocol: string) => void;
  onUnavailable: () => void;
}) {
  const { t } = useI18n();
  const limits = form.limits;
  // One key per form instance: a retried send returns the same protocol, never a duplicate.
  const [submissionKey] = useState(randomKey);
  const [category, setCategory] = useState<CategoryCode | null>(null);
  const [observation, setObservation] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [pickProblem, setPickProblem] = useState<FileProblem | null>(null);
  const [categoryError, setCategoryError] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [sending, setSending] = useState(false);
  const photoInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);
  const aborts = useRef(new Map<string, () => void>());
  const previews = useRef(new Set<string>());

  useEffect(() => {
    const urls = previews.current;
    const pending = aborts.current;
    return () => {
      urls.forEach((u) => URL.revokeObjectURL(u));
      pending.forEach((abort) => abort());
    };
  }, []);

  const categories = MANIFESTATION_CATEGORIES.filter((c) =>
    form.categories.some((s) => s.code === c.code),
  );
  const photos = attachments.filter((a) => a.kind === 'photo').length;
  const videos = attachments.filter((a) => a.kind === 'video').length;

  const patch = (id: string, change: Partial<Attachment>) =>
    setAttachments((list) => list.map((a) => (a.id === id ? { ...a, ...change } : a)));

  const upload = async (a: Pick<Attachment, 'id' | 'file' | 'kind' | 'mime'>) => {
    patch(a.id, { status: 'uploading', progress: 0, problem: null, uploadId: null });
    try {
      const slot = await createUpload(token, {
        kind: a.kind,
        mime: a.mime,
        size: a.file.size,
        name: a.file.name,
      });
      const put = putFile(slot.upload_url, a.file, a.mime, (progress) => patch(a.id, { progress }));
      aborts.current.set(a.id, put.abort);
      await put.done;
      aborts.current.delete(a.id);
      patch(a.id, { status: 'done', progress: 100, uploadId: slot.upload_id });
    } catch (e) {
      aborts.current.delete(a.id);
      const code = e instanceof ApiError ? e.code : 'temporarily_unavailable';
      if (code === 'unavailable') return onUnavailable();
      patch(a.id, {
        status: 'error',
        problem: {
          key:
            code === 'rate_limited'
              ? 'publicForm.rateLimited'
              : code === 'network'
                ? 'publicForm.errorNetwork'
                : code === 'invalid'
                  ? 'publicForm.fileInvalid'
                  : 'publicForm.uploadFailed',
        },
      });
    }
  };

  const addFiles = async (files: FileList | null, wanted: AttachmentKind) => {
    setPickProblem(null);
    setError(null);
    if (!files) return;
    let nPhotos = photos;
    let nVideos = videos;
    for (const file of Array.from(files)) {
      const type = classify(file);
      if (!type || type.kind !== wanted) {
        setPickProblem({ key: 'publicForm.fileType' });
        continue;
      }
      if (type.kind === 'photo' && nPhotos >= limits.max_photos) {
        setPickProblem({ key: 'publicForm.tooManyPhotos', params: { max: limits.max_photos } });
        continue;
      }
      if (type.kind === 'video' && nVideos >= limits.max_videos) {
        setPickProblem({ key: 'publicForm.tooManyVideos', params: { max: limits.max_videos } });
        continue;
      }
      const tooBig = sizeProblem(type.kind, file.size, limits);
      if (tooBig) {
        setPickProblem(tooBig);
        continue;
      }
      if (type.kind === 'video') {
        // Checked in the browser only (the server cannot read durations); null = unknown.
        const seconds = await videoDuration(file);
        if (seconds !== null && seconds > limits.max_video_seconds + 0.5) {
          setPickProblem({
            key: 'publicForm.videoTooLong',
            params: { seconds: limits.max_video_seconds },
          });
          continue;
        }
      }
      if (type.kind === 'photo') nPhotos += 1;
      else nVideos += 1;
      const preview = type.kind === 'photo' ? URL.createObjectURL(file) : null;
      if (preview) previews.current.add(preview);
      const item: Attachment = {
        id: randomKey(),
        file,
        kind: type.kind,
        mime: type.mime,
        preview,
        status: 'uploading',
        progress: 0,
        uploadId: null,
        problem: null,
      };
      setAttachments((list) => [...list, item]);
      void upload(item);
    }
  };

  const remove = (a: Attachment) => {
    aborts.current.get(a.id)?.();
    aborts.current.delete(a.id);
    if (a.preview) {
      URL.revokeObjectURL(a.preview);
      previews.current.delete(a.preview);
    }
    setAttachments((list) => list.filter((x) => x.id !== a.id));
    setError(null);
  };

  const tooLong = observation.trim().length > limits.max_observation_chars;

  const send = async () => {
    setError(null);
    if (!category) {
      setCategoryError(true);
      document.getElementById('pf-categories')?.focus();
      return;
    }
    if (tooLong) return;
    if (attachments.some((a) => a.status === 'uploading')) {
      setError('publicForm.attachmentsPending');
      return;
    }
    if (attachments.some((a) => a.status === 'error')) {
      setError('publicForm.attachmentsFailed');
      return;
    }
    setSending(true);
    try {
      const res = await submitForm({
        token,
        category,
        observation: observation.trim() || null,
        submission_key: submissionKey,
        attachments: attachments.map((a) => a.uploadId!).filter(Boolean),
      });
      onSent(res.protocol);
    } catch (e) {
      setSending(false);
      const err = e instanceof ApiError ? e : new ApiError('temporarily_unavailable');
      if (err.code === 'unavailable') return onUnavailable();
      if (err.code === 'attachment_invalid' || err.code === 'attachment_missing') {
        const bad = (a: Attachment) => !err.uploadId || a.uploadId === err.uploadId;
        setAttachments((list) =>
          list.map((a) =>
            bad(a)
              ? {
                  ...a,
                  status: 'error',
                  uploadId: null,
                  problem: {
                    key:
                      err.code === 'attachment_invalid'
                        ? 'publicForm.fileInvalid'
                        : 'publicForm.uploadFailed',
                  },
                }
              : a,
          ),
        );
        setError('publicForm.attachmentsFailed');
        return;
      }
      setError(
        err.code === 'rate_limited'
          ? 'publicForm.rateLimited'
          : err.code === 'network'
            ? 'publicForm.errorNetwork'
            : 'publicForm.errorGeneric',
      );
    }
  };

  const tips: MessageKey[] = form.level
    ? [`publicForm.guidance.${form.level.kind}`, 'publicForm.guidance.general']
    : ['publicForm.guidance.general'];

  return (
    <form
      className="pf__form"
      noValidate
      data-testid="public-form"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <section className="pf__card pf__intro">
        <p className="pf__kicker">{t('publicForm.kicker')}</p>
        <h1 className="pf__title">{t('publicForm.title')}</h1>
        <Place form={form} />
        <p className="pf__anon" data-testid="pf-anonymous">
          <Icon name="eyeOff" className="icon icon--sm" />
          {t('publicForm.anonymous')}
        </p>
      </section>

      <section className="pf__card pf__guidance" data-testid="pf-guidance">
        <h2 className="pf__h2">
          <Icon name="info" className="icon icon--sm" />
          {t('publicForm.guidanceTitle')}
        </h2>
        {form.guidance && <p className="pf__env-guidance">{form.guidance}</p>}
        <ul>
          {tips.map((k) => (
            <li key={k}>{t(k)}</li>
          ))}
        </ul>
      </section>

      <fieldset
        className="pf__card pf__fieldset"
        id="pf-categories"
        tabIndex={-1}
        aria-describedby={categoryError ? 'pf-category-error' : undefined}
        data-testid="pf-categories"
      >
        <legend className="pf__h2 pf__legend">
          {t('publicForm.categoryLegend')}{' '}
          <span className="pf__tag pf__tag--required">{t('publicForm.required')}</span>
        </legend>
        <div className="pf__categories">
          {categories.map((c) => (
            <label
              key={c.code}
              className={`pf__category pf__category--${c.code}`}
              data-testid="pf-category"
            >
              <input
                type="radio"
                name="category"
                value={c.code}
                checked={category === c.code}
                onChange={() => {
                  setCategory(c.code);
                  setCategoryError(false);
                  setError(null);
                }}
              />
              <span className="pf__category-text">
                <span className="pf__category-label">{c.label}</span>
                <span className="pf__category-hint">{t(`publicForm.categoryHint.${c.code}`)}</span>
              </span>
              <Icon name="check" className="icon pf__category-check" />
            </label>
          ))}
        </div>
        {categoryError && (
          <p className="pf__error" id="pf-category-error" role="alert">
            {t('publicForm.categoryRequired')}
          </p>
        )}
      </fieldset>

      <section className="pf__card">
        <label className="pf__h2" htmlFor="pf-observation">
          {t('publicForm.observation')} <span className="pf__tag">{t('publicForm.optional')}</span>
        </label>
        <p className="pf__help" id="pf-observation-help">
          {t('publicForm.observationHelp')}
        </p>
        <textarea
          id="pf-observation"
          className="pf__textarea"
          rows={4}
          value={observation}
          maxLength={limits.max_observation_chars}
          placeholder={t(`publicForm.observationPlaceholder.${category ?? 'none'}`)}
          aria-describedby="pf-observation-help pf-observation-count"
          aria-invalid={tooLong || undefined}
          onChange={(e) => setObservation(e.target.value)}
          data-testid="pf-observation"
        />
        <p className="pf__counter" id="pf-observation-count">
          {t('publicForm.counter', {
            count: observation.length,
            max: limits.max_observation_chars,
          })}
        </p>
        {tooLong && (
          <p className="pf__error" role="alert">
            {t('publicForm.observationTooLong', { max: limits.max_observation_chars })}
          </p>
        )}
      </section>

      <section className="pf__card" data-testid="pf-attachments">
        <h2 className="pf__h2">
          {t('publicForm.attachments')} <span className="pf__tag">{t('publicForm.optional')}</span>
        </h2>
        <p className="pf__help">{t('publicForm.attachmentsOptional')}</p>
        <p className="pf__help pf__help--small">
          {t('publicForm.attachmentsLimits', {
            photos: limits.max_photos,
            photoMb: toMb(limits.max_photo_bytes),
            videos: limits.max_videos,
            videoMb: toMb(limits.max_video_bytes),
            seconds: limits.max_video_seconds,
          })}
        </p>
        <div className="pf__attach-buttons">
          <button
            type="button"
            className="pf__btn pf__btn--secondary"
            disabled={photos >= limits.max_photos || sending}
            onClick={() => photoInput.current?.click()}
            data-testid="pf-add-photo"
          >
            <Icon name="camera" className="icon icon--sm" />
            {t('publicForm.addPhoto')}
          </button>
          <button
            type="button"
            className="pf__btn pf__btn--secondary"
            disabled={videos >= limits.max_videos || sending}
            onClick={() => videoInput.current?.click()}
            data-testid="pf-add-video"
          >
            <Icon name="video" className="icon icon--sm" />
            {t('publicForm.addVideo')}
          </button>
          <input
            ref={photoInput}
            type="file"
            accept={PHOTO_ACCEPT}
            multiple
            hidden
            data-testid="pf-photo-input"
            onChange={(e) => {
              void addFiles(e.target.files, 'photo');
              e.target.value = '';
            }}
          />
          <input
            ref={videoInput}
            type="file"
            accept={VIDEO_ACCEPT}
            hidden
            data-testid="pf-video-input"
            onChange={(e) => {
              void addFiles(e.target.files, 'video');
              e.target.value = '';
            }}
          />
        </div>
        {pickProblem && (
          <p className="pf__error" role="alert" data-testid="pf-pick-problem">
            {t(pickProblem.key, pickProblem.params)}
          </p>
        )}
        {attachments.length > 0 && (
          <ul className="pf__files">
            {attachments.map((a) => (
              <li
                key={a.id}
                className={`pf__file pf__file--${a.status}`}
                data-testid="pf-file"
                data-status={a.status}
              >
                <span className="pf__thumb" aria-hidden="true">
                  {a.preview ? (
                    <img src={a.preview} alt="" onError={() => patch(a.id, { preview: null })} />
                  ) : (
                    <Icon name={a.kind === 'video' ? 'video' : 'image'} className="icon" />
                  )}
                </span>
                <span className="pf__file-main">
                  <span className="pf__file-name">{a.file.name}</span>
                  <span className="pf__file-status" aria-live="polite">
                    {a.status === 'uploading' && t('publicForm.uploading', { percent: a.progress })}
                    {a.status === 'done' && (
                      <>
                        <Icon name="check" className="icon icon--sm" />
                        {t('publicForm.uploaded')}
                      </>
                    )}
                    {a.status === 'error' &&
                      t(a.problem?.key ?? 'publicForm.uploadFailed', a.problem?.params)}
                  </span>
                  {a.status === 'uploading' && (
                    <span className="pf__progress">
                      <span style={{ width: `${a.progress}%` }} />
                    </span>
                  )}
                </span>
                <span className="pf__file-actions">
                  {a.status === 'error' && a.problem?.key !== 'publicForm.fileInvalid' && (
                    <button
                      type="button"
                      className="pf__link"
                      onClick={() => void upload(a)}
                      data-testid="pf-retry"
                    >
                      {t('publicForm.retryUpload')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="pf__icon-btn"
                    aria-label={t('publicForm.removeAttachment', { name: a.file.name })}
                    onClick={() => remove(a)}
                    data-testid="pf-remove"
                  >
                    <Icon name="close" className="icon icon--sm" />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {error && (
        <p className="pf__alert" role="alert" data-testid="pf-error">
          {t(error)}
        </p>
      )}
      <button
        type="submit"
        className="pf__btn pf__btn--primary pf__submit"
        disabled={sending}
        data-testid="pf-submit"
      >
        {sending ? t('publicForm.sending') : t('publicForm.submit')}
      </button>
    </form>
  );
}

function Confirmation({
  form,
  receipt,
  onAnother,
}: {
  form: PublicForm;
  receipt: Receipt;
  onAnother: () => void;
}) {
  const { t, formatDateTime } = useI18n();
  const [copied, setCopied] = useState(false);
  return (
    <section className="pf__card pf__success" data-testid="pf-success" aria-live="polite">
      <span className="pf__success-icon" aria-hidden="true">
        <Icon name="check" className="icon" />
      </span>
      <h1 className="pf__title">{t('publicForm.successTitle')}</h1>
      <p>{t('publicForm.successBody')}</p>
      <Place form={form} />
      <div className="pf__protocol">
        <span className="pf__protocol-label">{t('publicForm.protocol')}</span>
        <strong className="pf__protocol-value" data-testid="pf-protocol">
          {receipt.protocol}
        </strong>
        <span className="pf__help pf__help--small">
          {t('publicForm.sentAt', { date: formatDateTime(receipt.at) })}
        </span>
      </div>
      <p className="pf__help">{t('publicForm.protocolHint')}</p>
      <div className="pf__success-actions">
        <button
          type="button"
          className="pf__btn pf__btn--secondary"
          onClick={() => {
            navigator.clipboard?.writeText(receipt.protocol).then(
              () => setCopied(true),
              () => setCopied(false),
            );
          }}
        >
          <Icon name="copy" className="icon icon--sm" />
          {copied ? t('publicForm.copied') : t('publicForm.copyProtocol')}
        </button>
        <button type="button" className="pf__btn pf__btn--ghost" onClick={onAnother}>
          {t('publicForm.sendAnother')}
        </button>
      </div>
    </section>
  );
}
