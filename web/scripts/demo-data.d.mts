export interface DemoStaff {
  key: string;
  role: 'admin' | 'coordinator' | 'supervisor';
  scope: 'all' | 'assigned';
  condominiums: string[];
  username: string;
  /** Internal Auth identifier only (reserved .test domain); never used to sign in. */
  email: string;
  name: string;
}
export const DEMO_PASSWORD: string;
export const DEMO_STAFF: DemoStaff[];
export function isLocalOrPrivateUrl(url: string): boolean;
