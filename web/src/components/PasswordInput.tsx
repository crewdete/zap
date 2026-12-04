import { useState, type InputHTMLAttributes } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import { Icon } from './Icon';

export function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);
  return (
    <div className="input-group">
      <input {...props} type={visible ? 'text' : 'password'} className="input" />
      <button
        type="button"
        className="icon-btn"
        aria-label={visible ? t('auth.login.hidePassword') : t('auth.login.showPassword')}
        aria-pressed={visible}
        onClick={() => setVisible((v) => !v)}
      >
        <Icon name={visible ? 'eyeOff' : 'eye'} />
      </button>
    </div>
  );
}
