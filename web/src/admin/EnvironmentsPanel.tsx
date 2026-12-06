import { useState } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { getSupabase } from '../lib/supabase';
import { dbErrorKey } from '../lib/dbErrors';
import { unwrap, useLoad } from '../lib/useLoad';
import { Alert } from '../components/Alert';
import { EmptyState, LoadError, LoadingBlock, StatusBadge, TextField } from '../components/AdminUi';
import { ConfirmDialog, Dialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import { levelDisplayRank, levelLabel, type LevelKind } from '../lib/structure';
import { locationLabel } from '../lib/location';
import type { CondominiumRow, EnvironmentRow } from './types';

export interface LevelOption {
  id: string;
  kind: LevelKind;
  number: number | null;
  name: string | null;
  position: number | null;
  sort_order: number | null;
}

/** Active levels in the editor's display order (garages, TÉRREO, floors, leisure areas). */
export function toLevelOptions(rows: readonly LevelOption[]): LevelOption[] {
  return [...rows].sort((a, b) => levelDisplayRank(a) - levelDisplayRank(b));
}

interface PanelData {
  environments: EnvironmentRow[];
  /** Active levels of the building structure, in display order. */
  levels: LevelOption[];
  qrCounts: Map<string, number>;
}

const ENV_COLUMNS =
  'id, condominium_id, name, location, sort_order, is_active, archived_at, level_id';

async function loadPanel(condominiumId: string): Promise<PanelData> {
  const sb = getSupabase();
  const [e, l, q] = await Promise.all([
    sb
      .from('environments')
      .select(ENV_COLUMNS)
      .eq('condominium_id', condominiumId)
      .order('sort_order')
      .order('name'),
    sb
      .from('condominium_level_labels')
      .select('id, kind, number, name, position, sort_order')
      .eq('condominium_id', condominiumId),
    sb.from('qr_codes').select('environment_id').eq('condominium_id', condominiumId),
  ]);
  const qrCounts = new Map<string, number>();
  for (const r of unwrap(q))
    qrCounts.set(r.environment_id, (qrCounts.get(r.environment_id) ?? 0) + 1);
  return {
    environments: unwrap(e) as EnvironmentRow[],
    levels: toLevelOptions(unwrap(l) as LevelOption[]),
    qrCounts,
  };
}

/**
 * Environments of one condominium, grouped under their parent structural level (level →
 * environment, docs/CONDOMINIUM_MANAGEMENT.md § 4). Every environment has exactly one parent;
 * levels without environments are valid. The manual order applies among siblings.
 */
export function EnvironmentsPanel({ condominium }: { condominium: CondominiumRow }) {
  const { t, formatNumber } = useI18n();
  const { state, reload } = useLoad(() => loadPanel(condominium.id), [condominium.id]);
  const [editing, setEditing] = useState<EnvironmentRow | 'new' | null>(null);
  const [toggling, setToggling] = useState<EnvironmentRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [notice, setNotice] = useState<MessageKey | null>(null);
  // A reorder is index-based: block further moves until the saved order has been reloaded,
  // otherwise a quick second click would act on the stale list.
  const [reorderedFrom, setReorderedFrom] = useState<typeof state | null>(null);
  const reordering = reorderedFrom === state;

  if (state.status === 'loading') return <LoadingBlock />;
  if (state.status === 'error') return <LoadError onRetry={reload} />;
  const { environments, levels, qrCounts } = state.data;
  const levelById = new Map(levels.map((l) => [l.id, l]));
  // Groups in structure order; children of a removed level (archived only) come last.
  const groups = levels
    .map((level) => ({ level, items: environments.filter((e) => e.level_id === level.id) }))
    .filter((g) => g.items.length > 0);
  const orphans = environments.filter((e) => !levelById.has(e.level_id));
  const flat = [...groups.flatMap((g) => g.items), ...orphans];

  const move = async (siblings: EnvironmentRow[], index: number, delta: -1 | 1) => {
    const group = [...siblings];
    const [item] = group.splice(index, 1);
    group.splice(index + delta, 0, item!);
    const order = flat.flatMap((env) =>
      env.level_id === siblings[0]!.level_id ? (env === siblings[0] ? group : []) : [env],
    );
    setReorderedFrom(state);
    setError(null);
    const sb = getSupabase();
    // Renumber in steps of 10 so later inserts can go in between.
    const updates = order
      .map((env, i) => ({ env, sort: (i + 1) * 10 }))
      .filter(({ env, sort }) => env.sort_order !== sort);
    for (const { env, sort } of updates) {
      const { error: e } = await sb
        .from('environments')
        .update({ sort_order: sort })
        .eq('id', env.id);
      if (e) {
        setError(dbErrorKey(e));
        break;
      }
    }
    reload();
  };

  const toggle = async (env: EnvironmentRow) => {
    setBusy(true);
    setError(null);
    const { error: e } = await getSupabase()
      .from('environments')
      .update(
        env.is_active
          ? { is_active: false, archived_at: new Date().toISOString() }
          : { is_active: true, archived_at: null },
      )
      .eq('id', env.id);
    setBusy(false);
    if (e) {
      setError(e.code === '23505' ? 'admin.environments.duplicate' : dbErrorKey(e));
      return;
    }
    setToggling(null);
    setNotice(env.is_active ? 'admin.environments.deactivated' : 'admin.environments.activated');
    reload();
  };

  const item = (env: EnvironmentRow, siblings: EnvironmentRow[], i: number) => {
    const level = levelById.get(env.level_id);
    const place = locationLabel(t, level ?? null, env.name);
    return (
      <li
        key={env.id}
        data-testid="environment-item"
        data-inactive={!env.is_active}
        data-location={place}
      >
        <span className="order-btns">
          <button
            type="button"
            className="icon-btn"
            aria-label={t('admin.common.moveUp', { name: place })}
            disabled={i === 0 || reordering}
            onClick={() => void move(siblings, i, -1)}
          >
            <Icon name="arrowUp" className="icon icon--sm" />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={t('admin.common.moveDown', { name: place })}
            disabled={i === siblings.length - 1 || reordering}
            onClick={() => void move(siblings, i, 1)}
          >
            <Icon name="arrowDown" className="icon icon--sm" />
          </button>
        </span>
        <div className="item-list__main">
          <div className="row">
            <span className="item-list__title">{env.name}</span>
            {!env.is_active && <StatusBadge kind="inactive" />}
          </div>
          <div className="item-list__meta">
            {[
              env.location,
              t('admin.environments.qrCount', {
                count: formatNumber(qrCounts.get(env.id) ?? 0),
              }),
            ]
              .filter(Boolean)
              .join(' · ')}
          </div>
          <div className="chips chips--spaced">
            <span
              className={`badge level-badge level-badge--${level?.kind ?? 'all'}`}
              data-testid="environment-level"
            >
              {place}
            </span>
          </div>
        </div>
        <div className="item-list__actions">
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setEditing(env)}>
            {t('admin.common.edit')}
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            disabled={!env.is_active && !condominium.is_active}
            onClick={() => {
              setError(null);
              setToggling(env);
            }}
          >
            {t(env.is_active ? 'admin.common.deactivate' : 'admin.common.activate')}
          </button>
        </div>
      </li>
    );
  };

  return (
    <section className="stack" aria-labelledby="environments-title">
      <div className="row row--between">
        <div>
          <h2 id="environments-title" className="section-title">
            {t('admin.environments.title')}
          </h2>
          <p className="text-secondary text-sm">{t('admin.environments.subtitle')}</p>
        </div>
        <button
          type="button"
          className="btn btn--primary"
          disabled={!condominium.is_active}
          title={condominium.is_active ? undefined : t('admin.environments.inactiveCondominium')}
          onClick={() => setEditing('new')}
        >
          <Icon name="plus" />
          {t('admin.environments.new')}
        </button>
      </div>
      {notice && <Alert kind="success">{t(notice)}</Alert>}
      {error && !toggling && <Alert kind="error">{t(error)}</Alert>}

      {environments.length === 0 ? (
        <EmptyState
          icon="building"
          title={t('admin.environments.empty')}
          body={t('admin.environments.emptyBody')}
        />
      ) : (
        <div className="stack" data-testid="environment-list">
          {groups.map(({ level, items }) => (
            <div key={level.id} className="env-group" data-testid="environment-group">
              <h3 className="env-group__title">
                {levelLabel(t, level.kind, level.number, level.name)}
              </h3>
              <ul className="item-list">{items.map((env, i) => item(env, items, i))}</ul>
            </div>
          ))}
          {orphans.length > 0 && (
            <div className="env-group" data-testid="environment-group">
              <h3 className="env-group__title">{t('location.levelRemoved')}</h3>
              <ul className="item-list">{orphans.map((env, i) => item(env, orphans, i))}</ul>
            </div>
          )}
        </div>
      )}

      {editing && (
        <EnvironmentDialog
          condominiumId={condominium.id}
          environment={editing === 'new' ? undefined : editing}
          nextSortOrder={(environments.at(-1)?.sort_order ?? 0) + 10}
          levels={levels}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setNotice('admin.environments.saved');
            reload();
          }}
        />
      )}
      {toggling && (
        <ConfirmDialog
          title={t(
            toggling.is_active
              ? 'admin.environments.deactivateTitle'
              : 'admin.environments.activateTitle',
            { name: locationLabel(t, levelById.get(toggling.level_id) ?? null, toggling.name) },
          )}
          description={t(
            toggling.is_active
              ? 'admin.environments.deactivateBody'
              : 'admin.environments.activateBody',
          )}
          confirmLabel={t(toggling.is_active ? 'admin.common.deactivate' : 'admin.common.activate')}
          danger={toggling.is_active}
          busy={busy}
          error={error ? t(error) : null}
          onConfirm={() => void toggle(toggling)}
          onClose={() => setToggling(null)}
        />
      )}
    </section>
  );
}

