import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { isDemoMode } from '../demo/config';
import { useI18n } from '../i18n/I18nProvider';
import type { AppRole } from '../auth/types';
import { getSupabase } from '../lib/supabase';
import { unwrap, useLoad } from '../lib/useLoad';
import {
  EmptyState,
  LoadError,
  LoadingBlock,
  PageHeader,
  StatusBadge,
} from '../components/AdminUi';
import { Icon } from '../components/Icon';
import { STAFF_COLUMNS, matches, staffState, type StaffAuthStatus, type StaffRow } from './types';

interface TeamData {
  staff: StaffRow[];
  assignments: Map<string, number>;
  auth: Map<string, StaffAuthStatus>;
}

async function loadTeam(): Promise<TeamData> {
  const sb = getSupabase();
  const [p, a, s] = await Promise.all([
    sb.from('profiles').select(STAFF_COLUMNS).order('full_name'),
    sb.from('user_condominiums').select('user_id'),
    sb.rpc('admin_staff_auth_status'),
  ]);
  const assignments = new Map<string, number>();
  for (const r of unwrap(a) as { user_id: string }[])
    assignments.set(r.user_id, (assignments.get(r.user_id) ?? 0) + 1);
  return {
    staff: unwrap(p) as StaffRow[],
    assignments,
    auth: new Map((unwrap(s) as StaffAuthStatus[]).map((r) => [r.user_id, r])),
  };
}

type RoleFilter = AppRole | 'all';
type StatusFilter = 'active' | 'suspended' | 'deactivated' | 'all';

export function TeamPage() {
  const { t } = useI18n();
  const { state, reload } = useLoad(loadTeam, []);
  const [query, setQuery] = useState('');
  const [role, setRole] = useState<RoleFilter>('all');
  const [status, setStatus] = useState<StatusFilter>('all');

  const rows = useMemo(() => {
    if (state.status !== 'ready') return [];
    return state.data.staff.filter(
      (s) =>
        (role === 'all' || s.role === role) &&
        (status === 'all' || staffState(s) === status) &&
        (!query || matches(`${s.full_name} ${s.email}`, query)),
    );
  }, [state, query, role, status]);

  return (
    <div className="page">
      <PageHeader
        title={t('admin.team.title')}
        subtitle={t('admin.team.subtitle')}
        actions={
          isDemoMode() ? (
            <span className="badge" data-testid="demo-accounts-disabled">
              {t('demo.accountsDisabled')}
            </span>
          ) : (
            <Link className="btn btn--primary" to="/admin/team/new">
              <Icon name="plus" />
              {t('admin.team.invite')}
            </Link>
          )
        }
      />
      {state.status === 'loading' && <LoadingBlock />}
      {state.status === 'error' && <LoadError onRetry={reload} />}
      {state.status === 'ready' && state.data.staff.length === 0 && (
        <EmptyState icon="users" title={t('admin.team.empty')} />
      )}
      {state.status === 'ready' && state.data.staff.length > 0 && (
        <>
          <div className="toolbar">
            <input
              className="input"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('admin.team.searchPlaceholder')}
              aria-label={t('admin.common.search')}
            />
            <select
              className="input"
              value={role}
              onChange={(e) => setRole(e.target.value as RoleFilter)}
              aria-label={t('admin.team.filterRole')}
            >
              <option value="all">{t('admin.team.allRoles')}</option>
              <option value="admin">{t('roles.admin')}</option>
              <option value="coordinator">{t('roles.coordinator')}</option>
              <option value="supervisor">{t('roles.supervisor')}</option>
            </select>
            <select
              className="input"
              value={status}
              onChange={(e) => setStatus(e.target.value as StatusFilter)}
              aria-label={t('admin.common.filterStatus')}
            >
              <option value="all">{t('admin.common.allStatuses')}</option>
              <option value="active">{t('admin.status.active')}</option>
              <option value="suspended">{t('admin.status.suspended')}</option>
              <option value="deactivated">{t('admin.status.deactivated')}</option>
            </select>
          </div>
          {rows.length === 0 ? (
            <p className="empty">{t('admin.common.noResults')}</p>
          ) : (
            <div className="table-wrap">
              <table className="table" data-testid="staff-table">
                <thead>
                  <tr>
                    <th>{t('admin.team.colName')}</th>
                    <th>{t('admin.team.colRole')}</th>
                    <th>{t('admin.team.colAccess')}</th>
                    <th>{t('admin.common.status')}</th>
                    <th>
                      <span className="visually-hidden">{t('admin.common.actions')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((s) => {
                    const st = staffState(s);
                    const pending = st === 'active' && !state.data.auth.get(s.id)?.confirmed_at;
                    return (
                      <tr key={s.id} data-inactive={st !== 'active'} data-email={s.email}>
                        <td className="table__cell--main">
                          <Link className="table__primary" to={`/admin/team/${s.id}`}>
                            {s.full_name}
                          </Link>
                          <span className="table__sub">{s.email}</span>
                        </td>
                        <td data-label={t('admin.team.colRole')}>{t(`roles.${s.role}`)}</td>
                        <td data-label={t('admin.team.colAccess')}>
                          {s.condominium_scope === 'all'
                            ? t('scope.all')
                            : t('admin.team.condominiumsCount', {
                                count: state.data.assignments.get(s.id) ?? 0,
                              })}
                        </td>
                        <td data-label={t('admin.common.status')}>
                          <span className="row">
                            <StatusBadge kind={st} />
                            {pending && <StatusBadge kind="pending" />}
                          </span>
                        </td>
                        <td className="table__actions">
                          <Link className="btn btn--secondary btn--sm" to={`/admin/team/${s.id}`}>
                            {t('admin.common.manage')}
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
