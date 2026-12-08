import { useState } from 'react';
import { Link } from 'react-router';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { getSupabase } from '../lib/supabase';
import { dbErrorKey } from '../lib/dbErrors';
import { unwrap, useLoad } from '../lib/useLoad';
import {
  fromRows,
  layoutPayload,
  structurePayload,
  structureProblem,
  type LevelRow,
  type Structure,
} from '../lib/structure';
import { Alert } from '../components/Alert';
import { LoadError, LoadingBlock } from '../components/AdminUi';
import { ConfirmDialog } from '../components/Dialog';
import { StructureEditor, type ChildEnvironment } from './StructureEditor';
import {
  EnvironmentDialog,
  NewEnvironmentDialog,
  toLevelOptions,
  type LevelOption,
} from './EnvironmentDialogs';
import type { CondominiumRow, EnvironmentRow } from './types';

interface StructureData {
  structure: Structure;
  version: number;
  layout: string[];
  levels: LevelOption[];
  envCounts: Map<string, number>;
  children: Map<string, ChildEnvironment[]>;
  environments: EnvironmentRow[];
}

const ENV_COLUMNS =
  'id, condominium_id, name, location, sort_order, is_active, archived_at, level_id, is_default';

async function loadStructure(condominiumId: string): Promise<StructureData> {
  const sb = getSupabase();
  const [l, e, c, q] = await Promise.all([
    sb
      .from('condominium_level_labels')
      .select('id, kind, number, name, position, sort_order')
      .eq('condominium_id', condominiumId),
    sb
      .from('environments')
      .select(ENV_COLUMNS)
      .eq('condominium_id', condominiumId)
      .order('sort_order')
      .order('name'),
    sb
      .from('condominiums')
      .select('structure_version, structure_layout')
      .eq('id', condominiumId)
      .single(),
    sb.from('qr_codes').select('environment_id').eq('condominium_id', condominiumId),
  ]);
  const environments = unwrap(e) as EnvironmentRow[];
  const qrCounts = new Map<string, number>();
  for (const r of unwrap(q) as { environment_id: string }[])
    qrCounts.set(r.environment_id, (qrCounts.get(r.environment_id) ?? 0) + 1);
  const envCounts = new Map<string, number>();
  const children = new Map<string, ChildEnvironment[]>();
  for (const env of environments) {
    // The level's automatic default environment (BR-98) does not block removing the level:
    // it is archived together with it (BR-100). Only other active environments do.
    if (env.is_active && !env.is_default)
      envCounts.set(env.level_id, (envCounts.get(env.level_id) ?? 0) + 1);
    const list = children.get(env.level_id) ?? [];
    list.push({
      id: env.id,
      name: env.name,
      location: env.location,
      is_active: env.is_active,
      isDefault: !!env.is_default,
      qrCount: qrCounts.get(env.id) ?? 0,
    });
    children.set(env.level_id, list);
  }
  const condo = unwrap(c) as { structure_version: number; structure_layout: string[] | null };
  const rows = unwrap(l) as (LevelRow & { number: number | null })[];
  return {
    structure: fromRows(rows, condo.structure_layout),
    version: condo.structure_version,
    layout: condo.structure_layout ?? [],
    levels: toLevelOptions(rows, condo.structure_layout),
    envCounts,
    children,
    environments,
  };
}

type Notice =
  { key: MessageKey } | { key: 'admin.structure.childCreatedWithQr'; qrId: string; name: string };

/**
 * "Estrutura" tab: the building structure AND its environments (the former "Ambientes" tab).
 * The unsaved draft lives in the parent page, so switching tabs or editing the condominium's
 * name/address never discards it. Saving replaces levels and section layout in one database
 * call (admin_save_condominium_layout) that re-validates every rule and refuses the save if
 * another administrator changed the structure meanwhile (structure_version). Levels keep
 * their ids, so child environments and QR Codes stay attached to the same level.
 * Environments are created under a fixed parent level (admin_create_environment, optionally
 * with their first QR Code in the same transaction) and managed in place.
 */
