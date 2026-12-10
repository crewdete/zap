import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Icon, type IconName } from './Icon';

/**
 * The condominium card shared by Ocorrências, QR Codes and Elogios e Sugestões (1.4.0): the
 * same size, padding, radius, typography, icon, spacing, hover/focus and grid everywhere.
 * The Ocorrências condominium card is the reference design (classes condo-card*).
 */
export function CondoCardGrid({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <ul className="condo-cards" data-testid={testId}>
      {children}
    </ul>
  );
}

export interface CondoCardProps {
  to: string;
  title: ReactNode;
  ariaLabel: string;
  icon?: IconName;
  /** Unread counter and orange accent; leave undefined where there are no notifications. */
  unread?: number;
  /** Bottom line (left and right parts). */
  meta?: ReactNode;
  testId?: string;
  unreadTestId?: string;
  /** Extra data-* attributes for tests and styling hooks. */
  data?: Record<`data-${string}`, string | undefined>;
  children?: ReactNode;
}

export function CondoCard({
  to,
  title,
  ariaLabel,
  icon = 'building',
  unread,
  meta,
  testId,
  unreadTestId,
  data,
  children,
}: CondoCardProps) {
  const hasUnread = unread !== undefined && unread > 0;
  return (
    <li>
      <Link
        to={to}
        className={hasUnread ? 'condo-card condo-card--unread' : 'condo-card'}
        aria-label={ariaLabel}
        data-testid={testId}
        data-unread={hasUnread ? 'true' : undefined}
        {...data}
      >
        <span className="condo-card__head">
          <Icon name={icon} className="icon" />
          <span className="condo-card__name">{title}</span>
          {hasUnread && (
            <span className="counter" data-testid={unreadTestId} aria-hidden="true">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </span>
        {children}
        {meta && <span className="condo-card__meta">{meta}</span>}
      </Link>
    </li>
  );
}
