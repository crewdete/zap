import { useEffect, useRef } from 'react';
import { useI18n } from '../i18n/I18nProvider';

/**
 * Cloudflare Turnstile widget (docs/SECURITY_AUDIT.md § Phase 10, M-1).
 *
 * Rendered ONLY when the build sets VITE_TURNSTILE_SITE_KEY; otherwise nothing is loaded and
 * the Auth calls carry no captcha token. The matching secret is configured in Supabase Auth
 * (Attack Protection → Turnstile); never enable one side without the other.
 */

interface TurnstileApi {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

export function captchaSiteKey(): string {
  return ((import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) ?? '').trim();
}

export function captchaEnabled(): boolean {
  return captchaSiteKey() !== '';
}

let scriptPromise: Promise<TurnstileApi> | null = null;
function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  scriptPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SCRIPT_SRC;
    s.async = true;
    s.onload = () =>
      window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile'));
    s.onerror = () => {
      scriptPromise = null;
      reject(new Error('turnstile'));
    };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

interface Props {
  /** Receives a fresh token, or null when it expired / failed. */
  onToken: (token: string | null) => void;
  /** Increment to request a new challenge (a token is single-use). */
  resetSignal: number;
}

export function Captcha({ onToken, resetSignal }: Props) {
  const { locale } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);

  useEffect(() => {
    if (!captchaEnabled() || !box.current) return;
    let cancelled = false;
    const el = box.current;
    loadTurnstile()
      .then((api) => {
        if (cancelled) return;
        widget.current = api.render(el, {
          sitekey: captchaSiteKey(),
          language: locale === 'pt-BR' ? 'pt-br' : locale,
          theme: 'auto',
          callback: (t: string) => onTokenRef.current(t),
          'expired-callback': () => onTokenRef.current(null),
          'error-callback': () => onTokenRef.current(null),
        });
      })
      .catch(() => onTokenRef.current(null));
    return () => {
      cancelled = true;
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current);
      widget.current = null;
    };
  }, [locale]);

  useEffect(() => {
    if (resetSignal > 0 && widget.current && window.turnstile) {
      window.turnstile.reset(widget.current);
      onTokenRef.current(null);
    }
  }, [resetSignal]);

  if (!captchaEnabled()) return null;
  return <div ref={box} className="captcha" data-testid="captcha" />;
}
