import { useI18n } from '../i18n/I18nProvider';
import type { AppRole, CondominiumScope } from '../auth/types';
import type { MessageKey } from '../i18n/translate';

export interface AccessValue {
  role: AppRole;
  scope: CondominiumScope;
  condominiumIds: Set<string>;
}

/** Normalises the scope for the role: admin → all, supervisor → assigned (BR-04..BR-06). */
export function effectiveScope(v: AccessValue): CondominiumScope {
  if (v.role === 'admin') return 'all';
  if (v.role === 'supervisor') return 'assigned';
  return v.scope;
}

export function validateAccess(v: AccessValue): MessageKey | null {
  return effectiveScope(v) === 'assigned' && v.condominiumIds.size === 0
    ? 'admin.errors.assignmentsRequired'
    : null;
}

const ROLES: AppRole[] = ['supervisor', 'coordinator', 'admin'];

/** Role, coordinator scope and condominium assignments. The database enforces the same rules. */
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
  const scope = effectiveScope(value);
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

      {value.role === 'coordinator' && (
        <fieldset className="fieldset" disabled={disabled}>
          <legend>{t('admin.staff.scope')}</legend>
          <label className="choice">
            <input
              type="radio"
              name="staff-scope"
              checked={value.scope === 'assigned'}
              onChange={() => onChange({ ...value, scope: 'assigned' })}
            />
            <span className="choice__text">
              <span className="choice__title">{t('scope.assigned')}</span>
              <span className="choice__hint">{t('admin.staff.scopeAssignedHint')}</span>
            </span>
          </label>
          <label className="choice">
            <input
              type="radio"
              name="staff-scope"
              checked={value.scope === 'all'}
              onChange={() => onChange({ ...value, scope: 'all' })}
            />
            <span className="choice__text">
              <span className="choice__title">{t('admin.staff.scopeAll')}</span>
              <span className="choice__hint">{t('admin.staff.scopeAllHint')}</span>
            </span>
          </label>
        </fieldset>
      )}

      {scope === 'assigned' ? (
        <fieldset className="fieldset" disabled={disabled}>
          <legend>{t('admin.staff.condominiums')}</legend>
          {options.length === 0 ? (
            <p className="empty text-sm">{t('admin.staff.noCondominiums')}</p>
          ) : (
            <div className="check-list check-list--2" data-testid="condominium-choices">
              {options.map((c) => (
                <label key={c.id} className="choice">
                  <input
                    type="checkbox"
                    checked={value.condominiumIds.has(c.id)}
                    disabled={!c.is_active && !value.condominiumIds.has(c.id)}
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
          {error && (
            <span className="field__error" role="alert">
              {t(error)}
            </span>
          )}
        </fieldset>
      ) : (
        <p className="text-sm text-secondary">
          {t(value.role === 'admin' ? 'admin.staff.adminAllNote' : 'admin.staff.generalNote')}
        </p>
      )}
    </div>
  );
}
