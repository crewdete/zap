import { Link } from 'react-router';
import { useI18n } from '../i18n/I18nProvider';
import { getSupabase } from '../lib/supabase';
import { unwrap, useLoad } from '../lib/useLoad';
import {
  EmptyState,
  LoadError,
  LoadingBlock,
  PageHeader,
  StatusBadge,
} from '../components/AdminUi';
import { Icon } from '../components/Icon';
import { byName, type TemplateRow } from './types';

interface ListRow extends TemplateRow {
  version: number;
  environments: number;
  qrCodes: number;
}

async function loadTemplates(): Promise<ListRow[]> {
  const sb = getSupabase();
  const [t, v, l, q] = await Promise.all([
    sb
      .from('qr_templates')
      .select('id, name, description, is_active, current_version_id, created_at, updated_at'),
    sb.from('qr_template_versions').select('id, version_number'),
    sb.from('qr_template_environments').select('template_id'),
    sb.from('qr_codes').select('template_id'),
  ]);
  const version = new Map(
    unwrap(v).map((r: { id: string; version_number: number }) => [r.id, r.version_number]),
  );
  const count = (rows: { template_id: string }[]) => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(r.template_id, (m.get(r.template_id) ?? 0) + 1);
    return m;
  };
  const envs = count(unwrap(l));
  const qrs = count(unwrap(q));
  return (unwrap(t) as TemplateRow[]).sort(byName).map((tp) => ({
    ...tp,
    version: version.get(tp.current_version_id) ?? 0,
    environments: envs.get(tp.id) ?? 0,
    qrCodes: qrs.get(tp.id) ?? 0,
  }));
}

/** Reusable QR form templates (ADM). The four categories are fixed and not part of a template. */
export function TemplatesPage() {
  const { t, formatNumber, formatDateTime } = useI18n();
  const { state, reload } = useLoad(loadTemplates, []);

  return (
    <div className="page">
      <PageHeader
        title={t('admin.templates.title')}
        subtitle={t('admin.templates.subtitle')}
        actions={
          <Link className="btn btn--primary" to="/admin/templates/new">
            <Icon name="plus" />
            {t('admin.templates.new')}
          </Link>
        }
      />
      {state.status === 'loading' && <LoadingBlock />}
      {state.status === 'error' && <LoadError onRetry={reload} />}
      {state.status === 'ready' && state.data.length === 0 && (
        <EmptyState
          icon="file"
          title={t('admin.templates.empty')}
          body={t('admin.templates.emptyBody')}
          action={
            <Link className="btn btn--primary" to="/admin/templates/new">
              {t('admin.templates.new')}
            </Link>
          }
        />
      )}
      {state.status === 'ready' && state.data.length > 0 && (
        <div className="table-wrap">
          <table className="table" data-testid="template-table">
            <thead>
              <tr>
                <th>{t('admin.templates.colName')}</th>
                <th>{t('admin.templates.colVersion')}</th>
                <th>{t('admin.templates.colEnvironments')}</th>
                <th>{t('admin.templates.colQrCodes')}</th>
                <th>{t('admin.templates.colUpdated')}</th>
                <th>{t('admin.common.status')}</th>
              </tr>
            </thead>
            <tbody>
              {state.data.map((tp) => (
                <tr key={tp.id} data-inactive={!tp.is_active}>
                  <td className="table__cell--main">
                    <Link className="table__primary" to={`/admin/templates/${tp.id}`}>
                      {tp.name}
                    </Link>
                    {tp.description && <span className="table__sub">{tp.description}</span>}
                  </td>
                  <td data-label={t('admin.templates.colVersion')}>
                    {t('admin.templates.versionN', { n: tp.version })}
                  </td>
                  <td data-label={t('admin.templates.colEnvironments')}>
                    {formatNumber(tp.environments)}
                  </td>
                  <td data-label={t('admin.templates.colQrCodes')}>{formatNumber(tp.qrCodes)}</td>
                  <td data-label={t('admin.templates.colUpdated')}>
                    {formatDateTime(tp.updated_at)}
                  </td>
                  <td data-label={t('admin.common.status')}>
                    <StatusBadge kind={tp.is_active ? 'active' : 'inactive'} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
