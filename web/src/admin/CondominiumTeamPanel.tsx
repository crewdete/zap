import { isDemoMode } from '../demo/config';
import { useState } from 'react';
import { Link } from 'react-router';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { getSupabase } from '../lib/supabase';
import { dbErrorKey } from '../lib/dbErrors';
import { unwrap, useLoad } from '../lib/useLoad';
import { Alert } from '../components/Alert';
import { EmptyState, LoadError, LoadingBlock, StatusBadge } from '../components/AdminUi';
import { ConfirmDialog, Dialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import { STAFF_COLUMNS, staffState, type CondominiumRow, type StaffRow } from './types';

interface TeamData {
  staff: StaffRow[];
  assigned: Set<string>;
}

async function loadTeam(condominiumId: string): Promise<TeamData> {
  const sb = getSupabase();
  const [p, a] = await Promise.all([
    sb.from('profiles').select(STAFF_COLUMNS).order('full_name'),
    sb.from('user_condominiums').select('user_id').eq('condominium_id', condominiumId),
  ]);
  return {
    staff: unwrap(p) as StaffRow[],
    assigned: new Set(unwrap(a).map((r: { user_id: string }) => r.user_id)),
  };
}

/** Who can work in this condominium: assigned staff, plus everyone with global scope. */
export function CondominiumTeamPanel({ condominium }: { condominium: CondominiumRow }) {
  const demo = isDemoMode();
  const { t } = useI18n();
  const { state, reload } = useLoad(() => loadTeam(condominium.id), [condominium.id]);
  const [assigning, setAssigning] = useState(false);
  const [removing, setRemoving] = useState<StaffRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [notice, setNotice] = useState<MessageKey | null>(null);

  if (state.status === 'loading') return <LoadingBlock />;
  if (state.status === 'error') return <LoadError onRetry={reload} />;
  const { staff, assigned } = state.data;
  const assignedStaff = staff.filter((s) => assigned.has(s.id));
  const global = staff.filter((s) => s.condominium_scope === 'all' && s.is_active);
  const eligible = staff.filter(
    (s) => s.role !== 'admin' && s.condominium_scope === 'assigned' && !assigned.has(s.id),
  );

  const remove = async (s: StaffRow) => {
    setBusy(true);
    setError(null);
    const { error: e } = await getSupabase()
      .from('user_condominiums')
      .delete()
      .eq('user_id', s.id)
      .eq('condominium_id', condominium.id);
    setBusy(false);
    if (e) {
      setError(dbErrorKey(e));
      return;
    }
    setRemoving(null);
    setNotice('admin.team.removed');
    reload();
  };

  return (
    <div className="stack">
      {notice && <Alert kind="success">{t(notice)}</Alert>}
      <section className="stack" aria-labelledby="assigned-title">
        <div className="row row--between">
          <div>
            <h2 id="assigned-title" className="section-title">
              {t('admin.team.assignedTitle')}
            </h2>
            <p className="text-secondary text-sm">{t('admin.team.assignedHint')}</p>
          </div>
          {demo ? (
            <span className="badge" data-testid="demo-accounts-disabled">
              {t('demo.accountsDisabled')}
            </span>
          ) : (
            <button
              type="button"
              className="btn btn--primary"
              disabled={!condominium.is_active}
              onClick={() => setAssigning(true)}
            >
              <Icon name="plus" />
              {t('admin.team.assign')}
            </button>
          )}
        </div>
        {assignedStaff.length === 0 ? (
          <EmptyState icon="users" title={t('admin.team.assignedEmpty')} />
        ) : (
          <ul className="item-list" data-testid="assigned-staff">
            {assignedStaff.map((s) => (
              <li key={s.id}>
                <div className="item-list__main">
                  <Link className="table__primary" to={`/admin/team/${s.id}`}>
                    {s.full_name}
                  </Link>
                  <div className="item-list__meta">
                    {t(`roles.${s.role}`)} · {s.username}
                  </div>
                </div>
                <StatusBadge kind={staffState(s)} />
                {!demo && (
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => {
                      setError(null);
                      setRemoving(s);
                    }}
                  >
                    {t('admin.team.remove')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="stack stack--sm" aria-labelledby="global-title">
        <h2 id="global-title" className="section-title">
          {t('admin.team.globalTitle')}
        </h2>
        <p className="text-secondary text-sm">{t('admin.team.globalHint')}</p>
        <ul className="item-list">
          {global.map((s) => (
            <li key={s.id}>
              <div className="item-list__main">
                <Link className="table__primary" to={`/admin/team/${s.id}`}>
                  {s.full_name}
                </Link>
                <div className="item-list__meta">
                  {s.role === 'admin'
                    ? t('roles.admin')
                    : `${t(`roles.${s.role}`)} · ${t('scope.all')}`}
                </div>
              </div>
              <StatusBadge kind={staffState(s)} />
            </li>
          ))}
        </ul>
      </section>

      {assigning && (
        <AssignDialog
          condominium={condominium}
          eligible={eligible}
          onClose={() => setAssigning(false)}
          onSaved={() => {
            setAssigning(false);
            setNotice('admin.team.assigned');
            reload();
          }}
        />
      )}
      {removing && (
        <ConfirmDialog
          title={t('admin.team.removeTitle')}
          description={t('admin.team.removeBody', {
            name: removing.full_name,
            condominium: condominium.name,
          })}
          confirmLabel={t('admin.team.remove')}
          danger
          busy={busy}
          error={error ? t(error) : null}
          onConfirm={() => void remove(removing)}
          onClose={() => setRemoving(null)}
        />
      )}
    </div>
  );
}

function AssignDialog({
  condominium,
  eligible,
  onClose,
  onSaved,
}: {
  condominium: CondominiumRow;
  eligible: StaffRow[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  const submit = async () => {
    if (selected.size === 0) {
      setError('admin.team.selectSomeone');
      return;
    }
    setBusy(true);
    setError(null);
    const { error: e } = await getSupabase()
      .from('user_condominiums')
      .insert([...selected].map((user_id) => ({ user_id, condominium_id: condominium.id })));
    setBusy(false);
    if (e) setError(dbErrorKey(e));
    else onSaved();
  };

  return (
    <Dialog
      title={t('admin.team.assignTitle')}
      description={t('admin.team.assignBody', { condominium: condominium.name })}
      onClose={onClose}
      onSubmit={() => void submit()}
      testId="assign-dialog"
      footer={
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>
            {t('admin.common.cancel')}
          </button>
          <button
            type="submit"
            className="btn btn--primary"
            disabled={busy || eligible.length === 0}
          >
            {busy ? t('admin.common.saving') : t('admin.team.assign')}
          </button>
        </>
      }
    >
      {error && <Alert kind="error">{t(error)}</Alert>}
      {eligible.length === 0 ? (
        <p className="empty">{t('admin.team.assignEmpty')}</p>
      ) : (
        <div className="check-list">
          {eligible.map((s) => (
            <label key={s.id} className="choice">
              <input
                type="checkbox"
                checked={selected.has(s.id)}
                onChange={(e) => {
                  const next = new Set(selected);
                  if (e.target.checked) next.add(s.id);
                  else next.delete(s.id);
                  setSelected(next);
                }}
              />
              <span className="choice__text">
                <span className="choice__title">{s.full_name}</span>
                <span className="choice__hint">
                  {t(`roles.${s.role}`)} · {s.username}
                  {staffState(s) !== 'active' && ` · ${t(`admin.status.${staffState(s)}`)}`}
                </span>
              </span>
            </label>
          ))}
        </div>
      )}
    </Dialog>
  );
}
