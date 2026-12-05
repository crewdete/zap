export interface DemoStaff {
  key: string;
  role: 'admin' | 'coordinator' | 'supervisor';
  scope: 'all' | 'assigned';
  condominiums: string[];
  email: string;
  name: string;
}
export const DEMO_PASSWORD: string;
export const DEMO_STAFF: DemoStaff[];
export function isLocalOrPrivateUrl(url: string): boolean;
