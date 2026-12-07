export interface E2EUser {
  key: string;
  username: string;
  email: string;
  fullName: string;
  role: 'admin' | 'coordinator' | 'supervisor';
  scope: 'all' | 'assigned';
  active: boolean;
  condominiums: string[];
}
export const E2E_PASSWORD: string;
export const E2E_CONDOMINIUMS: { key: string; name: string; address: string }[];
export const E2E_USERS: E2EUser[];
export const userByKey: Record<string, E2EUser>;
