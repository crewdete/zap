import type { AppRole } from '../auth/types';
import type { IconName } from '../components/Icon';
import type { MessageKey } from '../i18n/translate';

/**
 * Role-aware navigation. Items without `to` are modules of later phases: they are shown
 * disabled with a "coming soon" badge so the structure is visible, and do nothing.
 */
export interface NavItem {
  label: MessageKey;
  icon: IconName;
  to?: string;
}

export interface NavSection {
  title: MessageKey;
  items: NavItem[];
}

export function navigationFor(role: AppRole): NavSection[] {
  if (role === 'admin') {
    return [
      {
        title: 'nav.sectionAdmin',
        items: [
          { label: 'nav.home', icon: 'home', to: '/admin' },
          { label: 'nav.condominiums', icon: 'building' },
          { label: 'nav.team', icon: 'users' },
          { label: 'nav.qrCodes', icon: 'qr' },
          { label: 'nav.audit', icon: 'shield' },
          { label: 'nav.settings', icon: 'settings' },
        ],
      },
      {
        title: 'nav.sectionOperations',
        items: [{ label: 'nav.occurrences', icon: 'clipboard' }],
      },
    ];
  }
  return [
    {
      title: 'nav.sectionOperations',
      items: [
        { label: 'nav.home', icon: 'home', to: '/app' },
        { label: 'nav.occurrences', icon: 'clipboard' },
      ],
    },
  ];
}
