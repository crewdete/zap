import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { callAdminUsers } from '../lib/adminUsers';
import { PermanentDeleteDialog } from './PermanentDeleteDialog';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { getSupabase } from '../lib/supabase';
import { dbErrorKey } from '../lib/dbErrors';
import { unwrap, useLoad } from '../lib/useLoad';
import { Alert } from '../components/Alert';
import { LoadError, LoadingBlock, PageHeader, StatusBadge, Tabs } from '../components/AdminUi';
import { ConfirmDialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import { CondominiumDialog } from './CondominiumsPage';
import { CondominiumTeamPanel } from './CondominiumTeamPanel';
import { QrCodeList } from './QrCodeList';
import { CondominiumStructurePanel } from './CondominiumStructurePanel';
import type { Structure } from '../lib/structure';
import type { CondominiumRow } from './types';

type Tab = 'structure' | 'team' | 'qr';

async function loadCondominium(id: string): Promise<CondominiumRow | null> {
  return unwrap(
    await getSupabase()
      .from('condominiums')
      .select('id, name, address, is_active, archived_at, created_at')
      .eq('id', id)
      .maybeSingle<CondominiumRow>(),
  );
}

/** The condominium's Master QR Code (BR-114), created with the condominium. */
async function loadMasterQrId(condominiumId: string): Promise<string | null> {
  const row = unwrap(
    await getSupabase()
      .from('qr_codes')
      .select('id')
      .eq('condominium_id', condominiumId)
      .eq('scope', 'condominium')
      .maybeSingle<{ id: string }>(),
  );
  return row?.id ?? null;
}

export function CondominiumDetailPage() {
  const { id = '' } = useParams();
  const { t, formatDateTime } = useI18n();
  const { state, reload } = useLoad(() => loadCondominium(id), [id]);
  const { state: master } = useLoad(() => loadMasterQrId(id), [id]);
  const masterId = master.status === 'ready' ? master.data : null;
  const [tab, setTab] = useState<Tab>('structure');
  const [editing, setEditing] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const [deleting, setDeleting] = useState(false);
  const navigate = useNavigate();
  // Unsaved structure edits survive tab switches and name/address edits (reloads).
  const [draft, setDraft] = useState<{ id: string; structure: Structure } | null>(null);

  const back = { to: '/admin/condominiums', label: t('admin.condominiums.title') };
  if (state.status === 'loading') return <LoadingBlock />;
  if (state.status === 'error')
    return (
      <div className="page">
        <PageHeader title={t('admin.condominiums.title')} back={back} />
        <LoadError onRetry={reload} />
      </div>
    );
  const c = state.data;
  if (!c)
    return (
      <div className="page">
        <PageHeader title={t('admin.condominiums.notFound')} back={back} />
      </div>
    );

  const toggle = async () => {
    setBusy(true);
    setError(null);
    const { error: e } = await getSupabase()
      .from('condominiums')
      .update(
        c.is_active
          ? { is_active: false, archived_at: new Date().toISOString() }
          : { is_active: true, archived_at: null },
      )
      .eq('id', c.id);
    setBusy(false);
    if (e) {
      setError(dbErrorKey(e));
      return;
    }
    setToggling(false);
    setNotice(c.is_active ? 'admin.condominiums.deactivated' : 'admin.condominiums.activated');
    reload();
  };

  const remove = async (typed: string) => {
    setBusy(true);
    setError(null);
    const r = await callAdminUsers({
      action: 'delete_condominium',
      condominium_id: c.id,
      confirm: typed,
    });
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    void navigate('/admin/condominiums', { state: { deleted: c.name } });
  };

  return (
    <div className="page">
      <PageHeader
        back={back}
        title={c.name}
        badge={<StatusBadge kind={c.is_active ? 'active' : 'inactive'} />}
        subtitle={
          <>
            {c.address && <span>{c.address} · </span>}
            <span className="muted">
              {t('admin.common.createdAt', { date: formatDateTime(c.created_at) })}
            </span>
          </>
        }
        actions={
          <>
            <button type="button" className="btn btn--secondary" onClick={() => setEditing(true)}>
              <Icon name="edit" />
              {t('admin.common.edit')}
            </button>
            {masterId && (
              <Link
                className="btn btn--secondary"
                to={`/admin/qr-codes/${masterId}`}
                aria-label={t('admin.qr.openMasterLabel', { name: c.name })}
                data-testid="open-master-qr"
              >
                <Icon name="qr" />
                {t('admin.qr.openMaster')}
              </Link>
            )}
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => {
                setError(null);
                setToggling(true);
              }}
            >
              {t(c.is_active ? 'admin.common.deactivate' : 'admin.common.activate')}
            </button>
            <button
              type="button"
              className="btn btn--danger-outline"
              data-testid="delete-condominium"
              onClick={() => {
                setError(null);
                setDeleting(true);
              }}
            >
              <Icon name="trash" />
              {t('admin.delete.action')}
            </button>
          </>
        }
      />
      <div className="stack">
        {notice && <Alert kind="success">{t(notice)}</Alert>}
        {!c.is_active && (
          <Alert kind="info">
            {t('admin.condominiums.inactiveNote', {
              date: c.archived_at ? formatDateTime(c.archived_at) : '—',
            })}
          </Alert>
        )}
        <div>
          <Tabs<Tab>
            label={t('admin.condominiums.sections')}
            current={tab}
            onChange={setTab}
            tabs={[
              { id: 'structure', label: t('admin.condominiums.tabStructure') },
              { id: 'team', label: t('admin.condominiums.tabTeam') },
              { id: 'qr', label: t('admin.condominiums.tabQrCodes') },
            ]}
          />
          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
            {tab === 'structure' && (
              <CondominiumStructurePanel
                condominium={c}
                draft={draft?.id === c.id ? draft.structure : null}
                onDraftChange={(structure) => setDraft(structure ? { id: c.id, structure } : null)}
              />
            )}
            {tab === 'team' && <CondominiumTeamPanel condominium={c} />}
            {tab === 'qr' && <QrCodeList condominium={c} />}
          </div>
        </div>
      </div>

      {editing && (
        <CondominiumDialog
          condominium={c}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setNotice('admin.common.saved');
            reload();
          }}
        />
      )}
      {deleting && (
        <PermanentDeleteDialog
          title={t('admin.delete.condominiumTitle', { name: c.name })}
          intro={t('admin.delete.condominiumIntro', { name: c.name })}
          consequences={[
            t('admin.delete.condominiumC1'),
            t('admin.delete.condominiumC2'),
            t('admin.delete.condominiumC3'),
            t('admin.delete.condominiumC4'),
          ]}
          name={c.name}
          busy={busy}
          error={error ? t(error) : null}
          onConfirm={(typed) => void remove(typed)}
          onClose={() => setDeleting(false)}
        />
      )}
      {toggling && (
        <ConfirmDialog
          title={t(
            c.is_active ? 'admin.condominiums.deactivateTitle' : 'admin.condominiums.activateTitle',
          )}
          description={t(
            c.is_active ? 'admin.condominiums.deactivateBody' : 'admin.condominiums.activateBody',
          )}
          confirmLabel={t(c.is_active ? 'admin.common.deactivate' : 'admin.common.activate')}
          danger={c.is_active}
          busy={busy}
          error={error ? t(error) : null}
          onConfirm={() => void toggle()}
          onClose={() => setToggling(false)}
        />
      )}
    </div>
  );
}
