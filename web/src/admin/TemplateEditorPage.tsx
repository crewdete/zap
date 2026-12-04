import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { getSupabase } from '../lib/supabase';
import { dbErrorKey } from '../lib/dbErrors';
import { unwrap, useLoad } from '../lib/useLoad';
import {
  EMPTY_CONTENT,
  MANIFESTATION_CATEGORIES,
  TEMPLATE_FIELDS,
  contentFromDefinition,
  definitionFromContent,
  sameDefinition,
  validateContent,
  type TemplateContent,
  type TemplateDefinition,
  type TemplateFieldKey,
} from '../lib/templateDefinition';
import { Alert } from '../components/Alert';
import { LoadError, LoadingBlock, PageHeader, StatusBadge, TextField } from '../components/AdminUi';
import { ConfirmDialog, Dialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import type { TemplateRow, TemplateVersionRow } from './types';

interface LinkRow {
  environment_id: string;
  environmentName: string;
  condominiumName: string;
}

interface EditorData {
  template: TemplateRow | null;
  versions: TemplateVersionRow[];
  links: LinkRow[];
  qrCount: number;
  environments: { id: string; name: string; condominium_id: string; condominiumName: string }[];
}

async function loadEditor(id: string): Promise<EditorData> {
  const sb = getSupabase();
  const [t, v, l, q, e, c] = await Promise.all([
    sb
      .from('qr_templates')
      .select('id, name, description, is_active, current_version_id, created_at, updated_at')
      .eq('id', id)
      .maybeSingle<TemplateRow>(),
    sb
      .from('qr_template_versions')
      .select(
        'id, template_id, version_number, definition, apply_mode, qr_codes_updated, created_at, created_by',
      )
      .eq('template_id', id)
      .order('version_number', { ascending: false }),
    sb.from('qr_template_environments').select('environment_id').eq('template_id', id),
    sb.from('qr_codes').select('id', { count: 'exact', head: true }).eq('template_id', id),
    sb
      .from('environments')
      .select('id, name, condominium_id, is_active')
      .order('sort_order')
      .order('name'),
    sb.from('condominiums').select('id, name, is_active'),
  ]);
  if (q.error) throw q.error;
  const condos = new Map(
    unwrap(c).map((r: { id: string; name: string; is_active: boolean }) => [r.id, r]),
  );
  const envs = unwrap(e) as {
    id: string;
    name: string;
    condominium_id: string;
    is_active: boolean;
  }[];
  const envById = new Map(envs.map((r) => [r.id, r]));
  const links = (unwrap(l) as { environment_id: string }[])
    .map((r) => {
      const env = envById.get(r.environment_id);
      return {
        environment_id: r.environment_id,
        environmentName: env?.name ?? '',
        condominiumName: condos.get(env?.condominium_id ?? '')?.name ?? '',
      };
    })
    .sort((a, b) =>
      `${a.condominiumName} ${a.environmentName}`.localeCompare(
        `${b.condominiumName} ${b.environmentName}`,
        'pt-BR',
      ),
    );
  return {
    template: unwrap(t),
    versions: unwrap(v) as TemplateVersionRow[],
    links,
    qrCount: q.count ?? 0,
    environments: envs
      .filter((r) => r.is_active && condos.get(r.condominium_id)?.is_active)
      .map((r) => ({ ...r, condominiumName: condos.get(r.condominium_id)?.name ?? '' }))
      .sort((a, b) => a.condominiumName.localeCompare(b.condominiumName, 'pt-BR')),
  };
}

const FIELD_LABEL: Record<TemplateFieldKey, MessageKey> = {
  title: 'admin.templates.fields.title',
  intro: 'admin.templates.fields.intro',
  instructions: 'admin.templates.fields.instructions',
  contextual_guidance: 'admin.templates.fields.contextualGuidance',
  observation_label: 'admin.templates.fields.observationLabel',
  observation_help: 'admin.templates.fields.observationHelp',
  attachment_instructions: 'admin.templates.fields.attachmentInstructions',
  confirmation_message: 'admin.templates.fields.confirmationMessage',
};

const FIELD_HINT: Partial<Record<TemplateFieldKey, MessageKey>> = {
  title: 'admin.templates.hints.title',
  contextual_guidance: 'admin.templates.hints.contextualGuidance',
  observation_label: 'admin.templates.hints.observationLabel',
  attachment_instructions: 'admin.templates.hints.attachmentInstructions',
  confirmation_message: 'admin.templates.hints.confirmationMessage',
};

/** Create (`/admin/templates/new`) or edit a template; every content change is a new version. */
export function TemplateEditorPage() {
  const { id = 'new' } = useParams();
  if (id === 'new') return <TemplateEditor />;
  return <ExistingTemplate id={id} />;
}

function ExistingTemplate({ id }: { id: string }) {
  const { t } = useI18n();
  const { state, reload } = useLoad(() => loadEditor(id), [id]);
  const back = { to: '/admin/templates', label: t('admin.templates.title') };
  if (state.status === 'loading') return <LoadingBlock />;
  if (state.status === 'error')
    return (
      <div className="page">
        <PageHeader title={t('admin.templates.title')} back={back} />
        <LoadError onRetry={reload} />
      </div>
    );
  if (!state.data.template)
    return (
      <div className="page">
        <PageHeader title={t('admin.templates.notFound')} back={back} />
      </div>
    );
  // Remount the editor whenever a new version or metadata is saved, so its form starts clean.
  return (
    <TemplateEditor
      key={`${state.data.template.current_version_id}-${state.data.template.updated_at}`}
      data={state.data as EditorData & { template: TemplateRow }}
      reload={reload}
    />
  );
}

function TemplateEditor({
  data,
  reload,
}: {
  data?: EditorData & { template: TemplateRow };
  reload?: () => void;
}) {
  const { t, formatDateTime } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const template = data?.template;
  const current = data?.versions.find((v) => v.id === template?.current_version_id);
  const savedDefinition = useMemo<TemplateDefinition | null>(
    () => (current ? (current.definition as TemplateDefinition) : null),
    [current],
  );

  const [name, setName] = useState(template?.name ?? '');
  const [description, setDescription] = useState(template?.description ?? '');
  const [content, setContent] = useState<TemplateContent>(
    savedDefinition ? contentFromDefinition(savedDefinition) : EMPTY_CONTENT,
  );
  const [errors, setErrors] = useState<
    Partial<Record<TemplateFieldKey | 'name' | 'description', MessageKey>>
  >({});
  const [error, setError] = useState<MessageKey | null>(null);
  const [notice] = useState<string | null>(
    (location.state as { notice?: string } | null)?.notice ?? null,
  );
  const [busy, setBusy] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [linking, setLinking] = useState(false);
  const [toggling, setToggling] = useState(false);

  const definition = definitionFromContent(content);
  const contentChanged = !savedDefinition || !sameDefinition(definition, savedDefinition);
  const metaChanged =
    !!template &&
    (name.trim() !== template.name ||
      (description.trim() || null) !== (template.description ?? null));

  const validate = (): boolean => {
    const v: typeof errors = { ...validateContent(content) };
    if (!name.trim()) v.name = 'admin.validation.required';
    else if (name.trim().length > 120) v.name = 'admin.validation.tooLong';
    if (description.trim().length > 500) v.description = 'admin.validation.tooLong';
    setErrors(v);
    return Object.keys(v).length === 0;
  };

  const fail = (key: MessageKey) => {
    setBusy(false);
    setError(key);
  };

  const create = async () => {
    if (!validate()) return;
    setBusy(true);
    setError(null);
    const { data: newId, error: e } = await getSupabase().rpc('admin_create_template', {
      p_name: name.trim(),
      p_description: description.trim() || null,
      p_definition: definition,
    });
    if (e) return fail(e.code === '23505' ? 'admin.templates.duplicate' : dbErrorKey(e));
    navigate(`/admin/templates/${newId as string}`, {
      replace: true,
      state: { notice: t('admin.templates.created') },
    });
  };

  /** Saves metadata and, when the content changed, a new version (with the apply decision). */
  const save = async (mode: 'all_existing' | 'new_only' | null) => {
    if (!template || !data || !validate()) return;
    if (contentChanged && data.qrCount > 0 && mode === null) {
      setDeciding(true);
      return;
    }
    setBusy(true);
    setError(null);
    const sb = getSupabase();
    if (metaChanged) {
      const { error: e } = await sb
        .from('qr_templates')
        .update({ name: name.trim(), description: description.trim() || null })
        .eq('id', template.id);
      if (e) return fail(e.code === '23505' ? 'admin.templates.duplicate' : dbErrorKey(e));
    }
    let message = t('admin.common.saved');
    if (contentChanged) {
      const { data: n, error: e } = await sb.rpc('admin_save_template_version', {
        p_template_id: template.id,
        p_definition: definition,
        p_apply_mode: mode,
      });
      if (e) {
        setDeciding(false);
        return fail(dbErrorKey(e));
      }
      message =
        mode === 'all_existing'
          ? t('admin.templates.versionSavedAll', { n: n as number, count: data.qrCount })
          : mode === 'new_only'
            ? t('admin.templates.versionSavedNew', { n: n as number })
            : t('admin.templates.versionSaved', { n: n as number });
    }
    setBusy(false);
    setDeciding(false);
    navigate('.', { replace: true, state: { notice: message } });
    reload?.();
  };

  const toggle = async () => {
    if (!template) return;
    setBusy(true);
    setError(null);
    const { error: e } = await getSupabase()
      .from('qr_templates')
      .update(
        template.is_active
          ? { is_active: false, archived_at: new Date().toISOString() }
          : { is_active: true, archived_at: null },
      )
      .eq('id', template.id);
    setBusy(false);
    if (e) {
      setError(dbErrorKey(e));
      return;
    }
    setToggling(false);
    navigate('.', {
      replace: true,
      state: {
        notice: t(template.is_active ? 'admin.templates.deactivated' : 'admin.templates.activated'),
      },
    });
    reload?.();
  };

  const setField = (key: TemplateFieldKey, value: string) =>
    setContent((c) => ({ ...c, [key]: value }));

  const editable = !template || template.is_active;

  return (
    <div className="page">
      <PageHeader
        back={{ to: '/admin/templates', label: t('admin.templates.title') }}
        title={template ? template.name : t('admin.templates.new')}
        badge={
          template && (
            <span className="row">
              <StatusBadge kind={template.is_active ? 'active' : 'inactive'} />
              {current && (
                <span className="badge" data-testid="current-version">
                  {t('admin.templates.versionN', { n: current.version_number })}
                </span>
              )}
            </span>
          )
        }
        subtitle={template ? t('admin.templates.editSubtitle') : t('admin.templates.newSubtitle')}
        actions={
          template && (
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => {
                setError(null);
                setToggling(true);
              }}
            >
              {t(template.is_active ? 'admin.common.deactivate' : 'admin.common.activate')}
            </button>
          )
        }
      />
      <div className="stack">
        {notice && <Alert kind="success">{notice}</Alert>}
        {error && !deciding && !toggling && <Alert kind="error">{t(error)}</Alert>}
        {template && !template.is_active && (
          <Alert kind="info">{t('admin.templates.inactiveNote')}</Alert>
        )}

        <div className="editor">
          <form
            className="stack"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void (template ? save(null) : create());
            }}
          >
            <fieldset className="card card--fieldset stack" disabled={!editable}>
              <h2 className="section-title">{t('admin.templates.sectionMeta')}</h2>
              <TextField
                id="template-name"
                label={t('admin.templates.name')}
                hint={t('admin.templates.nameHint')}
                value={name}
                onChange={setName}
                required
                maxLength={120}
                error={errors.name ? t(errors.name) : null}
              />
              <TextField
                id="template-description"
                label={t('admin.templates.description')}
                value={description}
                onChange={setDescription}
                multiline
                rows={2}
                maxLength={500}
                error={errors.description ? t(errors.description) : null}
              />
            </fieldset>

            <fieldset className="card card--fieldset stack" disabled={!editable}>
              <h2 className="section-title">{t('admin.templates.sectionContent')}</h2>
              <p className="text-sm text-secondary">{t('admin.templates.contentHelp')}</p>
              {TEMPLATE_FIELDS.map((f) => (
                <TextField
                  key={f.key}
                  id={`template-${f.key}`}
                  label={t(FIELD_LABEL[f.key])}
                  hint={FIELD_HINT[f.key] ? t(FIELD_HINT[f.key]!) : undefined}
                  value={content[f.key]}
                  onChange={(v) => setField(f.key, v)}
                  required={f.required}
                  multiline={f.multiline}
                  rows={f.key === 'contextual_guidance' ? 5 : 3}
                  maxLength={f.max}
                  error={errors[f.key] ? t(errors[f.key]!) : null}
                />
              ))}
            </fieldset>

            {editable && (
              <div className="form-actions">
                {template && !contentChanged && !metaChanged && (
                  <span className="text-sm muted">{t('admin.templates.noChanges')}</span>
                )}
                <button
                  type="submit"
                  className="btn btn--primary"
                  disabled={busy || (!!template && !contentChanged && !metaChanged)}
                >
                  {busy
                    ? t('admin.common.saving')
                    : !template
                      ? t('admin.templates.create')
                      : contentChanged
                        ? t('admin.templates.saveVersion')
                        : t('admin.common.save')}
                </button>
              </div>
            )}
          </form>

          <aside className="editor__aside stack">
            <section className="card stack" aria-labelledby="categories-title">
              <h2 id="categories-title" className="section-title">
                {t('admin.templates.sectionCategories')}
              </h2>
              <ul className="category-list" data-testid="fixed-categories">
                {MANIFESTATION_CATEGORIES.map((c) => (
                  <li key={c.code}>
                    <Icon name="lock" className="icon icon--sm" />
                    {c.label}
                  </li>
                ))}
              </ul>
              <p className="text-sm muted">{t('admin.templates.categoriesNote')}</p>
            </section>

            <section className="card stack" aria-labelledby="preview-title">
              <h2 id="preview-title" className="section-title">
                {t('admin.templates.preview')}
              </h2>
              <TemplatePreview content={content} />
              <p className="text-sm muted">{t('admin.templates.previewNote')}</p>
            </section>
          </aside>
        </div>

        {data && template && (
          <div className="grid">
            <section className="card stack" aria-labelledby="links-title">
              <div className="row row--between">
                <h2 id="links-title" className="section-title">
                  {t('admin.templates.linksTitle')}
                </h2>
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  disabled={!template.is_active}
                  onClick={() => setLinking(true)}
                >
                  {t('admin.templates.manageLinks')}
                </button>
              </div>
              <p className="text-sm text-secondary">
                {t('admin.templates.usage', {
                  environments: data.links.length,
                  qrCodes: data.qrCount,
                })}
              </p>
              {data.links.length === 0 ? (
                <p className="empty text-sm">{t('admin.templates.linksEmpty')}</p>
              ) : (
                <ul className="simple-list" data-testid="template-links">
                  {data.links.map((l) => (
                    <li key={l.environment_id}>
                      <span className="dot" aria-hidden="true" />
                      <span>
                        {l.condominiumName} › <strong>{l.environmentName}</strong>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="card stack" aria-labelledby="history-title">
              <h2 id="history-title" className="section-title">
                {t('admin.templates.history')}
              </h2>
              <ul className="version-list" data-testid="version-history">
                {data.versions.map((v) => (
                  <li key={v.id} data-current={v.id === template.current_version_id}>
                    <div className="row row--between">
                      <strong>{t('admin.templates.versionN', { n: v.version_number })}</strong>
                      {v.id === template.current_version_id && (
                        <span className="badge badge--green">{t('admin.templates.current')}</span>
                      )}
                    </div>
                    <div className="text-secondary">{formatDateTime(v.created_at)}</div>
                    <div className="text-secondary" data-testid="apply-mode">
                      {v.apply_mode === 'initial'
                        ? t('admin.templates.applyInitial')
                        : v.apply_mode === 'all_existing'
                          ? t('admin.templates.applyAllDone', { count: v.qr_codes_updated })
                          : t('admin.templates.applyNewDone')}
                    </div>
                    <details>
                      <summary>{t('admin.templates.viewContent')}</summary>
                      <TemplatePreview content={contentFromDefinition(v.definition)} />
                    </details>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        )}
      </div>

      {deciding && data && current && (
        <ApplyDecisionDialog
          qrCount={data.qrCount}
          currentVersion={current.version_number}
          busy={busy}
          error={error}
          onClose={() => setDeciding(false)}
          onConfirm={(mode) => void save(mode)}
        />
      )}
      {linking && data && template && (
        <LinkEnvironmentsDialog
          templateId={template.id}
          environments={data.environments}
          linked={new Set(data.links.map((l) => l.environment_id))}
          onClose={() => setLinking(false)}
          onSaved={() => {
            setLinking(false);
            navigate('.', { replace: true, state: { notice: t('admin.templates.linksSaved') } });
            reload?.();
          }}
        />
      )}
      {toggling && template && (
        <ConfirmDialog
          title={t(
            template.is_active
              ? 'admin.templates.deactivateTitle'
              : 'admin.templates.activateTitle',
          )}
          description={t(
            template.is_active ? 'admin.templates.deactivateBody' : 'admin.templates.activateBody',
          )}
          confirmLabel={t(template.is_active ? 'admin.common.deactivate' : 'admin.common.activate')}
          danger={template.is_active}
          busy={busy}
          error={error ? t(error) : null}
          onConfirm={() => void toggle()}
          onClose={() => setToggling(false)}
        />
      )}
    </div>
  );
}

/** Simplified rendering of the resident form (the real public form is Phase 04). */
function TemplatePreview({ content }: { content: TemplateContent }) {
  const { t } = useI18n();
  return (
    <div className="preview" data-testid="template-preview">
      <p className="preview__title">{content.title || '—'}</p>
      {content.intro && <p>{content.intro}</p>}
      {content.instructions && <p className="text-secondary">{content.instructions}</p>}
      {content.contextual_guidance && (
        <p className="text-secondary">{content.contextual_guidance}</p>
      )}
      <span className="preview__label">{t('admin.templates.previewCategory')}</span>
      <ul className="category-list">
        {MANIFESTATION_CATEGORIES.map((c) => (
          <li key={c.code}>{c.label}</li>
        ))}
      </ul>
      <span className="preview__label">{content.observation_label || '—'}</span>
      {content.observation_help && <p className="muted">{content.observation_help}</p>}
      <div className="preview__fake-input" aria-hidden="true" />
      {content.attachment_instructions && (
        <p className="muted">{content.attachment_instructions}</p>
      )}
      <span className="preview__label">{t('admin.templates.previewConfirmation')}</span>
      <p>{content.confirmation_message || '—'}</p>
    </div>
  );
}

/** The explicit choice required when a template with linked QR Codes gets a new version. */
function ApplyDecisionDialog({
  qrCount,
  currentVersion,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  qrCount: number;
  currentVersion: number;
  busy: boolean;
  error: MessageKey | null;
  onClose: () => void;
  onConfirm: (mode: 'all_existing' | 'new_only') => void;
}) {
  const { t } = useI18n();
  // No default: the administrator must choose (never a silent change).
  const [mode, setMode] = useState<'all_existing' | 'new_only' | null>(null);
  return (
    <ConfirmDialog
      title={t('admin.templates.decisionTitle')}
      description={t('admin.templates.decisionBody', { count: qrCount })}
      confirmLabel={t('admin.templates.saveVersion')}
      busy={busy}
      confirmDisabled={!mode}
      error={error ? t(error) : null}
      onClose={onClose}
      onConfirm={() => mode && onConfirm(mode)}
    >
      <fieldset className="fieldset" data-testid="apply-decision">
        <legend className="visually-hidden">{t('admin.templates.decisionTitle')}</legend>
        <label className="choice">
          <input
            type="radio"
            name="apply-mode"
            value="all_existing"
            checked={mode === 'all_existing'}
            onChange={() => setMode('all_existing')}
          />
          <span className="choice__text">
            <span className="choice__title">{t('admin.templates.applyAllTitle')}</span>
            <span className="choice__hint">
              {t('admin.templates.applyAllHint', { count: qrCount })}
            </span>
          </span>
        </label>
        <label className="choice">
          <input
            type="radio"
            name="apply-mode"
            value="new_only"
            checked={mode === 'new_only'}
            onChange={() => setMode('new_only')}
          />
          <span className="choice__text">
            <span className="choice__title">{t('admin.templates.applyNewTitle')}</span>
            <span className="choice__hint">
              {t('admin.templates.applyNewHint', { n: currentVersion })}
            </span>
          </span>
        </label>
      </fieldset>
      <p className="text-sm muted">{t('admin.templates.decisionNote')}</p>
    </ConfirmDialog>
  );
}

function LinkEnvironmentsDialog({
  templateId,
  environments,
  linked,
  onClose,
  onSaved,
}: {
  templateId: string;
  environments: { id: string; name: string; condominiumName: string }[];
  linked: Set<string>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<Set<string>>(() => new Set(linked));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    const sb = getSupabase();
    const add = [...selected].filter((id) => !linked.has(id));
    const remove = [...linked].filter((id) => !selected.has(id));
    if (add.length) {
      const { error: e } = await sb
        .from('qr_template_environments')
        .insert(add.map((environment_id) => ({ template_id: templateId, environment_id })));
      if (e) {
        setBusy(false);
        setError(dbErrorKey(e));
        return;
      }
    }
    for (const environment_id of remove) {
      const { error: e } = await sb
        .from('qr_template_environments')
        .delete()
        .eq('template_id', templateId)
        .eq('environment_id', environment_id);
      if (e) {
        setBusy(false);
        setError(e.code === '23503' ? 'admin.environments.unlinkInUse' : dbErrorKey(e));
        return;
      }
    }
    setBusy(false);
    onSaved();
  };

  return (
    <Dialog
      title={t('admin.templates.manageLinks')}
      description={t('admin.templates.linksHint')}
      onClose={onClose}
      onSubmit={() => void submit()}
      wide
      testId="link-dialog"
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
      {environments.length === 0 ? (
        <p className="empty">
          {t('admin.templates.noEnvironments')}{' '}
          <Link to="/admin/condominiums">{t('nav.condominiums')}</Link>
        </p>
      ) : (
        <div className="check-list check-list--2">
          {environments.map((e) => (
            <label key={e.id} className="choice">
              <input
                type="checkbox"
                checked={selected.has(e.id)}
                onChange={(ev) => {
                  const next = new Set(selected);
                  if (ev.target.checked) next.add(e.id);
                  else next.delete(e.id);
                  setSelected(next);
                }}
              />
              <span className="choice__text">
                <span className="choice__title">{e.name}</span>
                <span className="choice__hint">{e.condominiumName}</span>
              </span>
            </label>
          ))}
        </div>
      )}
    </Dialog>
  );
}
