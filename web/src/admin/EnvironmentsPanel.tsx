import { useState } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { getSupabase } from '../lib/supabase';
import { dbErrorKey } from '../lib/dbErrors';
import { unwrap, useLoad } from '../lib/useLoad';
import { Alert } from '../components/Alert';
import { EmptyState, LoadError, LoadingBlock, StatusBadge, TextField } from '../components/AdminUi';
import { ConfirmDialog, Dialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import { byName, type CondominiumRow, type EnvironmentRow } from './types';

interface TemplateOption {
  id: string;
  name: string;
  is_active: boolean;
}

interface PanelData {
  environments: EnvironmentRow[];
  templates: TemplateOption[];
  links: Map<string, Set<string>>; // environment → template ids
  qrCounts: Map<string, number>;
}

const ENV_COLUMNS =
  'id, condominium_id, name, location, resident_guidance, sort_order, is_active, archived_at';

async function loadPanel(condominiumId: string): Promise<PanelData> {
  const sb = getSupabase();
  const [e, t, l, q] = await Promise.all([
    sb
      .from('environments')
      .select(ENV_COLUMNS)
      .eq('condominium_id', condominiumId)
      .order('sort_order')
      .order('name'),
    sb.from('qr_templates').select('id, name, is_active'),
    sb
      .from('qr_template_environments')
      .select('template_id, environment_id')
      .eq('condominium_id', condominiumId),
    sb.from('qr_codes').select('environment_id').eq('condominium_id', condominiumId),
  ]);
  const links = new Map<string, Set<string>>();
  for (const r of unwrap(l)) {
    if (!links.has(r.environment_id)) links.set(r.environment_id, new Set());
    links.get(r.environment_id)!.add(r.template_id);
  }
  const qrCounts = new Map<string, number>();
  for (const r of unwrap(q))
    qrCounts.set(r.environment_id, (qrCounts.get(r.environment_id) ?? 0) + 1);
  return {
    environments: unwrap(e),
    templates: unwrap(t).sort(byName),
    links,
    qrCounts,
  };
}

/**
 * Environments of one condominium (Condominium → Environment). Names are free text; the
 * manual order is the order residents and staff will see them.
 */
export function EnvironmentsPanel({ condominium }: { condominium: CondominiumRow }) {
  const { t, formatNumber } = useI18n();
  const { state, reload } = useLoad(() => loadPanel(condominium.id), [condominium.id]);
  const [editing, setEditing] = useState<EnvironmentRow | 'new' | null>(null);
  const [toggling, setToggling] = useState<EnvironmentRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [notice, setNotice] = useState<MessageKey | null>(null);
  // A reorder is index-based: block further moves until the saved order has been reloaded,
  // otherwise a quick second click would act on the stale list.
  const [reorderedFrom, setReorderedFrom] = useState<typeof state | null>(null);
  const reordering = reorderedFrom === state;

  if (state.status === 'loading') return <LoadingBlock />;
  if (state.status === 'error') return <LoadError onRetry={reload} />;
  const { environments, templates, links, qrCounts } = state.data;
  const templateName = new Map(templates.map((tp) => [tp.id, tp.name]));

  const move = async (index: number, delta: -1 | 1) => {
    const order = [...environments];
    const [item] = order.splice(index, 1);
    order.splice(index + delta, 0, item!);
    setReorderedFrom(state);
    setError(null);
    const sb = getSupabase();
    // Renumber in steps of 10 so later inserts can go in between.
    const updates = order
      .map((env, i) => ({ env, sort: (i + 1) * 10 }))
      .filter(({ env, sort }) => env.sort_order !== sort);
    for (const { env, sort } of updates) {
      const { error: e } = await sb
        .from('environments')
        .update({ sort_order: sort })
        .eq('id', env.id);
      if (e) {
        setError(dbErrorKey(e));
        break;
      }
    }
    reload();
  };

  const toggle = async (env: EnvironmentRow) => {
    setBusy(true);
    setError(null);
    const { error: e } = await getSupabase()
      .from('environments')
      .update(
        env.is_active
          ? { is_active: false, archived_at: new Date().toISOString() }
          : { is_active: true, archived_at: null },
      )
      .eq('id', env.id);
    setBusy(false);
    if (e) {
      setError(dbErrorKey(e));
      return;
    }
    setToggling(null);
    setNotice(env.is_active ? 'admin.environments.deactivated' : 'admin.environments.activated');
    reload();
  };

  return (
    <section className="stack" aria-labelledby="environments-title">
      <div className="row row--between">
        <div>
          <h2 id="environments-title" className="section-title">
            {t('admin.environments.title')}
          </h2>
          <p className="text-secondary text-sm">{t('admin.environments.subtitle')}</p>
        </div>
        <button
          type="button"
          className="btn btn--primary"
          disabled={!condominium.is_active}
          title={condominium.is_active ? undefined : t('admin.environments.inactiveCondominium')}
          onClick={() => setEditing('new')}
        >
          <Icon name="plus" />
          {t('admin.environments.new')}
        </button>
      </div>
      {notice && <Alert kind="success">{t(notice)}</Alert>}
      {error && !toggling && <Alert kind="error">{t(error)}</Alert>}

      {environments.length === 0 ? (
        <EmptyState
          icon="building"
          title={t('admin.environments.empty')}
          body={t('admin.environments.emptyBody')}
        />
      ) : (
        <ul className="item-list" data-testid="environment-list">
          {environments.map((env, i) => {
            const linked = [...(links.get(env.id) ?? [])]
              .map((id) => templateName.get(id) ?? '')
              .filter(Boolean)
              .sort();
            return (
              <li key={env.id} data-testid="environment-item" data-inactive={!env.is_active}>
                <span className="order-btns">
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t('admin.common.moveUp', { name: env.name })}
                    disabled={i === 0 || reordering}
                    onClick={() => void move(i, -1)}
                  >
                    <Icon name="arrowUp" className="icon icon--sm" />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t('admin.common.moveDown', { name: env.name })}
                    disabled={i === environments.length - 1 || reordering}
                    onClick={() => void move(i, 1)}
                  >
                    <Icon name="arrowDown" className="icon icon--sm" />
                  </button>
                </span>
                <div className="item-list__main">
                  <div className="row">
                    <span className="item-list__title">{env.name}</span>
                    {!env.is_active && <StatusBadge kind="inactive" />}
                  </div>
                  <div className="item-list__meta">
                    {[
                      env.location,
                      t('admin.environments.qrCount', {
                        count: formatNumber(qrCounts.get(env.id) ?? 0),
                      }),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                  <div className="chips chips--spaced">
                    {linked.length === 0 ? (
                      <span className="badge badge--orange">
                        {t('admin.environments.noLinkedTemplates')}
                      </span>
                    ) : (
                      linked.map((name) => (
                        <span key={name} className="badge">
                          {name}
                        </span>
                      ))
                    )}
                  </div>
                </div>
                <div className="item-list__actions">
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => setEditing(env)}
                  >
                    {t('admin.common.edit')}
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    disabled={!env.is_active && !condominium.is_active}
                    onClick={() => {
                      setError(null);
                      setToggling(env);
                    }}
                  >
                    {t(env.is_active ? 'admin.common.deactivate' : 'admin.common.activate')}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {editing && (
        <EnvironmentDialog
          condominiumId={condominium.id}
          environment={editing === 'new' ? undefined : editing}
          nextSortOrder={(environments.at(-1)?.sort_order ?? 0) + 10}
          templates={templates}
          linked={editing === 'new' ? new Set() : (links.get(editing.id) ?? new Set())}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setNotice('admin.environments.saved');
            reload();
          }}
        />
      )}
      {toggling && (
        <ConfirmDialog
          title={t(
            toggling.is_active
              ? 'admin.environments.deactivateTitle'
              : 'admin.environments.activateTitle',
            { name: toggling.name },
          )}
          description={t(
            toggling.is_active
              ? 'admin.environments.deactivateBody'
              : 'admin.environments.activateBody',
          )}
          confirmLabel={t(toggling.is_active ? 'admin.common.deactivate' : 'admin.common.activate')}
          danger={toggling.is_active}
          busy={busy}
          error={error ? t(error) : null}
          onConfirm={() => void toggle(toggling)}
          onClose={() => setToggling(null)}
        />
      )}
    </section>
  );
}

function EnvironmentDialog({
  condominiumId,
  environment,
  nextSortOrder,
  templates,
  linked,
  onClose,
  onSaved,
}: {
  condominiumId: string;
  environment?: EnvironmentRow;
  nextSortOrder: number;
  templates: TemplateOption[];
  linked: Set<string>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(environment?.name ?? '');
  const [location, setLocation] = useState(environment?.location ?? '');
  const [guidance, setGuidance] = useState(environment?.resident_guidance ?? '');
  const [selected, setSelected] = useState<Set<string>>(() => new Set(linked));
  const [errors, setErrors] = useState<
    Partial<Record<'name' | 'location' | 'guidance', MessageKey>>
  >({});
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);

  // Inactive templates cannot be newly linked; existing links to them stay visible.
  const options = templates.filter((tp) => tp.is_active || linked.has(tp.id));

  const submit = async () => {
    const v: typeof errors = {};
    if (!name.trim()) v.name = 'admin.validation.required';
    else if (name.trim().length > 120) v.name = 'admin.validation.tooLong';
    if (location.trim().length > 200) v.location = 'admin.validation.tooLong';
    if (guidance.trim().length > 2000) v.guidance = 'admin.validation.tooLong';
    setErrors(v);
    if (Object.keys(v).length) return;
    setBusy(true);
    setError(null);
    const sb = getSupabase();
    const values = {
      name: name.trim(),
      location: location.trim() || null,
      resident_guidance: guidance.trim() || null,
    };
    let envId = environment?.id;
    if (environment) {
      const { error: e } = await sb.from('environments').update(values).eq('id', environment.id);
      if (e) return fail(e.code === '23505' ? 'admin.environments.duplicate' : dbErrorKey(e));
    } else {
      const { data, error: e } = await sb
        .from('environments')
        .insert({ ...values, condominium_id: condominiumId, sort_order: nextSortOrder })
        .select('id')
        .single<{ id: string }>();
      if (e) return fail(e.code === '23505' ? 'admin.environments.duplicate' : dbErrorKey(e));
      envId = data.id;
    }
    const add = [...selected].filter((id) => !linked.has(id));
    const remove = [...linked].filter((id) => !selected.has(id));
    if (add.length) {
      const { error: e } = await sb
        .from('qr_template_environments')
        .insert(add.map((template_id) => ({ template_id, environment_id: envId })));
      if (e) return fail(dbErrorKey(e));
    }
    for (const template_id of remove) {
      const { error: e } = await sb
        .from('qr_template_environments')
        .delete()
        .eq('template_id', template_id)
        .eq('environment_id', envId!);
      if (e) return fail(e.code === '23503' ? 'admin.environments.unlinkInUse' : dbErrorKey(e));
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
        <div className="form-grid__wide">
          <TextField
            id="environment-guidance"
            label={t('admin.environments.guidance')}
            hint={t('admin.environments.guidanceHint')}
            value={guidance}
            onChange={setGuidance}
            multiline
            rows={4}
            maxLength={2000}
            error={errors.guidance ? t(errors.guidance) : null}
          />
        </div>
      </div>
      <fieldset className="fieldset">
        <legend>{t('admin.environments.templates')}</legend>
        <p className="field__hint">{t('admin.environments.templatesHint')}</p>
        {options.length === 0 ? (
          <p className="empty text-sm">{t('admin.environments.noTemplates')}</p>
        ) : (
          <div className="check-list check-list--2">
            {options.map((tp) => (
              <label key={tp.id} className="choice">
                <input
                  type="checkbox"
                  checked={selected.has(tp.id)}
                  disabled={!tp.is_active && !selected.has(tp.id)}
                  onChange={(e) => {
                    const next = new Set(selected);
                    if (e.target.checked) next.add(tp.id);
                    else next.delete(tp.id);
                    setSelected(next);
                  }}
                />
                <span className="choice__text">
                  <span className="choice__title">{tp.name}</span>
                  {!tp.is_active && (
                    <span className="choice__hint">{t('admin.status.inactive')}</span>
                  )}
                </span>
              </label>
            ))}
          </div>
        )}
      </fieldset>
    </Dialog>
  );
}
