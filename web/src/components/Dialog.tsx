import { useEffect, useId, useRef, type FormEvent, type ReactNode } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import { Icon } from './Icon';

/**
 * Modal dialog on the native <dialog> element (focus trap, Escape and inert background
 * come from the browser). Rendered only while open.
 */
export function Dialog({
  title,
  description,
  children,
  footer,
  onClose,
  onSubmit,
  wide = false,
  testId,
}: {
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer: ReactNode;
  onClose: () => void;
  /** When given, the body is a form and Enter submits it. */
  onSubmit?: () => void;
  wide?: boolean;
  testId?: string;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    return () => el?.close();
  }, []);

  const body = (
    <>
      <div className="dialog__head">
        <h2 id={titleId} className="dialog__title">
          {title}
        </h2>
        <button
          type="button"
          className="icon-btn"
          aria-label={t('admin.common.close')}
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <div className="dialog__body">
        {description && (
          <div id={descId} className="dialog__description">
            {description}
          </div>
        )}
        {children}
      </div>
      <div className="dialog__footer">{footer}</div>
    </>
  );

  return (
    <dialog
      ref={ref}
      className={wide ? 'dialog dialog--wide' : 'dialog'}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      data-testid={testId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      {onSubmit ? (
        <form
          noValidate
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            onSubmit();
          }}
        >
          {body}
        </form>
      ) : (
        body
      )}
    </dialog>
  );
}

/** Confirmation for consequential actions (deactivate, suspend, revoke, apply to all…). */
export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  busy = false,
  danger = false,
  error,
  children,
  onConfirm,
  onClose,
  confirmDisabled = false,
}: {
  title: string;
  description: ReactNode;
  confirmLabel: string;
  busy?: boolean;
  danger?: boolean;
  error?: string | null;
  children?: ReactNode;
  onConfirm: () => void;
  onClose: () => void;
  confirmDisabled?: boolean;
}) {
  const { t } = useI18n();
  return (
    <Dialog
      title={title}
      description={description}
      onClose={onClose}
      onSubmit={onConfirm}
      testId="confirm-dialog"
      footer={
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>
            {t('admin.common.cancel')}
          </button>
          <button
            type="submit"
            className={danger ? 'btn btn--danger' : 'btn btn--primary'}
            disabled={busy || confirmDisabled}
          >
            {busy ? t('admin.common.saving') : confirmLabel}
          </button>
        </>
      }
    >
      {children}
      {error && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
