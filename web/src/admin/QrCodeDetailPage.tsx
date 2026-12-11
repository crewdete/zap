import { useMemo, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { useI18n } from '../i18n/I18nProvider';
import { translate, type MessageKey } from '../i18n/translate';
import { getSupabase } from '../lib/supabase';
import { dbErrorKey } from '../lib/dbErrors';
import { unwrap, useLoad } from '../lib/useLoad';
import { downloadBlob, labelFilename, labelSvg, qrMatrix, qrUrl, svgToPng } from '../lib/qr';
import { Alert } from '../components/Alert';
import {
  LoadError,
  LoadingBlock,
  PageHeader,
  StatusBadge,
  TestDataNote,
  TextField,
} from '../components/AdminUi';
import { ConfirmDialog, Dialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import { loadQrEntries, type QrListEntry } from './qrData';
import { levelLabel } from '../lib/structure';
import { locationLabel } from '../lib/location';
import { isDesktopApp, PublicUrlError, qrBase } from '../lib/publicUrl';

interface DetailData {
  qr: QrListEntry | null;
  environmentLocation: string | null;
}

async function loadDetail(id: string): Promise<DetailData> {
  const all = await loadQrEntries();
  const qr = all.find((q) => q.id === id) ?? null;
  // Master QR Code (BR-114): belongs to the condominium, there is no environment to load.
  if (!qr || qr.master || !qr.environment_id) return { qr, environmentLocation: null };
  const env = await getSupabase()
    .from('environments')
    .select('location')
    .eq('id', qr.environment_id)
    .single<{ location: string | null }>();
  return { qr, environmentLocation: unwrap(env).location };
}

/**
 * One QR Code: printable label preview, public URL, download (PNG/SVG) and native share. Every
 * QR Code opens the same fixed form. Re-downloading always encodes the same permanent token.
 */
export function QrCodeDetailPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const { t, formatDateTime } = useI18n();
  const { state, reload } = useLoad(() => loadDetail(id), [id]);
  const [notice, setNotice] = useState<MessageKey | null>(
    (location.state as { created?: boolean } | null)?.created ? 'admin.qr.created' : null,
  );
  const [error, setError] = useState<MessageKey | null>(null);
  const [dialog, setDialog] = useState<'toggle' | 'label' | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');

  const qr = state.status === 'ready' ? state.data.qr : null;
  // QR generation is blocked unless a permanent public https base URL is configured.
  const base = useMemo(() => {
    try {
      return { ok: true as const, ...qrBase() };
    } catch (e) {
      return { ok: false as const, problem: e instanceof PublicUrlError ? e.problem : 'invalid' };
    }
  }, []);
  const url = useMemo(() => (qr && base.ok ? qrUrl(qr.public_token, base.url) : ''), [qr, base]);
  // The printable label is resident-facing: it uses the residents' default language (pt-BR).
  const svg = useMemo(() => {
    if (!qr || !base.ok || state.status !== 'ready') return '';
    return labelSvg(qrMatrix(url), {
      product: translate('pt-BR', 'admin.qr.product'),
      environment: qr.environmentName,
      // Master QR Code: the big line is the condominium's name; the second says what it is.
      condominium: qr.master ? translate('pt-BR', 'admin.qr.masterTag') : qr.condominiumName,
      detail:
        [
          qr.level &&
            levelLabel(
              (k, p) => translate('pt-BR', k, p),
              qr.level.kind,
              qr.level.number,
              qr.level.name,
            ),
          state.data.environmentLocation,
        ]
          .filter(Boolean)
          .join(' · ') || null,
      instruction: translate('pt-BR', 'admin.qr.labelInstruction'),
      testMarker: base.production ? null : translate('pt-BR', 'admin.qr.testMarker'),
      url,
    });
  }, [qr, state, url, base]);

  // Back to this condominium's QR Codes (second level), or to the condominium cards.
  const back = qr
    ? { to: `/admin/qr-codes/c/${qr.condominium_id}`, label: qr.condominiumName }
    : { to: '/admin/qr-codes', label: t('admin.qr.title') };
  if (state.status === 'loading') return <LoadingBlock />;
  if (state.status === 'error')
    return (
      <div className="page">
        <PageHeader title={t('admin.qr.title')} back={back} />
        <LoadError onRetry={reload} />
      </div>
    );
  if (!qr)
    return (
      <div className="page">
        <PageHeader title={t('admin.qr.notFound')} back={back} />
      </div>
    );

  const run = async (
    op: () => PromiseLike<{ error: { code?: string; message?: string } | null }>,
    ok: MessageKey,
  ) => {
    setBusy(true);
    setError(null);
    const { error: e } = await op();
    setBusy(false);
    if (e) {
      // 23505: re-activation refused, the environment already has another active QR Code.
      // (A Master QR Code is unique per condominium, so it never gets this.)
      setError(e.code === '23505' ? 'admin.qr.alreadyActive' : dbErrorKey(e));
      return false;
    }
    setDialog(null);
    setNotice(ok);
    reload();
    return true;
  };

  const download = async (kind: 'png' | 'svg') => {
    setError(null);
    try {
      const blob =
        kind === 'svg' ? new Blob([svg], { type: 'image/svg+xml' }) : await svgToPng(svg);
      downloadBlob(blob, labelFilename(qr.environmentName, qr.public_token, kind));
    } catch {
      setError('admin.qr.downloadFailed');
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setNotice('admin.qr.copied');
    } catch {
      setError('admin.qr.copyFailed');
    }
  };

  const share = async () => {
    setError(null);
    const title = `${qr.environmentName} — ${qr.condominiumName}`;
    try {
      const png = await svgToPng(svg);
      const file = new File([png], labelFilename(qr.environmentName, qr.public_token, 'png'), {
        type: 'image/png',
      });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ title, files: [file] });
        return;
      }
      if (typeof navigator.share === 'function') {
        await navigator.share({ title, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setNotice('admin.qr.shareFallback');
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return; // user closed the sheet
      setError('admin.qr.shareFailed');
    }
  };

  return (
    <div className="page">
      <PageHeader
        back={back}
        title={qr.environmentName}
        badge={<StatusBadge kind={qr.is_active ? 'active' : 'inactive'} />}
        subtitle={
          <>
            {qr.master ? (
              <span data-testid="qr-master-subtitle">{t('admin.qr.masterTag')}</span>
            ) : (
              <Link to={`/admin/condominiums/${qr.condominium_id}`}>{qr.condominiumName}</Link>
            )}
            {qr.label && ` · ${qr.label}`}
          </>
        }
        actions={
          <button
            type="button"
            className="btn btn--secondary"
            onClick={() => {
              setError(null);
              setReason('');
              setDialog('toggle');
            }}
            disabled={!qr.is_active && !qr.environmentActive}
          >
            {t(qr.is_active ? 'admin.common.deactivate' : 'admin.common.activate')}
          </button>
        }
      />
      <div className="stack">
        {notice && <Alert kind="success">{t(notice)}</Alert>}
        {error && !dialog && <Alert kind="error">{t(error)}</Alert>}
        {!qr.is_active && (
          <Alert kind="info">
            {t('admin.qr.inactiveNote', {
              date: qr.deactivated_at ? formatDateTime(qr.deactivated_at) : '—',
              reason: qr.deactivation_reason || '—',
            })}
          </Alert>
        )}

        {!base.ok && (
          <Alert kind="error">
            <span data-testid="qr-base-error">
              <strong>{t('admin.qr.baseUrl.title')}</strong>
              <br />
              {t(`admin.qr.baseUrl.${base.problem}`)}
            </span>
          </Alert>
        )}
        <div className="qr-layout">
          {base.ok && (
            <section className="card" aria-labelledby="label-title">
              <div className="card__head">
                <h2 id="label-title" className="card__title">
                  {t('admin.qr.labelPreview')}
                </h2>
              </div>
              <div
                className="qr-label"
                data-testid="qr-label"
                // Generated locally by labelSvg(): every text node is XML-escaped.
                dangerouslySetInnerHTML={{ __html: svg }}
              />
              <div className="qr-actions">
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => void download('png')}
                >
                  <Icon name="download" />
                  {t('admin.qr.downloadPng')}
                </button>
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={() => void download('svg')}
                >
                  <Icon name="download" />
                  {t('admin.qr.downloadSvg')}
                </button>
                <button
                  type="button"
                  className="btn btn--secondary btn--wide"
                  onClick={() => void share()}
                >
                  <Icon name="share" />
                  {t('admin.qr.share')}
                </button>
              </div>
            </section>
          )}
          <div className="stack">
            {base.ok && (
              <section className="card stack" aria-labelledby="url-title">
                <h2 id="url-title" className="section-title">
                  {t('admin.qr.publicUrl')}
                </h2>
                <div className="url-box">
                  <span className="mono" data-testid="qr-url">
                    {url}
                  </span>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t('admin.qr.copy')}
                    title={t('admin.qr.copy')}
                    onClick={() => void copy()}
                  >
                    <Icon name="copy" />
                  </button>
                </div>
                <p className="text-sm text-secondary">{t('admin.qr.permanentNote')}</p>
                <div>
                  <a
                    className="btn btn--secondary btn--sm"
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="qr-open-form"
                    onClick={(e) => {
                      // Windows app: the default browser, never the app window (1.4.0).
                      if (!isDesktopApp()) return;
                      e.preventDefault();
                      void import('../desktop/bridge').then(async (m) => {
                        if (!(await m.openPublicForm(url))) setError('admin.qr.openFormFailed');
                      });
                    }}
                  >
                    {t('admin.qr.openForm')}
                  </a>
                </div>
                {!base.production && (
                  <div>
                    <TestDataNote />
                  </div>
                )}
                <p className="text-sm muted">{t('admin.qr.urlNote')}</p>
              </section>
            )}

            <section className="card" aria-labelledby="info-title">
              <h2 id="info-title" className="card__title">
                {t('admin.qr.details')}
              </h2>
              <dl className="details">
                <div>
                  <dt>{t('admin.qr.identifier')}</dt>
                  <dd className="mono" data-testid="qr-token">
                    {qr.public_token}
                  </dd>
                </div>
                <div>
                  <dt>{t('admin.qr.condominium')}</dt>
                  <dd>
                    <Link to={`/admin/condominiums/${qr.condominium_id}`}>
                      {qr.condominiumName}
                    </Link>
                    {qr.master && !qr.environmentActive && <StatusBadge kind="inactive" />}
                  </dd>
                </div>
                {qr.master ? (
                  <div data-testid="qr-association">
                    <dt>{t('admin.qr.association')}</dt>
                    <dd>{t('admin.qr.associationCondominium')}</dd>
                  </div>
                ) : (
                  <>
                    <div data-testid="qr-association">
                      <dt>{t('admin.qr.environment')}</dt>
                      <dd>
                        {locationLabel(t, qr.level, qr.environmentName)}
                        {!qr.environmentActive && <StatusBadge kind="inactive" />}
                      </dd>
                    </div>
                    <div>
                      <dt>{t('admin.qr.level')}</dt>
                      <dd>
                        {qr.level ? (
                          levelLabel(t, qr.level.kind, qr.level.number, qr.level.name)
                        ) : (
                          <span className="muted">{t('location.levelRemoved')}</span>
                        )}
                      </dd>
                    </div>
                  </>
                )}
                <div>
                  <dt>{t('admin.qr.form')}</dt>
                  <dd>{t('admin.qr.fixedForm')}</dd>
                </div>
                <div>
                  <dt>{t('admin.qr.label')}</dt>
                  <dd>{qr.label || <span className="muted">{t('admin.common.none')}</span>}</dd>
                </div>
                <div>
                  <dt>{t('admin.qr.colCreated')}</dt>
                  <dd>{formatDateTime(qr.created_at)}</dd>
                </div>
              </dl>
              <div className="row qr-detail-actions">
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  onClick={() => {
                    setError(null);
                    setReason(qr.label ?? '');
                    setDialog('label');
                  }}
                >
                  {t('admin.qr.editLabel')}
                </button>
              </div>
            </section>
          </div>
        </div>
      </div>

      {dialog === 'toggle' && (
        <ConfirmDialog
          title={t(qr.is_active ? 'admin.qr.deactivateTitle' : 'admin.qr.activateTitle')}
          description={t(qr.is_active ? 'admin.qr.deactivateBody' : 'admin.qr.activateBody')}
          confirmLabel={t(qr.is_active ? 'admin.common.deactivate' : 'admin.common.activate')}
          danger={qr.is_active}
          busy={busy}
          error={error ? t(error) : null}
          onClose={() => setDialog(null)}
          onConfirm={() =>
            void run(
              () =>
                getSupabase()
                  .from('qr_codes')
                  .update(
                    qr.is_active
                      ? {
                          is_active: false,
                          deactivated_at: new Date().toISOString(),
                          deactivation_reason: reason.trim() || null,
                        }
                      : { is_active: true, deactivated_at: null, deactivation_reason: null },
                  )
                  .eq('id', qr.id),
              qr.is_active ? 'admin.qr.deactivated' : 'admin.qr.activated',
            )
          }
        >
          {qr.is_active && (
            <TextField
              id="qr-reason"
              label={t('admin.common.reason')}
              value={reason}
              onChange={setReason}
              multiline
              maxLength={500}
            />
          )}
        </ConfirmDialog>
      )}
      {dialog === 'label' && (
        <Dialog
          title={t('admin.qr.editLabel')}
          onClose={() => setDialog(null)}
          onSubmit={() =>
            void run(
              () =>
                getSupabase()
                  .from('qr_codes')
                  .update({ label: reason.trim() || null })
                  .eq('id', qr.id),
              'admin.common.saved',
            )
          }
          footer={
            <>
              <button type="button" className="btn btn--secondary" onClick={() => setDialog(null)}>
                {t('admin.common.cancel')}
              </button>
              <button type="submit" className="btn btn--primary" disabled={busy}>
                {busy ? t('admin.common.saving') : t('admin.common.save')}
              </button>
            </>
          }
        >
          {error && <Alert kind="error">{t(error)}</Alert>}
          <TextField
            id="qr-edit-label"
            label={t('admin.qr.label')}
            hint={t('admin.qr.labelHint')}
            value={reason}
            onChange={setReason}
            maxLength={120}
          />
        </Dialog>
      )}
    </div>
  );
}
