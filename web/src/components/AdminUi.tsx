import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { Alert } from './Alert';
import { Icon, type IconName } from './Icon';

/** Small building blocks shared by the administration pages. */

export function PageHeader({
  title,
  subtitle,
  back,
  actions,
  badge,
}: {
  title: string;
  subtitle?: ReactNode;
  back?: { to: string; label: string };
  actions?: ReactNode;
  badge?: ReactNode;
}) {
  return (
    <header className="page__header page__header--split">
      <div className="page__heading">
        {back && (
          <Link className="back-link" to={back.to}>
            <Icon name="chevronLeft" className="icon icon--sm" />
            {back.label}
          </Link>
        )}
        <div className="page__title-row">
          <h1 className="page__title">{title}</h1>
          {badge}
        </div>
        {subtitle && <p className="page__subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="page__actions">{actions}</div>}
    </header>
  );
}

export type StatusKind =
  'active' | 'inactive' | 'suspended' | 'deactivated' | 'pending' | 'outdated';

const STATUS_CLASS: Record<StatusKind, string> = {
  active: 'badge badge--green',
  inactive: 'badge',
  deactivated: 'badge',
  suspended: 'badge badge--red',
  pending: 'badge badge--blue',
  outdated: 'badge badge--orange',
};

export function StatusBadge({ kind, label }: { kind: StatusKind; label?: string }) {
  const { t } = useI18n();
  return (
    <span className={STATUS_CLASS[kind]} data-status={kind}>
      {label ?? t(`admin.status.${kind}`)}
    </span>
  );
}

export function EmptyState({
  icon,
  title,
  body,
  action,
}: {
  icon: IconName;
  title: string;
  body?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state" data-testid="empty-state">
      <span className="state-page__icon">
        <Icon name={icon} />
      </span>
      <p className="empty-state__title">{title}</p>
      {body && <p className="empty-state__body">{body}</p>}
      {action}
    </div>
  );
}

export function LoadingBlock() {
  const { t } = useI18n();
  return (
    <div className="loading-block">
      <div className="spinner" role="status" aria-label={t('common.loading')} />
    </div>
  );
}

export function LoadError({ onRetry, message }: { onRetry: () => void; message?: MessageKey }) {
  const { t } = useI18n();
  return (
    <div className="stack">
      <Alert kind="error">{t(message ?? 'admin.errors.load')}</Alert>
      <div>
        <button type="button" className="btn btn--secondary" onClick={onRetry}>
          {t('common.retry')}
        </button>
      </div>
    </div>
  );
}

export function Tabs<T extends string>({
  tabs,
  current,
  onChange,
  label,
}: {
  tabs: { id: T; label: string; count?: number }[];
  current: T;
  onChange: (id: T) => void;
  label: string;
}) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          id={`tab-${tab.id}`}
          aria-selected={tab.id === current}
          aria-controls={`panel-${tab.id}`}
          className="tabs__tab"
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
          {tab.count !== undefined && <span className="tabs__count">{tab.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Labelled text field with error + hint wiring. */
export function TextField({
  id,
  label,
  value,
  onChange,
  error,
  hint,
  required = false,
  multiline = false,
  maxLength,
  type = 'text',
  autoComplete,
  rows = 3,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
  hint?: string;
  required?: boolean;
  multiline?: boolean;
  maxLength?: number;
  type?: 'text' | 'email' | 'tel' | 'number';
  autoComplete?: string;
  rows?: number;
}) {
  const { t } = useI18n();
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null]
    .filter(Boolean)
    .join(' ');
  const common = {
    id,
    value,
    'aria-invalid': Boolean(error),
    'aria-describedby': describedBy || undefined,
    'aria-required': required || undefined,
    maxLength,
  };
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
        {!required && <span className="field__optional"> {t('admin.common.optional')}</span>}
      </label>
      {multiline ? (
        <textarea
          {...common}
          className="input textarea"
          rows={rows}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <input
          {...common}
          className="input"
          type={type}
          autoComplete={autoComplete}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {hint && (
        <span id={`${id}-hint`} className="field__hint">
          {hint}
        </span>
      )}
      {error && (
        <span id={`${id}-error`} className="field__error">
          {error}
        </span>
      )}
    </div>
  );
}

export function TestDataNote() {
  const { t } = useI18n();
  return (
    <p className="test-note" data-testid="test-environment-note">
      <Icon name="info" className="icon icon--sm" />
      {t('admin.common.testEnvironment')}
    </p>
  );
}
