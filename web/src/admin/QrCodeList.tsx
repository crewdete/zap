import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { getSupabase } from '../lib/supabase';
import { dbErrorKey } from '../lib/dbErrors';
import { unwrap, useLoad } from '../lib/useLoad';
import { Alert } from '../components/Alert';
import { EmptyState, LoadError, LoadingBlock, StatusBadge, TextField } from '../components/AdminUi';
import { Dialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import { loadQrEntries } from './qrData';
import { byName, matches, type CondominiumRow } from './types';

type StatusFilter = 'active' | 'inactive' | 'all';

/**
 * QR Codes list: per condominium (detail tab) or across all condominiums (QR Codes page).
 * Shows condominium, environment, template and the pinned template version.
 */
export function QrCodeList({ condominium }: { condominium?: CondominiumRow }) {
  const { t, formatDateTime } = useI18n();
  const { state, reload } = useLoad(() => loadQrEntries(condominium?.id), [condominium?.id]);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<StatusFilter>('active');

  const rows = useMemo(() => {
    if (state.status !== 'ready') return [];
    return state.data.filter(
      (q) =>
        (status === 'all' || (status === 'active') === q.is_active) &&
        (!query ||
          matches(
            `${q.condominiumName} ${q.environmentName} ${q.templateName} ${q.label ?? ''} ${q.public_token}`,
            query,
          )),
    );
  }, [state, query, status]);

  const canCreate = !condominium || condominium.is_active;

  return (
    <section className="stack" aria-label={t('admin.qr.title')}>
      <div className="row row--between">
        {condominium ? (
          <div>
            <h2 className="section-title">{t('admin.qr.title')}</h2>
            <p className="text-secondary text-sm">{t('admin.qr.permanentShort')}</p>
          </div>
        ) : (
          <span />
        )}
        <button
          type="button"
          className="btn btn--primary"
          disabled={!canCreate}
          onClick={() => setCreating(true)}
        >
          <Icon name="qr" />
          {t('admin.qr.new')}
        </button>
      </div>

      {state.status === 'loading' && <LoadingBlock />}
      {state.status === 'error' && <LoadError onRetry={reload} />}
      {state.status === 'ready' && state.data.length === 0 && (
        <EmptyState icon="qr" title={t('admin.qr.empty')} body={t('admin.qr.emptyBody')} />
      )}
      {state.status === 'ready' && state.data.length > 0 && (
        <>
          <div className="toolbar">
            <input
              className="input"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('admin.qr.searchPlaceholder')}
              aria-label={t('admin.common.search')}
            />
            <select
              className="input"
              value={status}
              onChange={(e) => setStatus(e.target.value as StatusFilter)}
              aria-label={t('admin.common.filterStatus')}
            >
              <option value="active">{t('admin.common.onlyActive')}</option>
              <option value="inactive">{t('admin.common.onlyInactive')}</option>
              <option value="all">{t('admin.common.allStatuses')}</option>
            </select>
          </div>
          {rows.length === 0 ? (
            <p className="empty">{t('admin.common.noResults')}</p>
          ) : (
            <div className="table-wrap">
              <table className="table" data-testid="qr-table">
                <thead>
                  <tr>
                    <th>{t('admin.qr.colEnvironment')}</th>
                    {!condominium && <th>{t('admin.qr.colCondominium')}</th>}
                    <th>{t('admin.qr.colTemplate')}</th>
                    <th>{t('admin.qr.colCreated')}</th>
                    <th>{t('admin.common.status')}</th>
                    <th>
                      <span className="visually-hidden">{t('admin.common.actions')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((q) => (
                    <tr key={q.id} data-inactive={!q.is_active} data-token={q.public_token}>
                      <td className="table__cell--main">
                        <Link className="table__primary" to={`/admin/qr-codes/${q.id}`}>
                          {q.environmentName}
                        </Link>
                        <span className="table__sub">
                          {[q.label, q.public_token.slice(0, 8)].filter(Boolean).join(' · ')}
                        </span>
                      </td>
                      {!condominium && (
                        <td data-label={t('admin.qr.colCondominium')}>{q.condominiumName}</td>
                      )}
                      <td data-label={t('admin.qr.colTemplate')}>
                        <span>
                          {q.templateName}{' '}
                          <span className="muted">
                            {t('admin.templates.versionN', { n: q.versionNumber })}
                          </span>
                        </span>
                        {q.versionNumber !== q.currentVersionNumber && (
                          <>
                            {' '}
                            <StatusBadge kind="outdated" />
                          </>
                        )}
                      </td>
                      <td data-label={t('admin.qr.colCreated')}>{formatDateTime(q.created_at)}</td>
                      <td data-label={t('admin.common.status')}>
                        <StatusBadge kind={q.is_active ? 'active' : 'inactive'} />
                      </td>
                      <td className="table__actions">
                        <Link className="btn btn--secondary btn--sm" to={`/admin/qr-codes/${q.id}`}>
                          {t('admin.qr.open')}
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {creating && (
        <CreateQrDialog condominiumId={condominium?.id} onClose={() => setCreating(false)} />
      )}
    </section>
  );
}

interface CreateOptions {
  condominiums: { id: string; name: string }[];
  environments: { id: string; name: string; condominium_id: string }[];
  templates: { id: string; name: string }[];
  links: { template_id: string; environment_id: string }[];
}

async function loadCreateOptions(): Promise<CreateOptions> {
  const sb = getSupabase();
  const [c, e, t, l] = await Promise.all([
    sb.from('condominiums').select('id, name').eq('is_active', true),
    sb
      .from('environments')
      .select('id, name, condominium_id')
      .eq('is_active', true)
      .order('sort_order')
      .order('name'),
    sb.from('qr_templates').select('id, name').eq('is_active', true),
    sb.from('qr_template_environments').select('template_id, environment_id'),
  ]);
  return {
    condominiums: unwrap(c).sort(byName),
    environments: unwrap(e),
    templates: unwrap(t).sort(byName),
    links: unwrap(l),
  };
}

/** Generates a new permanent QR Code. Only active environments and linked, active templates. */
function CreateQrDialog({
  condominiumId,
  onClose,
}: {
  condominiumId?: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { state, reload } = useLoad(loadCreateOptions, []);
  const [condo, setCondo] = useState(condominiumId ?? '');
  const [envId, setEnvId] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [label, setLabel] = useState('');
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);

  const data = state.status === 'ready' ? state.data : null;
  const envs = data?.environments.filter((e) => e.condominium_id === condo) ?? [];
  const linked = new Set(
    data?.links.filter((l) => l.environment_id === envId).map((l) => l.template_id) ?? [],
  );
  const templates = data?.templates.filter((tp) => linked.has(tp.id)) ?? [];

  const submit = async () => {
    if (!envId || !templateId) {
      setError('admin.qr.selectAll');
      return;
    }
    if (label.trim().length > 120) {
      setError('admin.validation.tooLong');
      return;
    }
    setBusy(true);
    setError(null);
    const { data: row, error: e } = await getSupabase()
      .from('qr_codes')
      .insert({ environment_id: envId, template_id: templateId, label: label.trim() || null })
      .select('id')
      .single<{ id: string }>();
    setBusy(false);
    if (e) setError(dbErrorKey(e));
    else navigate(`/admin/qr-codes/${row.id}`, { state: { created: true } });
  };

  return (
    <Dialog
      title={t('admin.qr.createTitle')}
      description={t('admin.qr.createBody')}
      onClose={onClose}
      onSubmit={() => void submit()}
      testId="create-qr-dialog"
      footer={
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>
            {t('admin.common.cancel')}
          </button>
          <button type="submit" className="btn btn--primary" disabled={busy || !data}>
            {busy ? t('admin.common.saving') : t('admin.qr.generate')}
          </button>
        </>
      }
    >
      {state.status === 'loading' && <LoadingBlock />}
      {state.status === 'error' && <LoadError onRetry={reload} />}
      {error && <Alert kind="error">{t(error)}</Alert>}
      {data && (
        <>
          {!condominiumId && (
            <div className="field">
              <label className="field__label" htmlFor="qr-condominium">
                {t('admin.qr.condominium')}
              </label>
              <select
                id="qr-condominium"
                className="input"
                value={condo}
                onChange={(e) => {
                  setCondo(e.target.value);
                  setEnvId('');
                  setTemplateId('');
                }}
              >
                <option value="">{t('admin.common.select')}</option>
                {data.condominiums.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="field">
            <label className="field__label" htmlFor="qr-environment">
              {t('admin.qr.environment')}
            </label>
            <select
              id="qr-environment"
              className="input"
              value={envId}
              disabled={!condo}
              onChange={(e) => {
                setEnvId(e.target.value);
                setTemplateId('');
              }}
            >
              <option value="">{t('admin.common.select')}</option>
              {envs.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
            {condo && envs.length === 0 && (
              <span className="field__hint">{t('admin.qr.noEnvironments')}</span>
            )}
          </div>
          <div className="field">
            <label className="field__label" htmlFor="qr-template">
              {t('admin.qr.template')}
            </label>
            <select
              id="qr-template"
              className="input"
              value={templateId}
              disabled={!envId}
              onChange={(e) => setTemplateId(e.target.value)}
            >
              <option value="">{t('admin.common.select')}</option>
              {templates.map((tp) => (
                <option key={tp.id} value={tp.id}>
                  {tp.name}
                </option>
              ))}
            </select>
            {envId && templates.length === 0 && (
              <span className="field__hint">{t('admin.qr.noTemplates')}</span>
            )}
          </div>
          <TextField
            id="qr-label"
            label={t('admin.qr.label')}
            hint={t('admin.qr.labelHint')}
            value={label}
            onChange={setLabel}
            maxLength={120}
          />
        </>
      )}
    </Dialog>
  );
}
