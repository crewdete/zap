import { I18nProvider } from '../i18n/I18nProvider';
import { PublicFormPage } from './PublicFormPage';
import './public.css';

/**
 * Entry for the public QR form (/q/<token>). Deliberately separate from the staff app: no
 * authentication, no router, no Supabase client — only the public form and its i18n.
 */
export function PublicApp({ path }: { path: string }) {
  const token = decodeURIComponent(path.replace(/^\/q\//, '').split('/')[0] ?? '');
  return (
    <I18nProvider>
      <PublicFormPage token={token} />
    </I18nProvider>
  );
}
