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
  type LevelKind,
  type StructureLevel,
} from '../lib/structure';
import { Alert } from '../components/Alert';
import { LoadError, LoadingBlock } from '../components/AdminUi';
import { StructureEditor } from './StructureEditor';
import type { CondominiumRow } from './types';

interface StructureData {
  levels: StructureLevel[];
  envCounts: Map<string, number>;
}

async function loadStructure(condominiumId: string): Promise<StructureData> {
  const sb = getSupabase();
  const [l, e] = await Promise.all([
    sb
      .from('condominium_level_labels')
      .select('id, kind, name, position')
      .eq('condominium_id', condominiumId),
    sb
      .from('environments')
      .select('level_id')
      .eq('condominium_id', condominiumId)
      .eq('is_active', true)
      .not('level_id', 'is', null),
  ]);
  const envCounts = new Map<string, number>();
  for (const r of unwrap(e) as { level_id: string }[])
    envCounts.set(r.level_id, (envCounts.get(r.level_id) ?? 0) + 1);
  return {
    levels: fromRows(
      unwrap(l) as { id: string; kind: LevelKind; name: string | null; position: number }[],
    ),
    envCounts,
  };
}

/**
 * "Estrutura" tab. The unsaved draft lives in the parent page, so switching tabs or editing
 * the condominium's name/address never discards it. Saving replaces the structure in one
 * database call (admin_save_condominium_structure), which re-validates every rule; levels
 * keep their ids, so environments and QR Codes stay linked to the same level.
 */
export function CondominiumStructurePanel({
  condominium,
  draft,
  onDraftChange,
}: {
  condominium: CondominiumRow;
  draft: StructureLevel[] | null;
  onDraftChange: (draft: StructureLevel[] | null) => void;
}) {
  const { t } = useI18n();
  const { state, reload } = useLoad(() => loadStructure(condominium.id), [condominium.id]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [notice, setNotice] = useState<MessageKey | null>(null);

  if (state.status === 'loading') return <LoadingBlock />;
  if (state.status === 'error') return <LoadError onRetry={reload} />;
  const levels = draft ?? state.data.levels;

  const save = async () => {
    if (!draft) return;
    const problem = structureProblem(draft);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    const { error: e } = await getSupabase().rpc('admin_save_condominium_structure', {
      p_condominium_id: condominium.id,
      p_levels: structurePayload(draft),
    });
    setBusy(false);
    if (e) {
      setError(dbErrorKey(e));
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
      {error && <Alert kind="error">{t(error)}</Alert>}
      {!condominium.is_active && (
        <Alert kind="info">{t('admin.structure.inactiveCondominium')}</Alert>
      )}
      <StructureEditor
        levels={levels}
        envCounts={state.data.envCounts}
        disabled={!condominium.is_active || busy}
        onChange={(next) => {
          setNotice(null);
          setError(null);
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
    </section>
  );
}
