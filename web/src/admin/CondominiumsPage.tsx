import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { getSupabase } from '../lib/supabase';
import { dbErrorKey } from '../lib/dbErrors';
import { unwrap, useLoad } from '../lib/useLoad';
import { Alert } from '../components/Alert';
import {
  EmptyState,
  LoadError,
  LoadingBlock,
  PageHeader,
  StatusBadge,
  TextField,
} from '../components/AdminUi';
import { Dialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import { byName, matches, type CondominiumRow } from './types';

type StatusFilter = 'active' | 'inactive' | 'all';

interface ListData {
  condominiums: CondominiumRow[];
  environments: Map<string, number>;
  qrCodes: Map<string, number>;
}

function countBy(rows: { condominium_id: string }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rows) m.set(r.condominium_id, (m.get(r.condominium_id) ?? 0) + 1);
  return m;
}

async function loadList(): Promise<ListData> {
  const sb = getSupabase();
  const [c, e, q] = await Promise.all([
    sb.from('condominiums').select('id, name, address, is_active, archived_at, created_at'),
    sb.from('environments').select('condominium_id').eq('is_active', true),
    sb.from('qr_codes').select('condominium_id').eq('is_active', true),
  ]);
  return {
    condominiums: unwrap(c).sort(byName),
    environments: countBy(unwrap(e)),
    qrCodes: countBy(unwrap(q)),
  };
}

/** ADM: every condominium (active and inactive). RLS returns all rows to administrators only. */
export function CondominiumsPage() {
  const { t, formatNumber } = useI18n();
  const { state, reload } = useLoad(loadList, []);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<StatusFilter>('active');
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const rows = useMemo(() => {
    if (state.status !== 'ready') return [];
    return state.data.condominiums.filter(
      (c) =>
        (status === 'all' || (status === 'active') === c.is_active) &&
        (!query || matches(`${c.name} ${c.address ?? ''}`, query)),
    );
  }, [state, query, status]);

  return (
    <div className="page">
      <PageHeader
        title={t('admin.condominiums.title')}
        subtitle={t('admin.condominiums.subtitle')}
        actions={
          <button type="button" className="btn btn--primary" onClick={() => setCreating(true)}>
            <Icon name="plus" />
            {t('admin.condominiums.new')}
          </button>
        }
      />
      {notice && <Alert kind="success">{notice}</Alert>}

      {state.status === 'loading' && <LoadingBlock />}
      {state.status === 'error' && <LoadError onRetry={reload} />}
      {state.status === 'ready' && state.data.condominiums.length === 0 && (
        <EmptyState
          icon="building"
          title={t('admin.condominiums.empty')}
          body={t('admin.condominiums.emptyBody')}
          action={
            <button type="button" className="btn btn--primary" onClick={() => setCreating(true)}>
              {t('admin.condominiums.new')}
            </button>
          }
        />
      )}
      {state.status === 'ready' && state.data.condominiums.length > 0 && (
        <>
          <div className="toolbar">
            <input
              className="input"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('admin.condominiums.searchPlaceholder')}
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
              <table className="table" data-testid="condominium-table">
                <thead>
                  <tr>
                    <th>{t('admin.condominiums.colName')}</th>
                    <th>{t('admin.condominiums.colEnvironments')}</th>
                    <th>{t('admin.condominiums.colQrCodes')}</th>
                    <th>{t('admin.common.status')}</th>
                    <th>
                      <span className="visually-hidden">{t('admin.common.actions')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => (
                    <tr key={c.id} data-inactive={!c.is_active}>
                      <td className="table__cell--main">
                        <Link className="table__primary" to={`/admin/condominiums/${c.id}`}>
                          {c.name}
                        </Link>
                        {c.address && <span className="table__sub">{c.address}</span>}
                      </td>
                      <td data-label={t('admin.condominiums.colEnvironments')}>
                        {formatNumber(state.data.environments.get(c.id) ?? 0)}
                      </td>
                      <td data-label={t('admin.condominiums.colQrCodes')}>
                        {formatNumber(state.data.qrCodes.get(c.id) ?? 0)}
                      </td>
                      <td data-label={t('admin.common.status')}>
                        <StatusBadge kind={c.is_active ? 'active' : 'inactive'} />
                      </td>
                      <td className="table__actions">
                        <Link
                          className="btn btn--secondary btn--sm"
                          to={`/admin/condominiums/${c.id}`}
                        >
                          {t('admin.common.manage')}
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
        <CondominiumDialog
          onClose={() => setCreating(false)}
          onSaved={(name) => {
            setCreating(false);
            setNotice(t('admin.condominiums.created', { name }));
            reload();
          }}
        />
      )}
    </div>
  );
}

/** Create (no `condominium`) or edit name/address. Duplicates are refused by a unique index. */
export function CondominiumDialog({
  condominium,
  onClose,
  onSaved,
}: {
  condominium?: CondominiumRow;
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(condominium?.name ?? '');
  const [address, setAddress] = useState(condominium?.address ?? '');
  const [errors, setErrors] = useState<{ name?: MessageKey; address?: MessageKey }>({});
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const n = name.trim();
    const a = address.trim();
    const v: typeof errors = {};
    if (!n) v.name = 'admin.validation.required';
    else if (n.length > 200) v.name = 'admin.validation.tooLong';
    if (a.length > 500) v.address = 'admin.validation.tooLong';
    setErrors(v);
    if (Object.keys(v).length) return;
    setBusy(true);
    setError(null);
    const sb = getSupabase();
    const values = { name: n, address: a || null };
    const { error: e } = condominium
      ? await sb.from('condominiums').update(values).eq('id', condominium.id)
      : await sb.from('condominiums').insert(values);
    setBusy(false);
    if (e) setError(e.code === '23505' ? 'admin.condominiums.duplicate' : dbErrorKey(e));
    else onSaved(n);
  };

  return (
    <Dialog
      title={t(condominium ? 'admin.condominiums.editTitle' : 'admin.condominiums.createTitle')}
      onClose={onClose}
      onSubmit={() => void submit()}
      testId="condominium-dialog"
      footer={
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>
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
        id="condominium-name"
        label={t('admin.condominiums.name')}
        value={name}
        onChange={setName}
        required
        maxLength={200}
        error={errors.name ? t(errors.name) : null}
      />
      <TextField
        id="condominium-address"
        label={t('admin.condominiums.address')}
        value={address}
        onChange={setAddress}
        maxLength={500}
        hint={t('admin.condominiums.addressHint')}
        error={errors.address ? t(errors.address) : null}
      />
    </Dialog>
  );
}
