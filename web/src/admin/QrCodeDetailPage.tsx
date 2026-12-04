import { useMemo, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { useI18n } from '../i18n/I18nProvider';
import { translate, type MessageKey } from '../i18n/translate';
import { getSupabase } from '../lib/supabase';
import { dbErrorKey } from '../lib/dbErrors';
import { unwrap, useLoad } from '../lib/useLoad';
import {
  downloadBlob,
  labelFilename,
  labelSvg,
  publicFormBaseUrl,
  qrMatrix,
  qrUrl,
  svgToPng,
} from '../lib/qr';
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

interface DetailData {
  qr: QrListEntry | null;
  environmentLocation: string | null;
  linkedTemplates: { id: string; name: string }[];
}

async function loadDetail(id: string): Promise<DetailData> {
  const sb = getSupabase();
  const all = await loadQrEntries();
  const qr = all.find((q) => q.id === id) ?? null;
  if (!qr) return { qr: null, environmentLocation: null, linkedTemplates: [] };
  const [env, links, templates] = await Promise.all([
    sb
      .from('environments')
      .select('location')
      .eq('id', qr.environment_id)
      .single<{ location: string | null }>(),
    sb
      .from('qr_template_environments')
      .select('template_id')
      .eq('environment_id', qr.environment_id),
    sb.from('qr_templates').select('id, name').eq('is_active', true),
  ]);
  const linked = new Set(unwrap(links).map((l: { template_id: string }) => l.template_id));
  return {
    qr,
    environmentLocation: unwrap(env).location,
    linkedTemplates: unwrap(templates).filter((tp: { id: string }) => linked.has(tp.id)),
  };
}

/**
 * One QR Code: printable label preview, public URL, download (PNG/SVG), native share, and
 * the template it uses. Re-downloading always encodes the same permanent token.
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
  const [dialog, setDialog] = useState<'toggle' | 'template' | 'label' | 'update' | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');

  const qr = state.status === 'ready' ? state.data.qr : null;
  const url = useMemo(() => (qr ? qrUrl(qr.public_token, publicFormBaseUrl()) : ''), [qr]);
  // The printable label is resident-facing: it uses the residents' default language (pt-BR).
  const svg = useMemo(() => {
    if (!qr || state.status !== 'ready') return '';
    return labelSvg(qrMatrix(url), {
      product: translate('pt-BR', 'admin.qr.product'),
      environment: qr.environmentName,
      condominium: qr.condominiumName,
      detail: state.data.environmentLocation,
      instruction: translate('pt-BR', 'admin.qr.labelInstruction'),
      testMarker: translate('pt-BR', 'admin.qr.testMarker'),
      url,
    });
  }, [qr, state, url]);

  const back = { to: '/admin/qr-codes', label: t('admin.qr.title') };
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

  const outdated = qr.versionNumber !== qr.currentVersionNumber;

  const run = async (
    op: () => PromiseLike<{ error: { code?: string; message?: string } | null }>,
    ok: MessageKey,
  ) => {
    setBusy(true);
    setError(null);
    const { error: e } = await op();
    setBusy(false);
    if (e) {
      setError(dbErrorKey(e));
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
            <Link to={`/admin/condominiums/${qr.condominium_id}`}>{qr.condominiumName}</Link>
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

        <div className="qr-layout">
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

          <div className="stack">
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
                <TestDataNote />
              </div>
              <p className="text-sm muted">{t('admin.qr.urlNote')}</p>
            </section>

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
                  <dd>{qr.condominiumName}</dd>
                </div>
                <div>
                  <dt>{t('admin.qr.environment')}</dt>
                  <dd>
                    {qr.environmentName}
                    {!qr.environmentActive && <StatusBadge kind="inactive" />}
                  </dd>
                </div>
                <div>
                  <dt>{t('admin.qr.template')}</dt>
                  <dd>
                    <Link to={`/admin/templates/${qr.template_id}`}>{qr.templateName}</Link>
                    <span className="badge" data-testid="qr-version">
                      {t('admin.templates.versionN', { n: qr.versionNumber })}
                    </span>
                    {outdated && <StatusBadge kind="outdated" />}
                  </dd>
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
                {outdated && (
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => {
                      setError(null);
                      setDialog('update');
                    }}
                  >
                    {t('admin.qr.updateVersion', { n: qr.currentVersionNumber })}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  onClick={() => {
                    setError(null);
                    setDialog('template');
                  }}
                >
                  {t('admin.qr.changeTemplate')}
                </button>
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
      {dialog === 'update' && (
        <ConfirmDialog
          title={t('admin.qr.updateVersionTitle')}
          description={t('admin.qr.updateVersionBody', {
            from: qr.versionNumber,
            to: qr.currentVersionNumber,
          })}
          confirmLabel={t('admin.qr.updateVersionConfirm')}
          busy={busy}
          error={error ? t(error) : null}
          onClose={() => setDialog(null)}
          onConfirm={() =>
            void run(
              () =>
                getSupabase().rpc('admin_set_qr_code_template', {
                  p_qr_code_id: qr.id,
                  p_template_id: qr.template_id,
                }),
              'admin.qr.versionUpdated',
            )
          }
        />
      )}
      {dialog === 'template' && (
        <ChangeTemplateDialog
          qr={qr}
          templates={state.data.linkedTemplates}
          busy={busy}
          error={error}
          onClose={() => setDialog(null)}
          onConfirm={(templateId) =>
            void run(
              () =>
                getSupabase().rpc('admin_set_qr_code_template', {
                  p_qr_code_id: qr.id,
                  p_template_id: templateId,
                }),
              'admin.qr.templateChanged',
            )
          }
        />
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

function ChangeTemplateDialog({
  qr,
  templates,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  qr: QrListEntry;
  templates: { id: string; name: string }[];
  busy: boolean;
  error: MessageKey | null;
  onClose: () => void;
  onConfirm: (templateId: string) => void;
}) {
  const { t } = useI18n();
  const others = templates.filter((tp) => tp.id !== qr.template_id);
  const [selected, setSelected] = useState(others[0]?.id ?? '');
  return (
    <ConfirmDialog
      title={t('admin.qr.changeTemplate')}
      description={t('admin.qr.changeTemplateBody')}
      confirmLabel={t('admin.qr.changeTemplateConfirm')}
      busy={busy}
      confirmDisabled={!selected}
      error={error ? t(error) : null}
      onClose={onClose}
      onConfirm={() => selected && onConfirm(selected)}
    >
      {others.length === 0 ? (
        <p className="empty">{t('admin.qr.noOtherTemplates')}</p>
      ) : (
        <fieldset className="fieldset">
          <legend>{t('admin.qr.template')}</legend>
          {others.map((tp) => (
            <label key={tp.id} className="choice">
              <input
                type="radio"
                name="qr-template"
                checked={selected === tp.id}
                onChange={() => setSelected(tp.id)}
              />
              <span className="choice__text">
                <span className="choice__title">{tp.name}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
    </ConfirmDialog>
  );
}
