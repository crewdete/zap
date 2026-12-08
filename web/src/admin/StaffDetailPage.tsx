import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { validateUsername, normalizeUsername } from '../auth/errors';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { getSupabase } from '../lib/supabase';
import { dbErrorKey } from '../lib/dbErrors';
import { callAdminUsers, type StaffStatus } from '../lib/adminUsers';
import { unwrap, useLoad } from '../lib/useLoad';
import { Alert } from '../components/Alert';
import { LoadError, LoadingBlock, PageHeader, StatusBadge, TextField } from '../components/AdminUi';
import { ConfirmDialog } from '../components/Dialog';
import {
  StaffAccessFields,
  effectiveScope,
  validateAccess,
  type AccessValue,
} from './StaffAccessFields';
import { CredentialsCard } from './CredentialsCard';
import { PermanentDeleteDialog } from './PermanentDeleteDialog';
import { STAFF_COLUMNS, byName, staffState, type StaffAuthStatus, type StaffRow } from './types';

interface DetailData {
  staff: StaffRow | null;
  assigned: Set<string>;
  condominiums: { id: string; name: string; is_active: boolean }[];
  auth: StaffAuthStatus | null;
}

async function loadStaff(id: string): Promise<DetailData> {
  const sb = getSupabase();
  const [p, a, c, s] = await Promise.all([
    sb.from('profiles').select(STAFF_COLUMNS).eq('id', id).maybeSingle<StaffRow>(),
    sb.from('user_condominiums').select('condominium_id').eq('user_id', id),
    sb.from('condominiums').select('id, name, is_active'),
    sb.rpc('admin_staff_auth_status'),
  ]);
  return {
    staff: unwrap(p),
    assigned: new Set(unwrap(a).map((r: { condominium_id: string }) => r.condominium_id)),
    condominiums: unwrap(c).sort(byName),
    auth: (unwrap(s) as StaffAuthStatus[]).find((r) => r.user_id === id) ?? null,
  };
}

type Pending =
  { kind: 'status'; status: StaffStatus } | { kind: 'sessions' } | { kind: 'password' };

/**
 * One staff member: personal data, role/scope/assignments, effective permissions, account
 * status (suspend / deactivate / reactivate), sessions and a new password. Administrators
 * cannot change their own role, scope or status (BR-55); the database refuses it too.
 */
