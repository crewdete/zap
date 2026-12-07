import { getSupabase } from '../lib/supabase';
import { unwrap } from '../lib/useLoad';
import { levelDisplayRank, type LevelKind } from '../lib/structure';
import type { QrCodeRow } from './types';

export const QR_COLUMNS =
  'id, public_token, condominium_id, environment_id, label, is_active, deactivated_at, deactivation_reason, created_at';

export interface LevelInfo {
  kind: LevelKind;
  number: number | null;
  name: string | null;
}

export interface QrListEntry extends QrCodeRow {
  condominiumName: string;
  environmentName: string;
  environmentActive: boolean;
  /** Parent level of the environment (null only if that level was removed). */
  level: LevelInfo | null;
  /** Parent level id (the grouping key of the QR Codes list). */
  levelId: string | null;
  /** Order of the parent level in its condominium's structure (editor order). */
  levelRank: number;
}

interface LevelRow extends LevelInfo {
  id: string;
  position: number | null;
  sort_order: number | null;
}

/** QR Codes with the names needed to list them (admin-only table). Every QR Code opens the fixed form. */
export async function loadQrEntries(condominiumId?: string): Promise<QrListEntry[]> {
  const sb = getSupabase();
  let q = sb.from('qr_codes').select(QR_COLUMNS).order('created_at', { ascending: false });
  if (condominiumId) q = q.eq('condominium_id', condominiumId);
  const [codes, condos, envs, levels] = await Promise.all([
    q,
    sb.from('condominiums').select('id, name, structure_layout'),
    sb.from('environments').select('id, name, is_active, level_id'),
    sb
      .from('condominium_level_labels')
      .select('id, condominium_id, kind, number, name, position, sort_order'),
  ]);
  const condoRows = unwrap(condos) as {
    id: string;
    name: string;
    structure_layout: string[] | null;
  }[];
  const condoName = new Map(condoRows.map((c) => [c.id, c.name]));
  const condoLayout = new Map(condoRows.map((c) => [c.id, c.structure_layout]));
  const env = new Map(
    unwrap(envs).map(
      (e: { id: string; name: string; is_active: boolean; level_id: string | null }) => [e.id, e],
    ),
  );
  const level = new Map(
    (unwrap(levels) as (LevelRow & { condominium_id: string })[]).map((l) => [
      l.id,
      {
        info: { kind: l.kind, number: l.number, name: l.name },
        rank: levelDisplayRank(l, condoLayout.get(l.condominium_id)),
      },
    ]),
  );
  return (unwrap(codes) as QrCodeRow[]).map((c) => {
    const e = env.get(c.environment_id);
    const l = e?.level_id ? level.get(e.level_id) : undefined;
    return {
      ...c,
      condominiumName: condoName.get(c.condominium_id) ?? '',
      environmentName: e?.name ?? '',
      environmentActive: e?.is_active ?? false,
      level: l?.info ?? null,
      levelId: l ? e!.level_id : null,
      levelRank: l?.rank ?? Number.MAX_SAFE_INTEGER,
    };
  });
}

export interface QrGroup {
  key: string;
  condominiumName: string;
  level: LevelInfo | null;
  rank: number;
  items: QrListEntry[];
}

/** QR Codes grouped by their real structural parent (condominium + level), in editor order. */
export function groupQrEntries(rows: readonly QrListEntry[]): QrGroup[] {
  const groups = new Map<string, QrGroup>();
  for (const q of rows) {
    const key = `${q.condominium_id}|${q.levelId ?? 'removed'}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        key,
        condominiumName: q.condominiumName,
        level: q.level,
        rank: q.levelRank,
        items: [],
      };
      groups.set(key, g);
    }
    g.items.push(q);
  }
  return [...groups.values()].sort(
    (a, b) =>
      a.condominiumName.localeCompare(b.condominiumName, 'pt-BR', { sensitivity: 'base' }) ||
      a.rank - b.rank,
  );
}
