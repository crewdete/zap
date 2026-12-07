import { useState } from 'react';
import { Link } from 'react-router';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { normalizeUsername, validateUsername } from '../auth/errors';
import { getSupabase } from '../lib/supabase';
import { callAdminUsers } from '../lib/adminUsers';
import { unwrap, useLoad } from '../lib/useLoad';
import { Alert } from '../components/Alert';
import { LoadError, LoadingBlock, PageHeader, TextField } from '../components/AdminUi';
import {
  StaffAccessFields,
  effectiveScope,
  validateAccess,
  type AccessValue,
} from './StaffAccessFields';
import { CredentialsCard } from './CredentialsCard';
import { byName } from './types';
import { LOCALE_NAMES, SUPPORTED_LOCALES, isLocale, type Locale } from '../i18n/locales';

async function loadCondominiums() {
  return unwrap(await getSupabase().from('condominiums').select('id, name, is_active')).sort(
    byName,
  ) as { id: string; name: string; is_active: boolean }[];
}

/**
 * Create a staff account (administrators only; docs/AUTHENTICATION.md). The admin-users Edge
 * Function creates the account active at once with a random 8-digit password, which is shown
 * here ONCE — it is never stored and cannot be displayed again (a new one can be generated).
 * No e-mail exists or is sent.
 */
export function StaffCreatePage() {
  const { t, locale } = useI18n();
  const { state, reload } = useLoad(loadCondominiums, []);
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  // Language of the app for the new person; defaults to the administrator's current language.
  const [accountLocale, setAccountLocale] = useState<Locale>(locale);
  const [access, setAccess] = useState<AccessValue>({
    role: 'supervisor',
    scope: 'assigned',
    condominiumIds: new Set(),
  });
  const [errors, setErrors] = useState<
    Partial<Record<'name' | 'username' | 'phone' | 'access', MessageKey>>
  >({});
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{
    userId: string;
    username: string;
    password: string;
  } | null>(null);
  const [credentialsSeen, setCredentialsSeen] = useState(false);

  const submit = async () => {
    const v: typeof errors = {};
    if (!fullName.trim()) v.name = 'admin.validation.required';
    else if (fullName.trim().length > 200) v.name = 'admin.validation.tooLong';
    const usernameError = validateUsername(username);
    if (usernameError) v.username = usernameError;
    if (phone.trim().length > 40) v.phone = 'admin.validation.tooLong';
    const accessError = validateAccess(access);
    if (accessError) v.access = accessError;
    setErrors(v);
    if (Object.keys(v).length) return;
    setBusy(true);
    setError(null);
    const scope = effectiveScope(access);
    const result = await callAdminUsers<{ user_id: string; username: string; password: string }>({
      action: 'create_account',
      username: normalizeUsername(username),
      full_name: fullName.trim(),
      phone: phone.trim() || null,
      role: access.role,
      condominium_scope: scope,
      condominium_ids: scope === 'assigned' ? [...access.condominiumIds] : [],
      locale: accountLocale,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setCreated({
      userId: result.data.user_id,
      username: result.data.username,
      password: result.data.password,
    });
  };

  if (created) {
    return (
      <div className="page page--narrow">
        <PageHeader
          back={{ to: '/admin/team', label: t('admin.team.title') }}
          title={t('admin.staff.createdTitle')}
          subtitle={fullName.trim()}
        />
        <div className="stack">
          <Alert kind="success">{t('admin.staff.createdBody')}</Alert>
          {!credentialsSeen ? (
            <CredentialsCard
              username={created.username}
              password={created.password}
              doneLabel={t('admin.credentials.done')}
              onDone={() => {
                setCredentialsSeen(true);
                setCreated((c) => (c ? { ...c, password: '' } : c));
              }}
            />
          ) : (
            <div className="row">
              <Link className="btn btn--primary" to={`/admin/team/${created.userId}`}>
                {t('admin.staff.openAccount')}
              </Link>
              <Link className="btn btn--secondary" to="/admin/team">
                {t('admin.team.title')}
              </Link>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="page page--narrow">
      <PageHeader
        back={{ to: '/admin/team', label: t('admin.team.title') }}
        title={t('admin.staff.createTitle')}
        subtitle={t('admin.staff.createSubtitle')}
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
          <section className="card stack" aria-labelledby="create-info">
            <h2 id="create-info" className="section-title">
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
                id="staff-username"
                label={t('admin.staff.username')}
                hint={t('admin.staff.usernameHint')}
                value={username}
                onChange={setUsername}
                required
                maxLength={32}
                autoComplete="off"
                error={errors.username ? t(errors.username) : null}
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
                  value={accountLocale}
                  onChange={(e) => {
                    if (isLocale(e.target.value)) setAccountLocale(e.target.value);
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
          <section className="card stack" aria-labelledby="create-access">
            <h2 id="create-access" className="section-title">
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
              {busy ? t('admin.staff.creating') : t('admin.staff.createAccount')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
