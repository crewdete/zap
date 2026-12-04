import { describe, expect, it } from 'vitest';
import { canAccessArea, homePathFor, isGeneralCoordinator, safeRedirectPath } from './access';
import { authErrorMessage, validateEmail, validateNewPassword } from './errors';
import { assertPublicKey } from '../lib/env';

describe('area access (UI only; the database enforces permissions)', () => {
  it('restricts the admin area to admins', () => {
    expect(canAccessArea('admin', 'admin')).toBe(true);
    expect(canAccessArea('coordinator', 'admin')).toBe(false);
    expect(canAccessArea('supervisor', 'admin')).toBe(false);
  });
  it('lets every staff role use the operations area', () => {
    for (const role of ['admin', 'coordinator', 'supervisor'] as const) {
      expect(canAccessArea(role, 'operations')).toBe(true);
    }
  });
  it('sends each role to its landing page', () => {
    expect(homePathFor('admin')).toBe('/admin');
    expect(homePathFor('coordinator')).toBe('/app');
    expect(homePathFor('supervisor')).toBe('/app');
  });
  it('identifies a general coordinator by scope, not by role', () => {
    expect(isGeneralCoordinator({ role: 'coordinator', condominium_scope: 'all' })).toBe(true);
    expect(isGeneralCoordinator({ role: 'coordinator', condominium_scope: 'assigned' })).toBe(
      false,
    );
    expect(isGeneralCoordinator({ role: 'admin', condominium_scope: 'all' })).toBe(false);
  });
  it('accepts only in-app redirect paths', () => {
    expect(safeRedirectPath('/admin')).toBe('/admin');
    expect(safeRedirectPath('//evil.example')).toBeNull();
    expect(safeRedirectPath('https://evil.example')).toBeNull();
    expect(safeRedirectPath('/\\evil.example')).toBeNull();
    expect(safeRedirectPath(undefined)).toBeNull();
  });
});

describe('auth error mapping', () => {
  it('maps known Supabase codes', () => {
    expect(authErrorMessage({ code: 'invalid_credentials', status: 400 })).toBe(
      'auth.errors.invalidCredentials',
    );
    expect(authErrorMessage({ code: 'over_request_rate_limit' })).toBe('auth.errors.rateLimited');
    expect(authErrorMessage({ code: 'weak_password' })).toBe('auth.errors.weakPassword');
    expect(authErrorMessage({ name: 'AuthRetryableFetchError', status: 0 })).toBe(
      'auth.errors.network',
    );
    expect(authErrorMessage({ code: 'something_new', message: 'raw server text' })).toBe(
      'auth.errors.generic',
    );
  });
});

describe('client-side validation', () => {
  it('validates email', () => {
    expect(validateEmail('')).toBe('auth.errors.emailRequired');
    expect(validateEmail('not-an-email')).toBe('auth.errors.emailInvalid');
    expect(validateEmail('a@b.co')).toBeNull();
  });
  it('mirrors the server password policy', () => {
    expect(validateNewPassword('Short1')).toBe('auth.errors.passwordTooShort');
    expect(validateNewPassword('alllowercase123')).toBe('auth.errors.passwordComposition');
    expect(validateNewPassword('Valid-Passw0rd')).toBeNull();
  });
});

describe('frontend key guard', () => {
  const jwt = (role: string) =>
    ['e30', btoa(JSON.stringify({ role })).replace(/=+$/, ''), 'sig'].join('.');
  it('accepts publishable / anon keys', () => {
    expect(assertPublicKey('sb_publishable_abc')).toBe('sb_publishable_abc');
    expect(assertPublicKey(jwt('anon'))).toBe(jwt('anon'));
  });
  it('refuses secret and service-role keys', () => {
    expect(() => assertPublicKey('sb_secret_abc')).toThrow(/privileged/);
    expect(() => assertPublicKey(jwt('service_role'))).toThrow(/privileged/);
    expect(() => assertPublicKey(undefined)).toThrow();
  });
});
