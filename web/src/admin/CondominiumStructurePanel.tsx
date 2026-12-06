import { useState } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { getSupabase } from '../lib/supabase';
import { dbErrorKey } from '../lib/dbErrors';
import { unwrap, useLoad } from '../lib/useLoad';
import {
  fromRows,
  structurePayload,
  structureProblem,
  type LevelRow,
  type Structure,
} from '../lib/structure';
import { Alert } from '../components/Alert';
import { LoadError, LoadingBlock } from '../components/AdminUi';
import { StructureEditor, type ChildEnvironment } from './StructureEditor';
import { EnvironmentDialog, toLevelOptions, type LevelOption } from './EnvironmentsPanel';
import type { CondominiumRow, EnvironmentRow } from './types';

interface StructureData {
  structure: Structure;
  version: number;
  levels: LevelOption[];
  envCounts: Map<string, number>;
  children: Map<string, ChildEnvironment[]>;
  environments: EnvironmentRow[];
}

const ENV_COLUMNS =
  'id, condominium_id, name, location, sort_order, is_active, archived_at, level_id';

async function loadStructure(condominiumId: string): Promise<StructureData> {
  const sb = getSupabase();
  const [l, e, c] = await Promise.all([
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
    sb.from('condominiums').select('structure_version').eq('id', condominiumId).single(),
  ]);
  const environments = unwrap(e) as EnvironmentRow[];
  const envCounts = new Map<string, number>();
  const children = new Map<string, ChildEnvironment[]>();
  for (const env of environments) {
    if (env.is_active) envCounts.set(env.level_id, (envCounts.get(env.level_id) ?? 0) + 1);
    const list = children.get(env.level_id) ?? [];
    list.push({ id: env.id, name: env.name, is_active: env.is_active });
    children.set(env.level_id, list);
  }
  const rows = unwrap(l) as (LevelRow & { number: number | null })[];
  return {
    structure: fromRows(rows),
    version: (unwrap(c) as { structure_version: number }).structure_version,
    levels: toLevelOptions(rows),
    envCounts,
    children,
    environments,
  };
}

/**
 * "Estrutura" tab. The unsaved draft lives in the parent page, so switching tabs or editing
 * the condominium's name/address never discards it. Saving replaces the structure in one
 * database call (admin_save_condominium_structure) that re-validates every rule and refuses
 * the save if another administrator changed the structure meanwhile (structure_version).
 * Levels keep their ids, so child environments and QR Codes stay attached to the same level.
 * Child environments are optional and managed one by one (only on saved levels).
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
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const [child, setChild] = useState<{ env?: EnvironmentRow; levelId?: string } | null>(null);

  if (state.status === 'loading') return <LoadingBlock />;
  if (state.status === 'error') return <LoadError onRetry={reload} />;
  const data = state.data;
  const structure = draft ?? data.structure;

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
    const { error: e } = await getSupabase().rpc('admin_save_condominium_structure', {
      p_condominium_id: condominium.id,
      p_levels: structurePayload(draft),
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
    setNotice('admin.structure.saved');
    reload();
  };

  return (
    <section className="stack" aria-labelledby="structure-title" data-testid="structure-panel">
      <div>
        <h2 id="structure-title" className="section-title">
          {t('admin.structure.title')}
        </h2>
        <p className="text-secondary text-sm">{t('admin.structure.subtitle')}</p>
      </div>
      {notice && !draft && <Alert kind="success">{t(notice)}</Alert>}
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
        onAddChild={(levelId) => setChild({ levelId })}
        onEditChild={(c) => setChild({ env: data.environments.find((e) => e.id === c.id) })}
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
      {child && (
        <EnvironmentDialog
          condominiumId={condominium.id}
          environment={child.env}
          defaultLevelId={child.levelId}
          nextSortOrder={(data.environments.at(-1)?.sort_order ?? 0) + 10}
          levels={data.levels}
          onClose={() => setChild(null)}
          onSaved={() => {
            setChild(null);
            setNotice('admin.environments.saved');
            reload();
          }}
        />
      )}
    </section>
  );
}
