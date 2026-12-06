import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { validateEmail } from '../auth/errors';
import { getSupabase } from '../lib/supabase';
import { accessRedirectUrl, callAdminUsers } from '../lib/adminUsers';
import { unwrap, useLoad } from '../lib/useLoad';
import { Alert } from '../components/Alert';
import { LoadError, LoadingBlock, PageHeader, TextField } from '../components/AdminUi';
import {
  StaffAccessFields,
  effectiveScope,
  validateAccess,
  type AccessValue,
} from './StaffAccessFields';
import { byName } from './types';
import { LOCALE_NAMES, SUPPORTED_LOCALES, isLocale, type Locale } from '../i18n/locales';

async function loadCondominiums() {
  return unwrap(await getSupabase().from('condominiums').select('id, name, is_active')).sort(
    byName,
  ) as { id: string; name: string; is_active: boolean }[];
}

/**
 * Invite a staff member. The account is created by the admin-users Edge Function, which then
 * emails a one-time link; the person chooses their own password (no password is ever set here).
 */
export function StaffInvitePage() {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const { state, reload } = useLoad(loadCondominiums, []);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  // Language of the invitation e-mail and of the app for the new person; defaults to the
  // administrator's current language.
  const [inviteLocale, setInviteLocale] = useState<Locale>(locale);
  const [access, setAccess] = useState<AccessValue>({
    role: 'supervisor',
    scope: 'assigned',
    condominiumIds: new Set(),
  });
  const [errors, setErrors] = useState<
    Partial<Record<'name' | 'email' | 'phone' | 'access', MessageKey>>
  >({});
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const v: typeof errors = {};
    if (!fullName.trim()) v.name = 'admin.validation.required';
    else if (fullName.trim().length > 200) v.name = 'admin.validation.tooLong';
    const emailError = validateEmail(email);
    if (emailError) v.email = emailError;
    if (phone.trim().length > 40) v.phone = 'admin.validation.tooLong';
    const accessError = validateAccess(access);
    if (accessError) v.access = accessError;
    setErrors(v);
    if (Object.keys(v).length) return;
    setBusy(true);
    setError(null);
    const scope = effectiveScope(access);
    const result = await callAdminUsers<{ user_id: string; invitation_sent: boolean }>({
      action: 'invite',
      email: email.trim(),
      full_name: fullName.trim(),
      phone: phone.trim() || null,
      role: access.role,
      condominium_scope: scope,
      condominium_ids: scope === 'assigned' ? [...access.condominiumIds] : [],
      redirect_to: accessRedirectUrl(),
      locale: inviteLocale,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    navigate(`/admin/team/${result.data.user_id}`, {
      state: { invited: result.data.invitation_sent ? 'sent' : 'notSent', email: email.trim() },
    });
  };

  return (
    <div className="page page--narrow">
      <PageHeader
        back={{ to: '/admin/team', label: t('admin.team.title') }}
        title={t('admin.staff.inviteTitle')}
        subtitle={t('admin.staff.inviteSubtitle')}
      />
      {state.status === 'loading' && <LoadingBlock />}
      {state.status === 'error' && <LoadError onRetry={reload} />}
      {state.status === 'ready' && (
        <form
          className="stack"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {error && <Alert kind="error">{t(error)}</Alert>}
          <section className="card stack" aria-labelledby="invite-info">
            <h2 id="invite-info" className="section-title">
              {t('admin.staff.sectionInfo')}
            </h2>
            <div className="form-grid form-grid--2">
              <div className="form-grid__wide">
                <TextField
                  id="staff-name"
                  label={t('admin.staff.fullName')}
                  value={fullName}
                  onChange={setFullName}
                  required
                  maxLength={200}
                  autoComplete="off"
                  error={errors.name ? t(errors.name) : null}
                />
              </div>
              <TextField
                id="staff-email"
                type="email"
                label={t('admin.staff.email')}
                value={email}
                onChange={setEmail}
                required
                autoComplete="off"
                error={errors.email ? t(errors.email) : null}
              />
              <TextField
                id="staff-phone"
                type="tel"
                label={t('admin.staff.phone')}
                value={phone}
                onChange={setPhone}
                maxLength={40}
                autoComplete="off"
                error={errors.phone ? t(errors.phone) : null}
              />
              <div className="field">
                <label className="field__label" htmlFor="staff-locale">
                  {t('admin.staff.locale')}
                </label>
                <select
                  id="staff-locale"
                  className="input"
                  value={inviteLocale}
                  onChange={(e) => {
                    if (isLocale(e.target.value)) setInviteLocale(e.target.value);
                  }}
                  data-testid="staff-locale"
                >
                  {SUPPORTED_LOCALES.map((l) => (
                    <option key={l} value={l}>
                      {LOCALE_NAMES[l]}
                    </option>
                  ))}
                </select>
                <span className="field__hint">{t('admin.staff.localeHint')}</span>
              </div>
            </div>
          </section>
          <section className="card stack" aria-labelledby="invite-access">
            <h2 id="invite-access" className="section-title">
              {t('admin.staff.sectionAccess')}
            </h2>
            <StaffAccessFields
              value={access}
              onChange={setAccess}
              condominiums={state.data}
              error={errors.access}
            />
          </section>
          <div className="form-actions">
            <button type="submit" className="btn btn--primary" disabled={busy}>
              {busy ? t('admin.staff.sending') : t('admin.staff.sendInvite')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