/**
 * Create or edit a child environment. The parent level is mandatory (no parentless
 * environment); changing it is the explicit reassignment operation.
 */
export function EnvironmentDialog({
  condominiumId,
  environment,
  defaultLevelId,
  nextSortOrder,
  levels,
  onClose,
  onSaved,
}: {
  condominiumId: string;
  environment?: EnvironmentRow;
  defaultLevelId?: string;
  nextSortOrder: number;
  levels: LevelOption[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(environment?.name ?? '');
  const [location, setLocation] = useState(environment?.location ?? '');
  const [levelId, setLevelId] = useState(environment?.level_id ?? defaultLevelId ?? '');
  const [errors, setErrors] = useState<Partial<Record<'name' | 'location' | 'level', MessageKey>>>(
    {},
  );
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  // The current parent may have been removed from the structure (archived child only).
  const parentMissing = Boolean(levelId) && !levels.some((l) => l.id === levelId);

  const submit = async () => {
    const v: typeof errors = {};
    if (!name.trim()) v.name = 'admin.validation.required';
    else if (name.trim().length > 120) v.name = 'admin.validation.tooLong';
    if (location.trim().length > 200) v.location = 'admin.validation.tooLong';
    if (!levelId) v.level = 'admin.environments.levelRequired';
    setErrors(v);
    if (Object.keys(v).length) return;
    setBusy(true);
    setError(null);
    const sb = getSupabase();
    const values = { name: name.trim(), location: location.trim() || null, level_id: levelId };
    if (environment) {
      const { error: e } = await sb.from('environments').update(values).eq('id', environment.id);
      if (e) return fail(e.code === '23505' ? 'admin.environments.duplicate' : dbErrorKey(e));
    } else {
      const { error: e } = await sb
        .from('environments')
        .insert({ ...values, condominium_id: condominiumId, sort_order: nextSortOrder });
      if (e) return fail(e.code === '23505' ? 'admin.environments.duplicate' : dbErrorKey(e));
    }
    setBusy(false);
    onSaved();
  };

  const fail = (key: MessageKey) => {
    setBusy(false);
    setError(key);
  };

  return (
    <Dialog
      title={t(environment ? 'admin.environments.editTitle' : 'admin.environments.createTitle')}
      onClose={onClose}
      onSubmit={() => void submit()}
      wide
      testId="environment-dialog"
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
      <div className="field">
        <label className="field__label" htmlFor="environment-level">
          {t('admin.environments.level')}
          <span className="field__required" aria-hidden="true">
            {' '}
            *
          </span>
        </label>
        <select
          id="environment-level"
          className="input"
          value={parentMissing ? '' : levelId}
          required
          aria-invalid={errors.level ? true : undefined}
          aria-describedby="environment-level-hint"
          onChange={(e) => setLevelId(e.target.value)}
        >
          <option value="" disabled>
            {t('admin.environments.levelPlaceholder')}
          </option>
          {levels.map((l) => (
            <option key={l.id} value={l.id}>
              {levelLabel(t, l.kind, l.number, l.name)}
            </option>
          ))}
        </select>
        {errors.level ? (
          <span className="field__error" role="alert">
            {t(errors.level)}
          </span>
        ) : (
          <span className="field__hint" id="environment-level-hint">
            {t('admin.environments.levelHint')}
          </span>
        )}
      </div>
      <div className="form-grid form-grid--2">
        <TextField
          id="environment-name"
          label={t('admin.environments.name')}
          hint={t('admin.environments.nameHint')}
          value={name}
          onChange={setName}
          required
          maxLength={120}
          error={errors.name ? t(errors.name) : null}
        />
        <TextField
          id="environment-location"
          label={t('admin.environments.location')}
          hint={t('admin.environments.locationHint')}
          value={location}
          onChange={setLocation}
          maxLength={200}
          error={errors.location ? t(errors.location) : null}
        />
      </div>
    </Dialog>
  );
}
