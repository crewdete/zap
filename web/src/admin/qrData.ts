import { getSupabase } from '../lib/supabase';
import { unwrap } from '../lib/useLoad';
import type { QrCodeRow } from './types';

export const QR_COLUMNS =
  'id, public_token, condominium_id, environment_id, template_id, template_version_id, label, is_active, deactivated_at, deactivation_reason, created_at';

export interface QrListEntry extends QrCodeRow {
  condominiumName: string;
  environmentName: string;
  environmentActive: boolean;
  templateName: string;
  versionNumber: number;
  currentVersionNumber: number;
}

/** QR Codes with the names and version numbers needed to list them (admin-only tables). */
export async function loadQrEntries(condominiumId?: string): Promise<QrListEntry[]> {
  const sb = getSupabase();
  let q = sb.from('qr_codes').select(QR_COLUMNS).order('created_at', { ascending: false });
  if (condominiumId) q = q.eq('condominium_id', condominiumId);
  const [codes, condos, envs, templates, versions] = await Promise.all([
    q,
    sb.from('condominiums').select('id, name'),
    sb.from('environments').select('id, name, is_active'),
    sb.from('qr_templates').select('id, name, current_version_id'),
    sb.from('qr_template_versions').select('id, version_number'),
  ]);
  const condoName = new Map(
    unwrap(condos).map((c: { id: string; name: string }) => [c.id, c.name]),
  );
  const env = new Map(
    unwrap(envs).map((e: { id: string; name: string; is_active: boolean }) => [e.id, e]),
  );
  const version = new Map(
    unwrap(versions).map((v: { id: string; version_number: number }) => [v.id, v.version_number]),
  );
  const template = new Map(
    unwrap(templates).map((t: { id: string; name: string; current_version_id: string }) => [
      t.id,
      t,
    ]),
  );
  return (unwrap(codes) as QrCodeRow[]).map((c) => {
    const tp = template.get(c.template_id);
    return {
      ...c,
      condominiumName: condoName.get(c.condominium_id) ?? '',
      environmentName: env.get(c.environment_id)?.name ?? '',
      environmentActive: env.get(c.environment_id)?.is_active ?? false,
      templateName: tp?.name ?? '',
      versionNumber: version.get(c.template_version_id) ?? 0,
      currentVersionNumber: tp ? (version.get(tp.current_version_id) ?? 0) : 0,
    };
  });
}
