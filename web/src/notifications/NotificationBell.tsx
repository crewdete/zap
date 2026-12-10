import { useState } from 'react';
import { resolveLocation } from '../lib/location';
import { useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { Icon } from '../components/Icon';
import { useDropdown } from '../components/useDropdown';
import { areaBase } from '../lib/occurrences';
import { useNotifications } from './NotificationsProvider';

/** Top-bar bell: unread counter + notification centre + this device's push setting. */
export function NotificationBell() {
  const { t, formatDateTime, formatNumber } = useI18n();
  const { profile } = useAuth();
  const navigate = useNavigate();
  const n = useNotifications();
  const { open, toggle, close, containerRef, triggerRef } = useDropdown();
  if (!profile) return null;
  const base = areaBase(profile.role);
  const label =
    n.unread > 0
      ? t('notifications.openWithCount', { count: formatNumber(n.unread) })
      : t('notifications.title');

  return (
    <div className="dropdown" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        className="icon-btn bell"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggle}
        data-testid="notification-bell"
      >
        <Icon name="bell" />
        {n.unread > 0 && (
          <span className="bell__count" data-testid="notification-count" aria-hidden="true">
            {n.unread > 99 ? '99+' : n.unread}
          </span>
        )}
      </button>
      {open && (
        <div
          className="menu notif-panel"
          role="dialog"
          aria-label={t('notifications.title')}
          data-testid="notification-panel"
        >
          <div className="notif-panel__head">
            <strong>{t('notifications.title')}</strong>
            {n.unread > 0 && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => void n.markAllRead()}
                data-testid="notification-mark-all"
              >
                {t('notifications.markAllRead')}
              </button>
            )}
          </div>
          {n.items.length === 0 ? (
            <p className="notif-panel__empty">{t('notifications.empty')}</p>
          ) : (
            <ul className="notif-list" data-testid="notification-list">
              {n.items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={item.read_at ? 'notif-item' : 'notif-item notif-item--unread'}
                    data-testid="notification-item"
                    data-unread={item.read_at ? undefined : 'true'}
                    onClick={() => {
                      close();
                      void n.markRead({ ids: [item.id] });
                      void navigate(
                        item.manifestation_id
                          ? `${base}/feedback/${item.manifestation_id}`
                          : `${base}/occurrences/${item.occurrence_id}`,
                      );
                    }}
                  >
                    <span className="notif-item__dot" aria-hidden="true" />
                    <span className="notif-item__body">
                      <span className="notif-item__title">
                        {item.type === 'feedback'
                          ? t(
                              item.manifestations?.category === 'compliment'
                                ? 'notifications.types.compliment'
                                : 'notifications.types.suggestion',
                            )
                          : t(`notifications.types.${item.type}`)}
                        {!item.read_at && (
                          <span className="visually-hidden"> — {t('notifications.unread')}</span>
                        )}
                      </span>
                      <span className="notif-item__meta" data-testid="notification-meta">
                        {item.manifestation_id
                          ? t('notifications.meta', {
                              protocol: item.manifestations?.protocol ?? '',
                              condominium: item.condominiums?.name ?? '',
                            })
                          : item.location
                            ? t('notifications.metaPlace', {
                                protocol: item.occurrences?.protocol ?? '',
                                condominium: item.condominiums?.name ?? '',
                                place: resolveLocation(t, item.location).current,
                              })
                            : t('notifications.meta', {
                                protocol: item.occurrences?.protocol ?? '',
                                condominium: item.condominiums?.name ?? '',
                              })}
                      </span>
                      <span className="notif-item__time">{formatDateTime(item.created_at)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <PushSetting />
        </div>
      )}
    </div>
  );
}

/** Push status for this device; the only place (besides the first prompt) to enable it. */
function PushSetting() {
  const { t } = useI18n();
  const { push, enable } = useNotifications();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (push.support === 'unconfigured') return null;
  let text: string;
  if (push.support === 'unsupported') text = t('notifications.pushUnsupported');
  else if (push.support === 'ios-install') text = t('notifications.pushIos');
  else if (push.permission === 'denied') text = t('notifications.pushDenied');
  else if (push.permission === 'granted' && push.subscribed) text = t('notifications.pushOn');
  else text = t('notifications.pushOff');
  const canEnable =
    push.support === 'ok' &&
    push.permission !== 'denied' &&
    !(push.permission === 'granted' && push.subscribed);
  return (
    <div className="notif-panel__push" data-testid="push-setting">
      <p className="notif-panel__push-title">
        <Icon name="bell" className="icon icon--sm" />
        {t('notifications.pushTitle')}
      </p>
      <p className="text-sm text-secondary" data-testid="push-status">
        {failed ? t('notifications.pushFailed') : text}
      </p>
      {canEnable && (
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setFailed(false);
            void enable().then((result) => {
              setBusy(false);
              setFailed(result === 'granted' ? false : result === 'default');
            });
          }}
          data-testid="push-enable"
        >
          {busy ? t('notifications.pushEnabling') : t('notifications.pushEnable')}
        </button>
      )}
    </div>
  );
}