export function StaffDetailPage() {
  const { id = '' } = useParams();
  const { t, formatDateTime } = useI18n();
  const { profile } = useAuth();
  const { state, reload } = useLoad(() => loadStaff(id), [id]);
  const [notice, setNotice] = useState<string | null>(null);
  const [warning, setWarning] = useState<MessageKey | null>(null);
  // A newly generated password, shown once (never stored, never in the URL or history).
  const [credentials, setCredentials] = useState<{ username: string; password: string } | null>(
    null,
  );
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<MessageKey | null>(null);
  const [deleting, setDeleting] = useState(false);
  const navigate = useNavigate();

  const back = { to: '/admin/team', label: t('admin.team.title') };
  if (state.status === 'loading') return <LoadingBlock />;
  if (state.status === 'error')
    return (
      <div className="page">
        <PageHeader title={t('admin.team.title')} back={back} />
        <LoadError onRetry={reload} />
      </div>
    );
  const { staff, auth } = state.data;
  if (!staff)
    return (
      <div className="page">
        <PageHeader title={t('admin.staff.notFound')} back={back} />
      </div>
    );

  const isSelf = profile?.id === staff.id;
  const st = staffState(staff);

  const done = (message: string) => {
    setPending(null);
    setNotice(message);
    setWarning(null);
    reload();
  };

  const confirm = async () => {
    if (!pending) return;
    setDialogError(null);
    if (pending.kind === 'status' && pending.status === 'suspended' && !reason.trim()) {
      setDialogError('admin.validation.reasonRequired');
      return;
    }
    setBusy(true);
    if (pending.kind === 'sessions') {
      const { error } = await getSupabase().rpc('admin_revoke_staff_sessions', {
        p_user_id: staff.id,
      });
      setBusy(false);
      if (error) setDialogError(dbErrorKey(error));
      else done(t('admin.staff.sessionsEnded'));
      return;
    }
    if (pending.kind === 'password') {
      const r = await callAdminUsers<{ username: string; password: string }>({
        action: 'reset_password',
        user_id: staff.id,
      });
      setBusy(false);
      if (!r.ok) {
        setDialogError(r.error);
        return;
      }
      setPending(null);
      setNotice(null);
      setCredentials({ username: r.data.username, password: r.data.password });
      return;
    }
    const r = await callAdminUsers<{ auth_updated: boolean }>({
      action: 'set_status',
      user_id: staff.id,
      status: pending.status,
      reason: pending.status === 'suspended' ? reason.trim() : reason.trim() || null,
    });
    setBusy(false);
    if (!r.ok) {
      setDialogError(r.error);
      return;
    }
    done(t('admin.staff.statusSaved'));
    if (!r.data.auth_updated) setWarning('admin.staff.statusAuthWarning');
  };

  const open = (p: Pending) => {
    setReason('');
    setDialogError(null);
    setPending(p);
  };

  const dialogText = (): {
    title: MessageKey;
    body: MessageKey;
    confirm: MessageKey;
    danger: boolean;
  } => {
    if (pending?.kind === 'sessions')
      return {
        title: 'admin.staff.endSessionsTitle',
        body: 'admin.staff.endSessionsBody',
        confirm: 'admin.staff.endSessions',
        danger: true,
      };
    if (pending?.kind === 'password')
      return {
        title: 'admin.staff.newPasswordTitle',
        body: 'admin.staff.newPasswordBody',
        confirm: 'admin.staff.newPassword',
        danger: true,
      };
    const s = pending?.kind === 'status' ? pending.status : 'active';
    if (s === 'suspended')
      return {
        title: 'admin.staff.suspendTitle',
        body: 'admin.staff.suspendBody',
        confirm: 'admin.staff.suspend',
        danger: true,
      };
    if (s === 'deactivated')
      return {
        title: 'admin.staff.deactivateTitle',
        body: 'admin.staff.deactivateBody',
        confirm: 'admin.common.deactivate',
        danger: true,
      };
    return {
      title: 'admin.staff.reactivateTitle',
      body: 'admin.staff.reactivateBody',
      confirm: 'admin.staff.reactivate',
      danger: false,
    };
  };
  const dt = dialogText();

  const remove = async (typed: string) => {
    setBusy(true);
    setDialogError(null);
    const r = await callAdminUsers({ action: 'delete_account', user_id: staff.id, confirm: typed });
    setBusy(false);
    if (!r.ok) {
      setDialogError(r.error);
      return;
    }
    void navigate('/admin/team', { state: { deleted: staff.full_name } });
  };

  return (
    <div className="page page--narrow">
      <PageHeader
        back={back}
        title={staff.full_name}
        subtitle={`${t(`roles.${staff.role}`)} · ${staff.username}`}
        badge={
          <span className="row">
            <StatusBadge kind={st} />
          </span>
        }
      />
      <div className="stack">
        {notice && <Alert kind="success">{notice}</Alert>}
        {warning && <Alert kind="error">{t(warning)}</Alert>}
        {isSelf && <Alert kind="info">{t('admin.staff.selfNotice')}</Alert>}
        {credentials && (
          <CredentialsCard
            username={credentials.username}
            password={credentials.password}
            doneLabel={t('admin.credentials.done')}
            onDone={() => {
              setCredentials(null);
              done(t('admin.staff.newPasswordDone'));
            }}
          />
        )}

        <InfoCard staff={staff} onSaved={() => done(t('admin.common.saved'))} />

        <AccessCard
          key={`${staff.role}-${staff.condominium_scope}-${[...state.data.assigned].sort().join()}`}
          staff={staff}
          assigned={state.data.assigned}
          condominiums={state.data.condominiums}
          disabled={isSelf}
          onSaved={() => done(t('admin.staff.accessSaved'))}
        />

        <section className="card stack" aria-labelledby="status-title">
          <h2 id="status-title" className="section-title">
            {t('admin.staff.sectionStatus')}
          </h2>
          <div className="row">
            <StatusBadge kind={st} />
            <span className="text-sm text-secondary" data-testid="status-detail">
              {st === 'suspended' &&
                t('admin.staff.suspendedSince', {
                  date: formatDateTime(staff.suspended_at!),
                  reason: staff.suspension_reason ?? '',
                })}
              {st === 'deactivated' &&
                t('admin.staff.deactivatedSince', { date: formatDateTime(staff.deactivated_at!) })}
              {st === 'active' && t('admin.staff.activeNote')}
            </span>
          </div>
          <p className="text-sm muted">{t('admin.staff.statusHelp')}</p>
          <div className="row">
            {st === 'active' ? (
              <>
                <button
                  type="button"
                  className="btn btn--secondary"
                  disabled={isSelf}
                  onClick={() => open({ kind: 'status', status: 'suspended' })}
                >
                  {t('admin.staff.suspend')}
                </button>
                <button
                  type="button"
                  className="btn btn--secondary"
                  disabled={isSelf}
                  onClick={() => open({ kind: 'status', status: 'deactivated' })}
                >
                  {t('admin.common.deactivate')}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn--primary"
                disabled={isSelf}
                onClick={() => open({ kind: 'status', status: 'active' })}
              >
                {t('admin.staff.reactivate')}
              </button>
            )}
          </div>
        </section>

        <section className="card stack card--danger" aria-labelledby="delete-title">
          <h2 id="delete-title" className="section-title">
            {t('admin.delete.staffSection')}
          </h2>
          <p className="text-sm muted">{t('admin.delete.staffHelp')}</p>
          <div className="row">
            <button
              type="button"
              className="btn btn--danger-outline"
              disabled={isSelf}
              data-testid="delete-account"
              onClick={() => {
                setDialogError(null);
                setDeleting(true);
              }}
            >
              {t('admin.delete.action')}
            </button>
          </div>
        </section>

        <section className="card stack" aria-labelledby="sessions-title">
          <h2 id="sessions-title" className="section-title">
            {t('admin.staff.sectionSessions')}
          </h2>
          <dl className="details">
            <div>
              <dt>{t('admin.staff.lastSignIn')}</dt>
              <dd>
                {auth?.last_sign_in_at
                  ? formatDateTime(auth.last_sign_in_at)
                  : t('admin.staff.neverSignedIn')}
              </dd>
            </div>
            {staff.sessions_revoked_at && (
              <div>
                <dt>{t('admin.staff.lastRevoked')}</dt>
                <dd>{formatDateTime(staff.sessions_revoked_at)}</dd>
              </div>
            )}
          </dl>
          <div className="row">
            <button
              type="button"
              className="btn btn--secondary"
              disabled={isSelf || st !== 'active'}
              onClick={() => open({ kind: 'password' })}
              data-testid="new-password"
            >
              {t('admin.staff.newPassword')}
            </button>
            <button
              type="button"
              className="btn btn--secondary"
              disabled={isSelf}
              onClick={() => open({ kind: 'sessions' })}
            >
              {t('admin.staff.endSessions')}
            </button>
          </div>
        </section>
      </div>

      {deleting && (
        <PermanentDeleteDialog
          title={t('admin.delete.staffTitle', { name: staff.full_name })}
          intro={t('admin.delete.staffIntro', { name: staff.full_name })}
          consequences={[
            t('admin.delete.staffC1'),
            t('admin.delete.staffC2'),
            t('admin.delete.staffC3'),
            t('admin.delete.staffC4'),
          ]}
          name={staff.full_name}
          altNames={[staff.username]}
          busy={busy}
          error={dialogError ? t(dialogError) : null}
          onConfirm={(typed) => void remove(typed)}
          onClose={() => setDeleting(false)}
        />
      )}
      {pending && (
        <ConfirmDialog
          title={t(dt.title, { name: staff.full_name })}
          description={t(dt.body, { name: staff.full_name })}
          confirmLabel={t(dt.confirm)}
          danger={dt.danger}
          busy={busy}
          error={dialogError ? t(dialogError) : null}
          onConfirm={() => void confirm()}
          onClose={() => setPending(null)}
        >
          {pending.kind === 'status' && pending.status !== 'active' && (
            <TextField
              id="status-reason"
              label={t('admin.common.reason')}
              hint={t('admin.staff.reasonHint')}
              value={reason}
              onChange={setReason}
              required={pending.status === 'suspended'}
              multiline
              maxLength={500}
            />
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}

function InfoCard({ staff, onSaved }: { staff: StaffRow; onSaved: () => void }) {
  const { t } = useI18n();
  const [fullName, setFullName] = useState(staff.full_name);
  const [phone, setPhone] = useState(staff.phone ?? '');
  const [username, setUsername] = useState(staff.username);
  const [errors, setErrors] = useState<Partial<Record<'name' | 'username' | 'phone', MessageKey>>>(
    {},
  );
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);

  const changed =
    fullName.trim() !== staff.full_name ||
    (phone.trim() || null) !== staff.phone ||
    normalizeUsername(username) !== staff.username;

  const save = async () => {
    const v: typeof errors = {};
    if (!fullName.trim()) v.name = 'admin.validation.required';
    else if (fullName.trim().length > 200) v.name = 'admin.validation.tooLong';
    if (phone.trim().length > 40) v.phone = 'admin.validation.tooLong';
    const usernameError = validateUsername(username);
    if (usernameError) v.username = usernameError;
    setErrors(v);
    if (Object.keys(v).length) return;
    setBusy(true);
    setError(null);
    // Username changes are administrator-only (database guard trigger, unique index).
    const { error: e } = await getSupabase()
      .from('profiles')
      .update({
        full_name: fullName.trim(),
        phone: phone.trim() || null,
        username: normalizeUsername(username),
      })
      .eq('id', staff.id);
    setBusy(false);
    if (e) {
      setError(e.code === '23505' ? 'admin.errors.usernameExists' : dbErrorKey(e));
      return;
    }
    onSaved();
  };

  return (
    <form
      className="card stack"
      aria-labelledby="info-title"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h2 id="info-title" className="section-title">
        {t('admin.staff.sectionInfo')}
      </h2>
      {error && <Alert kind="error">{t(error)}</Alert>}
      <div className="form-grid form-grid--2">
        <div className="form-grid__wide">
          <TextField
            id="staff-name"
            label={t('admin.staff.fullName')}
            value={fullName}
            onChange={setFullName}
            required
            maxLength={200}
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
          error={errors.phone ? t(errors.phone) : null}
        />
      </div>
      <div className="form-actions">
        <button type="submit" className="btn btn--primary" disabled={busy || !changed}>
          {busy ? t('admin.common.saving') : t('admin.common.save')}
        </button>
      </div>
    </form>
  );
}

function AccessCard({
  staff,
  assigned,
  condominiums,
  disabled,
  onSaved,
}: {
  staff: StaffRow;
  assigned: Set<string>;
  condominiums: { id: string; name: string; is_active: boolean }[];
  disabled: boolean;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const [access, setAccess] = useState<AccessValue>({
    role: staff.role,
    scope: staff.condominium_scope,
    condominiumIds: new Set(assigned),
  });
  const [fieldError, setFieldError] = useState<MessageKey | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);

  const scope = effectiveScope(access);
  const ids = scope === 'assigned' ? access.condominiumIds : new Set<string>();
  const changed =
    access.role !== staff.role ||
    scope !== staff.condominium_scope ||
    ids.size !== assigned.size ||
    [...ids].some((id) => !assigned.has(id));

  const save = async () => {
    const v = validateAccess(access);
    setFieldError(v);
    if (v) return;
    setBusy(true);
    setError(null);
    const { error: e } = await getSupabase().rpc('admin_set_staff_access', {
      p_user_id: staff.id,
      p_role: access.role,
      p_scope: scope,
      p_condominium_ids: [...ids],
    });
    setBusy(false);
    if (e) setError(dbErrorKey(e));
    else onSaved();
  };

  // Effective permissions, derived from the SAVED role and scope.
  const accessible =
    staff.condominium_scope === 'all' ? null : condominiums.filter((c) => assigned.has(c.id));
  const permKey =
    staff.role === 'admin'
      ? 'admin.staff.perm.admin'
      : staff.role === 'supervisor'
        ? staff.condominium_scope === 'all'
          ? 'admin.staff.perm.supervisorAll'
          : 'admin.staff.perm.supervisor'
        : staff.condominium_scope === 'all'
          ? 'admin.staff.perm.coordinatorAll'
          : 'admin.staff.perm.coordinatorAssigned';

  return (
    <>
      <section
        className="card stack"
        aria-labelledby="perm-title"
        data-testid="effective-permissions"
      >
        <h2 id="perm-title" className="section-title">
          {t('admin.staff.sectionPermissions')}
        </h2>
        <p className="text-secondary">{t(permKey)}</p>
        <div className="stack stack--sm">
          <span className="field__label">{t('admin.staff.accessList')}</span>
          {accessible === null ? (
            <p className="text-sm">
              {t('scope.all')} — <span className="muted">{t('home.condominiumsAllNote')}</span>
            </p>
          ) : accessible.length === 0 ? (
            <p className="text-sm muted">{t('admin.staff.noAccess')}</p>
          ) : (
            <div className="chips">
              {accessible.map((c) => (
                <Link key={c.id} className="badge" to={`/admin/condominiums/${c.id}`}>
                  {c.name}
                  {!c.is_active && ` (${t('admin.status.inactive')})`}
                </Link>
              ))}
            </div>
          )}
        </div>
      </section>

      <form
        className="card stack"
        aria-labelledby="access-title"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <h2 id="access-title" className="section-title">
          {t('admin.staff.sectionAccess')}
        </h2>
        {error && <Alert kind="error">{t(error)}</Alert>}
        <StaffAccessFields
          value={access}
          onChange={setAccess}
          condominiums={condominiums}
          disabled={disabled}
          error={fieldError}
        />
        <p className="text-sm muted">{t('admin.staff.accessHelp')}</p>
        <div className="form-actions">
          <button
            type="submit"
            className="btn btn--primary"
            disabled={disabled || busy || !changed}
          >
            {busy ? t('admin.common.saving') : t('admin.staff.saveAccess')}
          </button>
        </div>
      </form>
    </>
  );
}
