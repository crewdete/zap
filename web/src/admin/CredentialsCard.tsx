import { useState } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import { Alert } from '../components/Alert';

/**
 * Shows a newly generated sign-in once (docs/AUTHENTICATION.md). The password exists only in
 * this component's memory: it is never stored, never put in the URL or navigation history,
 * and cannot be shown again — a new one must be generated instead.
 */
export function CredentialsCard({
  username,
  password,
  onDone,
  doneLabel,
}: {
  username: string;
  password: string;
  onDone: () => void;
  doneLabel: string;
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(
        `${t('admin.credentials.username')}: ${username}\n${t('admin.credentials.password')}: ${password}`,
      );
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className="card stack" aria-labelledby="credentials-title" data-testid="credentials">
      <h2 id="credentials-title" className="section-title">
        {t('admin.credentials.title')}
      </h2>
      <Alert kind="info">{t('admin.credentials.onceWarning')}</Alert>
      <dl className="details">
        <div>
          <dt>{t('admin.credentials.username')}</dt>
          <dd>
            <code data-testid="credentials-username">{username}</code>
          </dd>
        </div>
        <div>
          <dt>{t('admin.credentials.password')}</dt>
          <dd>
            <code data-testid="credentials-password" className="credentials__password">
              {password}
            </code>
          </dd>
        </div>
      </dl>
      <div className="row">
        <button type="button" className="btn btn--secondary" onClick={() => void copy()}>
          {copied ? t('admin.credentials.copied') : t('admin.credentials.copy')}
        </button>
        <button type="button" className="btn btn--primary" onClick={onDone}>
          {doneLabel}
        </button>
      </div>
    </section>
  );
}
