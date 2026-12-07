import { Component, type ErrorInfo, type ReactNode } from 'react';
import { LOCALE_STORAGE_KEY, resolveLocale } from '../i18n/locales';
import { translate } from '../i18n/translate';
import { captureError } from './reporter';

function locale() {
  try {
    return resolveLocale(localStorage.getItem(LOCALE_STORAGE_KEY));
  } catch {
    return resolveLocale(null);
  }
}

/**
 * Last-resort boundary around the whole app: a render crash shows a short message with a
 * reload button instead of a blank page, and is reported (docs/MONITORING.md).
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    void info;
    captureError(error, { mechanism: 'react' });
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    const l = locale();
    return (
      <main className="crash" role="alert" data-testid="app-crash">
        <h1>{translate(l, 'common.crashTitle')}</h1>
        <p>{translate(l, 'common.crashBody')}</p>
        <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
          {translate(l, 'common.reload')}
        </button>
      </main>
    );
  }
}
