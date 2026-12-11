import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { getSupabase } from '../lib/supabase';
import { dbErrorKey } from '../lib/dbErrors';
import { unwrap, useLoad } from '../lib/useLoad';
import { Alert } from '../components/Alert';
import { EmptyState, LoadError, LoadingBlock, StatusBadge, TextField } from '../components/AdminUi';
import { levelDisplayRank, levelLabel } from '../lib/structure';
import type { LevelInfo } from './qrData';
import { locationLabel } from '../lib/location';
import { Dialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import { groupQrEntries, loadQrEntries, type QrGroup } from './qrData';
import { byName, matches, type CondominiumRow } from './types';

type StatusFilter = 'active' | 'inactive' | 'all';

/**
 * QR Codes list: per condominium (detail tab) or across all condominiums (QR Codes page).
 * Grouped under each QR Code's structural parent level, collapsible, with the number of QR
 * Codes per group; search and status filters apply inside every group. Every QR Code opens
 * the same fixed form.
 */
export function QrCodeList({
  condominium,
  hideHeading = false,
}: {
  condominium?: CondominiumRow;
  /** The page header already names the section (QR Codes › condominium page). */
  hideHeading?: boolean;
}) {
  const { t, formatDateTime, formatNumber } = useI18n();
  const { state, reload } = useLoad(() => loadQrEntries(condominium?.id), [condominium?.id]);
  const [creating, setCreating] = useState(false);
  const [batch, setBatch] = useState(false);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<StatusFilter>('active');
  // Folders start collapsed each time the section opens; the administrator expands them.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  const groups = useMemo(() => {
    if (state.status !== 'ready') return [];
    const rows = state.data.filter(
      (q) =>
        (status === 'all' || (status === 'active') === q.is_active) &&
        (!query ||
          matches(
            `${q.condominiumName} ${q.environmentName} ${q.level ? levelLabel(t, q.level.kind, q.level.number, q.level.name) : ''} ${q.label ?? ''} ${q.public_token}`,
            query,
          )),
    );
    return groupQrEntries(rows);
  }, [state, query, status, t]);

  const canCreate = !condominium || condominium.is_active;
  const allOpen = groups.length > 0 && groups.every((g) => expanded.has(g.key));
  const toggleGroup = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const groupTitle = (g: QrGroup) => {
    // Master QR Code (BR-114): the condominium itself, named after it.
    if (g.master) return g.condominiumName;
    const level = g.level
      ? levelLabel(t, g.level.kind, g.level.number, g.level.name)
      : t('location.levelRemoved');
    return condominium ? level : `${g.condominiumName} · ${level}`;
  };

  return (
    <section className="stack" aria-label={t('admin.qr.title')}>
      <div className="row row--between">
        {condominium && !hideHeading ? (
          <div>
            <h2 className="section-title">{t('admin.qr.title')}</h2>
            <p className="text-secondary text-sm">{t('admin.qr.permanentShort')}</p>
          </div>
        ) : (
          <span />
        )}
        <span className="row">
          <button
            type="button"
            className="btn btn--secondary"
            disabled={!canCreate}
            onClick={() => setBatch(true)}
            data-testid="qr-batch-open"
          >
            <Icon name="qr" />
            {t('admin.qr.batchNew')}
          </button>
          <button
            type="button"
            className="btn btn--primary"
            disabled={!canCreate}
            onClick={() => setCreating(true)}
          >
            <Icon name="qr" />
            {t('admin.qr.new')}
          </button>
        </span>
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
            {groups.length > 1 && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setExpanded(allOpen ? new Set() : new Set(groups.map((g) => g.key)))}
                data-testid="qr-toggle-all"
              >
                {t(allOpen ? 'admin.qr.collapseAll' : 'admin.qr.expandAll')}
              </button>
            )}
          </div>
          {groups.length === 0 ? (
            <p className="empty">{t('admin.common.noResults')}</p>
          ) : (
            <div className="qr-groups" data-testid="qr-table">
              {groups.map((g) => {
                const open = expanded.has(g.key);
                const title = groupTitle(g);
                return (
                  <section
                    key={g.key}
                    className="qr-group"
                    data-testid="qr-group"
                    data-group={title}
                    data-master={g.master || undefined}
                    data-open={open}
                  >
                    <h3 className="qr-group__title">
                      <button
                        type="button"
                        className="qr-group__toggle"
                        aria-expanded={open}
                        aria-controls={`qr-group-${g.key}`}
                        onClick={() => toggleGroup(g.key)}
                        data-testid="qr-group-toggle"
                      >
                        <Icon
                          name={open ? 'chevronDown' : 'chevronRight'}
                          className="icon icon--sm"
                        />
                        <span className={g.level || g.master ? undefined : 'muted'}>{title}</span>
                        {g.master && (
                          <span className="text-secondary text-sm" data-testid="qr-group-master">
                            {t('admin.qr.masterTag')}
                          </span>
                        )}
                        <span className="qr-group__count" data-testid="qr-group-count">
                          {t('admin.qr.groupCount', { count: formatNumber(g.items.length) })}
                        </span>
                      </button>
                    </h3>
                    {open && (
                      <div className="table-wrap" id={`qr-group-${g.key}`}>
                        <table className="table">
                          <thead>
                            <tr>
                              <th>{t('admin.qr.colEnvironment')}</th>
                              <th>{t('admin.qr.colCreated')}</th>
                              <th>{t('admin.common.status')}</th>
                              <th>
                                <span className="visually-hidden">{t('admin.common.actions')}</span>
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {g.items.map((q) => (
                              <tr
                                key={q.id}
                                data-inactive={!q.is_active}
                                data-token={q.public_token}
                                data-master={q.master || undefined}
                              >
                                <td className="table__cell--main">
                                  <Link className="table__primary" to={`/admin/qr-codes/${q.id}`}>
                                    {q.master
                                      ? q.condominiumName
                                      : locationLabel(t, q.level, q.environmentName)}
                                  </Link>
                                  <span className="table__sub">
                                    {[
                                      q.master ? t('admin.qr.masterTag') : null,
                                      q.label,
                                      q.public_token.slice(0, 8),
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </span>
                                </td>
                                <td data-label={t('admin.qr.colCreated')}>
                                  {formatDateTime(q.created_at)}
                                </td>
                                <td data-label={t('admin.common.status')}>
                                  <StatusBadge kind={q.is_active ? 'active' : 'inactive'} />
                                </td>
                                <td className="table__actions">
                                  <Link
                                    className="btn btn--secondary btn--sm"
                                    to={`/admin/qr-codes/${q.id}`}
                                  >
                                    {t('admin.qr.open')}
                                  </Link>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </>
      )}

      {creating && (
        <CreateQrDialog condominiumId={condominium?.id} onClose={() => setCreating(false)} />
      )}
      {batch && (
        <BatchQrDialog
          condominiumId={condominium?.id}
          onClose={() => setBatch(false)}
          onGenerated={reload}
        />
      )}
    </section>
  );
}

interface OptionEnvironment {
  id: string;
  name: string;
  condominium_id: string;
  level_id: string;
  level: LevelInfo | null;
  rank: number;
  /** The environment already has an active QR Code. */
  hasActiveQr: boolean;
}

interface CreateOptions {
  condominiums: { id: string; name: string }[];
  /** Active environments in structure order (per condominium layout). */
  environments: OptionEnvironment[];
}

async function loadCreateOptions(): Promise<CreateOptions> {
  const sb = getSupabase();
  const [c, e, l, q] = await Promise.all([
    sb.from('condominiums').select('id, name, structure_layout').eq('is_active', true),
    sb
      .from('environments')
      .select('id, name, condominium_id, level_id')
      .eq('is_active', true)
      .order('sort_order')
      .order('name'),
    sb
      .from('condominium_level_labels')
      .select('id, condominium_id, kind, number, name, position, sort_order'),
    sb.from('qr_codes').select('environment_id').eq('is_active', true),
  ]);
  const condos = unwrap(c) as { id: string; name: string; structure_layout: string[] | null }[];
  const layout = new Map(condos.map((x) => [x.id, x.structure_layout]));
  const levels = new Map(
    (
      unwrap(l) as (LevelInfo & {
        id: string;
        condominium_id: string;
        position: number | null;
        sort_order: number | null;
      })[]
    ).map((x) => [x.id, { info: x, rank: levelDisplayRank(x, layout.get(x.condominium_id)) }]),
  );
  const withQr = new Set((unwrap(q) as { environment_id: string }[]).map((x) => x.environment_id));
  // In structure order, each labelled with its parent (two HALLs never look alike).
  const environments = (
    unwrap(e) as { id: string; name: string; condominium_id: string; level_id: string }[]
  )
    .map((env) => {
      const lv = levels.get(env.level_id);
      return {
        ...env,
        level: lv ? { kind: lv.info.kind, number: lv.info.number, name: lv.info.name } : null,
        rank: lv?.rank ?? Number.MAX_SAFE_INTEGER,
        hasActiveQr: withQr.has(env.id),
      };
    })
    .sort((a, b) => a.rank - b.rank);
  return {
    condominiums: condos.map(({ id, name }) => ({ id, name })).sort(byName),
    environments,
  };
}

/** Generates a new permanent QR Code for an active environment. It opens the fixed form. */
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
  const [label, setLabel] = useState('');
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);

  const data = state.status === 'ready' ? state.data : null;
  const envs = data?.environments.filter((e) => e.condominium_id === condo) ?? [];

  const submit = async () => {
    if (!envId) {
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
      .insert({ environment_id: envId, label: label.trim() || null })
      .select('id')
      .single<{ id: string }>();
    setBusy(false);
    // 23505: the environment already has an active QR Code (one per environment, enforced by
    // the database); the existing code is left unchanged.
    if (e) setError(e.code === '23505' ? 'admin.qr.alreadyActive' : dbErrorKey(e));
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
              onChange={(e) => setEnvId(e.target.value)}
            >
              <option value="">{t('admin.common.select')}</option>
              {envs.map((e) => (
                <option key={e.id} value={e.id} disabled={e.hasActiveQr}>
                  {e.hasActiveQr
                    ? `${locationLabel(t, e.level, e.name)} (${t('admin.qr.hasActiveQr')})`
                    : locationLabel(t, e.level, e.name)}
                </option>
              ))}
            </select>
            {condo && envs.length === 0 && (
              <span className="field__hint">{t('admin.qr.noEnvironments')}</span>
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

type BatchStatus = 'created' | 'existing' | 'failed';
interface BatchResult {
  environment_id: string;
  status: BatchStatus;
  qr_code_id: string | null;
  error_code: string | null;
}

const RESULT_KEY: Record<BatchStatus, MessageKey> = {
  created: 'admin.qr.resultCreated',
  existing: 'admin.qr.resultExisting',
  failed: 'admin.qr.resultFailed',
};

/**
 * Batch generation: a checklist of the condominium's active environments grouped by level,
 * with "Selecionar todos" / "Limpar seleção". Environments that already have an active QR
 * Code are marked and cannot be selected. One database call (admin_generate_qr_codes)
 * generates everything and reports each environment's result (generated / already had one /
 * failed); the database also skips any environment that got a QR Code meanwhile, so a code is
 * never duplicated. Tokens, condominium and permanent URL follow the same rules as one by one.
 */
function BatchQrDialog({
  condominiumId,
  onClose,
  onGenerated,
}: {
  condominiumId?: string;
  onClose: () => void;
  onGenerated: () => void;
}) {
  const { t, formatNumber } = useI18n();
  const { state, reload } = useLoad(loadCreateOptions, []);
  const [condo, setCondo] = useState(condominiumId ?? '');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<BatchResult[] | null>(null);

  const data = state.status === 'ready' ? state.data : null;
  const envs = useMemo(
    () => data?.environments.filter((e) => e.condominium_id === condo) ?? [],
    [data, condo],
  );
  const eligible = envs.filter((e) => !e.hasActiveQr);
  const envById = new Map(envs.map((e) => [e.id, e]));
  const groups = useMemo(() => {
    const out: { levelId: string; level: LevelInfo | null; items: OptionEnvironment[] }[] = [];
    for (const e of envs) {
      const last = out.at(-1);
      if (last && last.levelId === e.level_id) last.items.push(e);
      else out.push({ levelId: e.level_id, level: e.level, items: [e] });
    }
    return out;
  }, [envs]);

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const generate = async (ids: string[]) => {
    if (busy) return;
    if (!ids.length) {
      setError('admin.qr.batchNothing');
      return;
    }
    setBusy(true);
    setError(null);
    const { data: rows, error: e } = await getSupabase().rpc('admin_generate_qr_codes', {
      p_environment_ids: ids,
    });
    setBusy(false);
    if (e) {
      setError(dbErrorKey(e));
      return;
    }
    setResults(rows as BatchResult[]);
    setSelected(new Set());
    onGenerated();
    // Refresh the "already has an active QR Code" marks.
    reload();
  };

  const count = (s: BatchStatus) => results?.filter((r) => r.status === s).length ?? 0;
  const failedIds =
    results?.filter((r) => r.status === 'failed').map((r) => r.environment_id) ?? [];
  const placeOf = (id: string) => {
    const e = envById.get(id);
    return e ? locationLabel(t, e.level, e.name) : id.slice(0, 8);
  };

  return (
    <Dialog
      title={t('admin.qr.batchTitle')}
      description={t('admin.qr.batchBody')}
      onClose={onClose}
      onSubmit={() => void generate([...selected])}
      wide
      testId="qr-batch-dialog"
      footer={
        results ? (
          <>
            {failedIds.length > 0 && (
              <button
                type="button"
                className="btn btn--secondary"
                disabled={busy}
                onClick={() => void generate(failedIds)}
                data-testid="qr-batch-retry"
              >
                {t('admin.qr.batchRetry')}
              </button>
            )}
            <button type="button" className="btn btn--primary" onClick={onClose}>
              {t('admin.common.close')}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>
              {t('admin.common.cancel')}
            </button>
            <button
              type="submit"
              className="btn btn--primary"
              disabled={busy || !data || selected.size === 0}
              data-testid="qr-batch-generate"
            >
              {busy
                ? t('admin.common.saving')
                : t('admin.qr.batchGenerate', { count: formatNumber(selected.size) })}
            </button>
          </>
        )
      }
    >
      {state.status === 'loading' && <LoadingBlock />}
      {state.status === 'error' && <LoadError onRetry={reload} />}
      {error && <Alert kind="error">{t(error)}</Alert>}

      {results ? (
        <div className="stack" data-testid="qr-batch-results">
          <h3 className="section-title">{t('admin.qr.batchResultTitle')}</h3>
          <p className="text-sm" data-testid="qr-batch-summary">
            {t('admin.qr.batchSummary', {
              created: formatNumber(count('created')),
              existing: formatNumber(count('existing')),
              failed: formatNumber(count('failed')),
            })}
          </p>
          <ul className="batch-results">
            {results.map((r) => (
              <li
                key={r.environment_id}
                className={`batch-results__item batch-results__item--${r.status}`}
                data-testid="qr-batch-result"
                data-status={r.status}
                data-place={placeOf(r.environment_id)}
              >
                <span className="batch-results__place">{placeOf(r.environment_id)}</span>
                <span className="batch-results__status">{t(RESULT_KEY[r.status])}</span>
                {r.qr_code_id && (
                  <Link className="btn btn--ghost btn--sm" to={`/admin/qr-codes/${r.qr_code_id}`}>
                    {t('admin.qr.open')}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        data && (
          <>
            {!condominiumId && (
              <div className="field">
                <label className="field__label" htmlFor="qr-batch-condominium">
                  {t('admin.qr.condominium')}
                </label>
                <select
                  id="qr-batch-condominium"
                  className="input"
                  value={condo}
                  onChange={(e) => {
                    setCondo(e.target.value);
                    setSelected(new Set());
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
            {condo && envs.length === 0 && (
              <p className="text-sm text-secondary">{t('admin.qr.batchNoEnvironments')}</p>
            )}
            {envs.length > 0 && (
              <>
                <div className="row row--between">
                  <span className="row">
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      disabled={busy || eligible.length === 0}
                      onClick={() => setSelected(new Set(eligible.map((e) => e.id)))}
                      data-testid="qr-batch-select-all"
                    >
                      {t('admin.qr.selectAllEnvironments')}
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      disabled={busy || selected.size === 0}
                      onClick={() => setSelected(new Set())}
                      data-testid="qr-batch-clear"
                    >
                      {t('admin.qr.clearSelection')}
                    </button>
                  </span>
                  <span className="text-sm text-secondary" data-testid="qr-batch-count">
                    {t('admin.qr.selectedCount', { count: formatNumber(selected.size) })}
                  </span>
                </div>
                <div className="batch-list" data-testid="qr-batch-list">
                  {groups.map((g) => (
                    <fieldset key={g.levelId} className="fieldset batch-list__group">
                      <legend>
                        {g.level
                          ? levelLabel(t, g.level.kind, g.level.number, g.level.name)
                          : t('location.levelRemoved')}
                      </legend>
                      {g.items.map((e) => (
                        <label
                          key={e.id}
                          className="batch-list__item"
                          data-testid="qr-batch-item"
                          data-place={locationLabel(t, e.level, e.name)}
                          data-has-qr={e.hasActiveQr}
                        >
                          <input
                            type="checkbox"
                            checked={selected.has(e.id)}
                            disabled={busy || e.hasActiveQr}
                            onChange={() => toggle(e.id)}
                          />
                          <span>{e.name}</span>
                          {e.hasActiveQr && (
                            <span className="badge">{t('admin.qr.hasActiveQr')}</span>
                          )}
                        </label>
                      ))}
                    </fieldset>
                  ))}
                </div>
              </>
            )}
          </>
        )
      )}
    </Dialog>
  );
}