export function CondominiumStructurePanel({
  condominium,
  draft,
  onDraftChange,
}: {
  condominium: CondominiumRow;
  draft: Structure | null;
  onDraftChange: (draft: Structure | null) => void;
}) {
  const { t } = useI18n();
  const { state, reload } = useLoad(() => loadStructure(condominium.id), [condominium.id]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [adding, setAdding] = useState<{ levelId: string; levelName: string } | null>(null);
  const [editing, setEditing] = useState<EnvironmentRow | null>(null);
  const [toggling, setToggling] = useState<{ env: EnvironmentRow; levelName: string } | null>(null);
  const [childBusy, setChildBusy] = useState(false);
  const [toggleError, setToggleError] = useState<MessageKey | null>(null);
  // A sibling reorder is index-based: block further moves until the new order is loaded.
  const [reorderedFrom, setReorderedFrom] = useState<typeof state | null>(null);

  if (state.status === 'loading') return <LoadingBlock />;
  if (state.status === 'error') return <LoadError onRetry={reload} />;
  const data = state.data;
  const structure = draft ?? data.structure;
  const envById = new Map(data.environments.map((e) => [e.id, e]));

  const save = async () => {
    if (!draft) return;
    const problem = structureProblem(draft);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    setConflict(false);
    const { error: e } = await getSupabase().rpc('admin_save_condominium_layout', {
      p_condominium_id: condominium.id,
      p_levels: structurePayload(draft),
      p_layout: layoutPayload(draft),
      p_expected_version: data.version,
    });
    setBusy(false);
    if (e) {
      if (e.code === 'ZP409') {
        setConflict(true);
        setError('admin.structure.errorConflict');
      } else {
        setError(dbErrorKey(e));
      }
      return;
    }
    onDraftChange(null);
    setNotice({ key: 'admin.structure.saved' });
    reload();
  };

  // Moves a child among its siblings; the whole condominium is renumbered in steps of 10 (the
  // same order the former Ambientes tab kept), so later inserts can go in between.
  const moveChild = async (levelId: string, index: number, delta: -1 | 1) => {
    const siblings = data.environments.filter((e) => e.level_id === levelId);
    const group = [...siblings];
    const [item] = group.splice(index, 1);
    group.splice(index + delta, 0, item!);
    const order = data.levels
      .flatMap((l) =>
        l.id === levelId ? group : data.environments.filter((e) => e.level_id === l.id),
      )
      .concat(data.environments.filter((e) => !data.levels.some((l) => l.id === e.level_id)));
    setReorderedFrom(state);
    setChildBusy(true);
    setError(null);
    const sb = getSupabase();
    for (const [i, env] of order.entries()) {
      const sort = (i + 1) * 10;
      if (env.sort_order === sort) continue;
      const { error: e } = await sb
        .from('environments')
        .update({ sort_order: sort })
        .eq('id', env.id);
      if (e) {
        setError(dbErrorKey(e));
        break;
      }
    }
    setChildBusy(false);
    reload();
  };

  const toggle = async (env: EnvironmentRow) => {
    setChildBusy(true);
    setToggleError(null);
    const { error: e } = await getSupabase()
      .from('environments')
      .update(
        env.is_active
          ? { is_active: false, archived_at: new Date().toISOString() }
          : { is_active: true, archived_at: null },
      )
      .eq('id', env.id);
    setChildBusy(false);
    if (e) {
      setToggleError(e.code === '23505' ? 'admin.environments.duplicate' : dbErrorKey(e));
      return;
    }
    setToggling(null);
    setNotice({
      key: env.is_active ? 'admin.environments.deactivated' : 'admin.environments.activated',
    });
    reload();
  };

  const reordering = reorderedFrom === state;

  return (
    <section className="stack" aria-labelledby="structure-title" data-testid="structure-panel">
      <div>
        <h2 id="structure-title" className="section-title">
          {t('admin.structure.title')}
        </h2>
        <p className="text-secondary text-sm">{t('admin.structure.subtitle')}</p>
      </div>
      {notice && !draft && (
        <Alert kind="success">
          <span data-testid="structure-notice">
            {'qrId' in notice ? t(notice.key, { name: notice.name }) : t(notice.key)}
          </span>
          {'qrId' in notice && (
            <>
              {' '}
              <Link to={`/admin/qr-codes/${notice.qrId}`} data-testid="structure-open-qr">
                {t('admin.structure.openQr')}
              </Link>
            </>
          )}
        </Alert>
      )}
      {error && (
        <Alert kind="error">
          <span data-testid={conflict ? 'structure-conflict' : undefined}>{t(error)}</span>
          {conflict && (
            <>
              {' '}
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => {
                  setError(null);
                  setConflict(false);
                  onDraftChange(null);
                  reload();
                }}
                data-testid="structure-reload"
              >
                {t('admin.structure.reloadLatest')}
              </button>
            </>
          )}
        </Alert>
      )}
      {!condominium.is_active && (
        <Alert kind="info">{t('admin.structure.inactiveCondominium')}</Alert>
      )}
      <StructureEditor
        structure={structure}
        envCounts={data.envCounts}
        childrenByLevel={data.children}
        childrenLocked={Boolean(draft)}
        disabled={!condominium.is_active || busy}
        childActions={{
          busy: childBusy || reordering,
          onAdd: (levelId, levelName) => {
            setNotice(null);
            setAdding({ levelId, levelName });
          },
          onEdit: (c) => setEditing(envById.get(c.id) ?? null),
          onToggle: (c, levelName) => {
            const env = envById.get(c.id);
            setToggleError(null);
            if (env) setToggling({ env, levelName });
          },
          onMove: (levelId, index, delta) => void moveChild(levelId, index, delta),
        }}
        onChange={(next) => {
          setNotice(null);
          setError(null);
          setConflict(false);
          onDraftChange(next);
        }}
      />
      {draft && (
        <div className="row row--between structure__savebar" data-testid="structure-savebar">
          <span className="text-sm">{t('admin.structure.unsaved')}</span>
          <span className="row">
            <button
              type="button"
              className="btn btn--secondary"
              disabled={busy}
              onClick={() => {
                setError(null);
                setConflict(false);
                onDraftChange(null);
              }}
            >
              {t('admin.structure.discard')}
            </button>
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy}
              onClick={() => void save()}
              data-testid="structure-save"
            >
              {busy ? t('admin.common.saving') : t('admin.structure.save')}
            </button>
          </span>
        </div>
      )}
      {adding && (
        <NewEnvironmentDialog
          levelId={adding.levelId}
          levelName={adding.levelName}
          onClose={() => setAdding(null)}
          onCreated={({ qrCodeId, name }) => {
            setAdding(null);
            setNotice(
              qrCodeId
                ? { key: 'admin.structure.childCreatedWithQr', qrId: qrCodeId, name }
                : { key: 'admin.environments.saved' },
            );
            reload();
          }}
        />
      )}
      {editing && (
        <EnvironmentDialog
          condominiumId={condominium.id}
          environment={editing}
          nextSortOrder={(data.environments.at(-1)?.sort_order ?? 0) + 10}
          levels={data.levels}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setNotice({ key: 'admin.environments.saved' });
            reload();
          }}
        />
      )}
      {toggling && (
        <ConfirmDialog
          title={t(
            toggling.env.is_active
              ? 'admin.environments.deactivateTitle'
              : 'admin.environments.activateTitle',
            { name: `${toggling.levelName} → ${toggling.env.name}` },
          )}
          description={t(
            toggling.env.is_active
              ? 'admin.environments.deactivateBody'
              : 'admin.environments.activateBody',
          )}
          confirmLabel={t(
            toggling.env.is_active ? 'admin.common.deactivate' : 'admin.common.activate',
          )}
          danger={toggling.env.is_active}
          busy={childBusy}
          error={toggleError ? t(toggleError) : null}
          onConfirm={() => void toggle(toggling.env)}
          onClose={() => setToggling(null)}
        />
      )}
    </section>
  );
}
