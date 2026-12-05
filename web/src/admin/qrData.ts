import { getSupabase } from '../lib/supabase';
import { unwrap } from '../lib/useLoad';
import type { LevelKind } from '../lib/structure';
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
  /** Level of the environment, or null when it spans the whole condominium. */
  level: LevelInfo | null;
}

/** QR Codes with the names needed to list them (admin-only table). Every QR Code opens the fixed form. */
export async function loadQrEntries(condominiumId?: string): Promise<QrListEntry[]> {
  const sb = getSupabase();
  let q = sb.from('qr_codes').select(QR_COLUMNS).order('created_at', { ascending: false });
  if (condominiumId) q = q.eq('condominium_id', condominiumId);
  const [codes, condos, envs, levels] = await Promise.all([
    q,
    sb.from('condominiums').select('id, name'),
    sb.from('environments').select('id, name, is_active, level_id'),
    sb.from('condominium_level_labels').select('id, kind, number, name'),
  ]);
  const condoName = new Map(
    unwrap(condos).map((c: { id: string; name: string }) => [c.id, c.name]),
  );
  const env = new Map(
    unwrap(envs).map(
      (e: { id: string; name: string; is_active: boolean; level_id: string | null }) => [e.id, e],
    ),
  );
  const level = new Map(
    unwrap(levels).map((l: LevelInfo & { id: string }) => [
      l.id,
      { kind: l.kind, number: l.number, name: l.name },
    ]),
  );
  return (unwrap(codes) as QrCodeRow[]).map((c) => {
    const e = env.get(c.environment_id);
    return {
      ...c,
      condominiumName: condoName.get(c.condominium_id) ?? '',
      environmentName: e?.name ?? '',
      environmentActive: e?.is_active ?? false,
      level: e?.level_id ? (level.get(e.level_id) ?? null) : null,
    };
  });
}
