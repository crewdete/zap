import { useI18n } from '../i18n/I18nProvider';
import type { AppRole, CondominiumScope } from '../auth/types';
import type { MessageKey } from '../i18n/translate';

export interface AccessValue {
  role: AppRole;
  scope: CondominiumScope;
  /** Individual selection. Kept while TODOS is on, so turning TODOS off restores it. */
  condominiumIds: Set<string>;
}

/** Admin → all; encarregado and coordinator → TODOS ("all") or individual ("assigned"). */
export function effectiveScope(v: AccessValue): CondominiumScope {
  return v.role === 'admin' ? 'all' : v.scope;
}

/** Condominium ids to save: none for TODOS or admin (no contradictory state, BR-62). */
export function assignedIds(v: AccessValue): string[] {
  return effectiveScope(v) === 'assigned' ? [...v.condominiumIds] : [];
}

export function validateAccess(v: AccessValue): MessageKey | null {
  return effectiveScope(v) === 'assigned' && v.condominiumIds.size === 0
    ? 'admin.errors.assignmentsRequired'
    : null;
}

const ROLES: AppRole[] = ['supervisor', 'coordinator', 'admin'];

/**
 * Role and condominium access. Both operational roles get the same selection: individual
 * condominiums or TODOS — a permanent "all condominiums" scope that also covers condominiums
 * created later. The database enforces the same rules.
 */
export function StaffAccessFields({
  value,
  onChange,
  condominiums,
  disabled = false,
  error,
}: {
  value: AccessValue;
  onChange: (v: AccessValue) => void;
  condominiums: { id: string; name: string; is_active: boolean }[];
  disabled?: boolean;
  error?: MessageKey | null;
}) {
  const { t } = useI18n();
  const all = effectiveScope(value) === 'all';
  // Inactive condominiums cannot be newly assigned; existing assignments to them stay visible.
  const options = condominiums.filter((c) => c.is_active || value.condominiumIds.has(c.id));

  return (
    <div className="stack">
      <fieldset className="fieldset" disabled={disabled}>
        <legend>{t('admin.staff.role')}</legend>
        {ROLES.map((role) => (
          <label key={role} className="choice">
            <input
              type="radio"
              name="staff-role"
              value={role}
              checked={value.role === role}
              onChange={() => onChange({ ...value, role })}
            />
            <span className="choice__text">
              <span className="choice__title">{t(`roles.${role}`)}</span>
              <span className="choice__hint">{t(`admin.staff.roleHint.${role}`)}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {value.role === 'admin' ? (
        <p className="text-sm text-secondary">{t('admin.staff.adminAllNote')}</p>
      ) : (
        <fieldset className="fieldset" disabled={disabled}>
          <legend>{t('admin.staff.condominiums')}</legend>
          <label className="choice choice--strong" data-testid="scope-all">
            <input
              type="checkbox"
              checked={all}
              onChange={(e) => onChange({ ...value, scope: e.target.checked ? 'all' : 'assigned' })}
            />
            <span className="choice__text">
              <span className="choice__title">{t('admin.staff.scopeAll')}</span>
              <span className="choice__hint">{t('admin.staff.scopeAllHint')}</span>
            </span>
          </label>
          {options.length === 0 ? (
            <p className="empty text-sm">{t('admin.staff.noCondominiums')}</p>
          ) : (
            <div
              className="check-list check-list--2"
              data-testid="condominium-choices"
              data-all={all}
            >
              {options.map((c) => (
                <label key={c.id} className="choice" data-locked={all}>
                  <input
                    type="checkbox"
                    checked={all ? c.is_active : value.condominiumIds.has(c.id)}
                    disabled={all || (!c.is_active && !value.condominiumIds.has(c.id))}
                    onChange={(e) => {
                      const next = new Set(value.condominiumIds);
                      if (e.target.checked) next.add(c.id);
                      else next.delete(c.id);
                      onChange({ ...value, condominiumIds: next });
                    }}
                  />
                  <span className="choice__text">
                    <span className="choice__title">{c.name}</span>
                    {!c.is_active && (
                      <span className="choice__hint">{t('admin.status.inactive')}</span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          )}
          <p className="text-sm text-secondary" data-testid="scope-note">
            {t(all ? 'admin.staff.allNote' : 'admin.staff.scopeAssignedHint')}
          </p>
          {error && (
            <span className="field__error" role="alert">
              {t(error)}
            </span>
          )}
        </fieldset>
      )}
    </div>
  );
}
