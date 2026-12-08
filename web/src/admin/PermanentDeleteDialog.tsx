import { useState } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import { TextField } from '../components/AdminUi';
import { ConfirmDialog } from '../components/Dialog';

/** Same comparison as the database (`private.confirm_matches`): trimmed, case-insensitive. */
export function confirmationMatches(typed: string, ...names: string[]): boolean {
  const v = typed.trim().toLocaleLowerCase();
  return v.length > 0 && names.some((n) => n.trim().toLocaleLowerCase() === v);
}

/**
 * Two-step confirmation for PERMANENT deletion (BR-104/BR-105): first the consequences,
 * then the exact name typed by the administrator. Never a single click. The backend checks
 * the typed name again, so this is guidance, not the authorisation.
 */
export function PermanentDeleteDialog({
  title,
  intro,
  consequences,
  name,
  altNames = [],
  busy,
  error,
  onConfirm,
  onClose,
}: {
  title: string;
  intro: string;
  consequences: string[];
  /** The name the administrator must type. */
  name: string;
  /** Other accepted spellings (e.g. the username). */
  altNames?: string[];
  busy: boolean;
  error: string | null;
  onConfirm: (typed: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [step, setStep] = useState<1 | 2>(1);
  const [typed, setTyped] = useState('');
  const ok = confirmationMatches(typed, name, ...altNames);

  if (step === 1)
    return (
      <ConfirmDialog
        title={title}
        description={
          <div className="stack stack--sm" data-testid="delete-step-1">
            <p>{intro}</p>
            <ul className="bullet-list">
              {consequences.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <p>
              <strong>{t('admin.delete.irreversible')}</strong>
            </p>
            <p className="text-sm muted">{t('admin.delete.backupNote')}</p>
          </div>
        }
        confirmLabel={t('admin.delete.continue')}
        danger
        busy={false}
        onConfirm={() => setStep(2)}
        onClose={onClose}
      />
    );

  return (
    <ConfirmDialog
      title={title}
      description={<p data-testid="delete-step-2">{t('admin.delete.typeName', { name })}</p>}
      confirmLabel={t('admin.delete.confirm')}
      danger
      busy={busy}
      confirmDisabled={!ok}
      error={error}
      onConfirm={() => {
        if (ok) onConfirm(typed.trim());
      }}
      onClose={onClose}
    >
      <TextField
        id="delete-confirm-name"
        label={t('admin.delete.typeLabel')}
        value={typed}
        onChange={setTyped}
        autoComplete="off"
        maxLength={200}
      />
    </ConfirmDialog>
  );
}
