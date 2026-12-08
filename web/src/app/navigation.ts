import type { Profile } from '../auth/types';
import { canViewDashboard } from '../dashboard/api';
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

export function navigationFor(profile: Pick<Profile, 'role' | 'condominium_scope'>): NavSection[] {
  if (profile.role === 'admin') {
    return [
      {
        title: 'nav.sectionAdmin',
        items: [
          { label: 'nav.home', icon: 'home', to: '/admin' },
          { label: 'nav.condominiums', icon: 'building', to: '/admin/condominiums' },
          { label: 'nav.team', icon: 'users', to: '/admin/team' },
          { label: 'nav.qrCodes', icon: 'qr', to: '/admin/qr-codes' },
          { label: 'nav.settings', icon: 'settings', to: '/admin/settings' },
        ],
      },
      {
        title: 'nav.sectionOperations',
        items: [
          { label: 'nav.occurrences', icon: 'clipboard', to: '/admin/occurrences' },
          { label: 'nav.compliments', icon: 'heart', to: '/admin/compliments' },
          { label: 'nav.dashboard', icon: 'chart', to: '/admin/dashboard' },
        ],
      },
    ];
  }
  return [
    {
      title: 'nav.sectionOperations',
      items: [
        { label: 'nav.home', icon: 'home', to: '/app' },
        { label: 'nav.occurrences', icon: 'clipboard', to: '/app/occurrences' },
        { label: 'nav.compliments', icon: 'heart', to: '/app/compliments' },
        ...(canViewDashboard(profile)
          ? [{ label: 'nav.dashboard', icon: 'chart', to: '/app/dashboard' } as const]
          : []),
        { label: 'nav.settings', icon: 'settings', to: '/app/settings' },
      ],
    },
  ];
}
