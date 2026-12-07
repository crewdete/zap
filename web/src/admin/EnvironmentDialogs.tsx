import { useState } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { getSupabase } from '../lib/supabase';
import { dbErrorKey } from '../lib/dbErrors';
import { Alert } from '../components/Alert';
import { TextField } from '../components/AdminUi';
import { Dialog } from '../components/Dialog';
import { levelDisplayRank, levelLabel, type LevelKind } from '../lib/structure';
import type { EnvironmentRow } from './types';

export interface LevelOption {
  id: string;
  kind: LevelKind;
  number: number | null;
  name: string | null;
  position: number | null;
  sort_order: number | null;
}

/** Active levels in the editor's display order for the condominium's section layout. */
export function toLevelOptions(
  rows: readonly LevelOption[],
  layout?: readonly string[] | null,
): LevelOption[] {
  return [...rows].sort((a, b) => levelDisplayRank(a, layout) - levelDisplayRank(b, layout));
}

/**
 * Edit a child environment. The parent level is mandatory (no parentless environment);
 * changing it is the explicit reassignment operation. (New environments are created with
 * NewEnvironmentDialog, from their parent level in the Structure tab.)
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

/**
 * Creates a child environment under a FIXED parent level (no parent selector): name, optional
 * location and an optional first QR Code (default: no). One database call
 * (admin_create_environment) creates both or neither, so a failure never leaves an
 * environment without the QR Code that was asked for, nor a QR Code without its environment.
 */
export function NewEnvironmentDialog({
  levelId,
  levelName,
  onClose,
  onCreated,
}: {
  levelId: string;
  levelName: string;
  onClose: () => void;
  onCreated: (result: { environmentId: string; qrCodeId: string | null; name: string }) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  const [withQr, setWithQr] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<'name' | 'location', MessageKey>>>({});
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const v: typeof errors = {};
    if (!name.trim()) v.name = 'admin.validation.required';
    else if (name.trim().length > 120) v.name = 'admin.validation.tooLong';
    if (location.trim().length > 200) v.location = 'admin.validation.tooLong';
    setErrors(v);
    if (Object.keys(v).length || busy) return;
    setBusy(true);
    setError(null);
    const { data, error: e } = await getSupabase().rpc('admin_create_environment', {
      p_level_id: levelId,
      p_name: name.trim(),
      p_location: location.trim() || null,
      p_with_qr: withQr,
    });
    setBusy(false);
    if (e) {
      setError(e.code === '23505' ? 'admin.environments.duplicate' : dbErrorKey(e));
      return;
    }
    const r = data as { environment_id: string; qr_code_id: string | null };
    onCreated({ environmentId: r.environment_id, qrCodeId: r.qr_code_id, name: name.trim() });
  };

  return (
    <Dialog
      title={t('admin.environments.createUnder', { level: levelName })}
      description={t('admin.environments.createUnderBody')}
      onClose={onClose}
      onSubmit={() => void submit()}
      testId="new-environment-dialog"
      footer={
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>
            {t('admin.common.cancel')}
          </button>
          <button
            type="submit"
            className="btn btn--primary"
            disabled={busy}
            data-testid="new-environment-submit"
          >
            {busy ? t('admin.common.saving') : t('admin.environments.create')}
          </button>
        </>
      }
    >
      {error && <Alert kind="error">{t(error)}</Alert>}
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
      <fieldset className="fieldset" data-testid="new-environment-qr">
        <legend>{t('admin.environments.withQr')}</legend>
        <div className="row">
          <label className="choice">
            <input
              type="radio"
              name="environment-qr"
              value="no"
              checked={!withQr}
              onChange={() => setWithQr(false)}
            />
            <span>{t('admin.common.no')}</span>
          </label>
          <label className="choice">
            <input
              type="radio"
              name="environment-qr"
              value="yes"
              checked={withQr}
              onChange={() => setWithQr(true)}
            />
            <span>{t('admin.common.yes')}</span>
          </label>
        </div>
        <span className="field__hint">{t('admin.environments.withQrHint')}</span>
      </fieldset>
    </Dialog>
  );
}
