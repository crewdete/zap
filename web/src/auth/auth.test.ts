import { describe, expect, it } from 'vitest';
import { canAccessArea, homePathFor, isGeneralCoordinator, safeRedirectPath } from './access';
import { PASSWORD_PATTERN, authErrorMessage, normalizeUsername, validateUsername } from './errors';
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
    expect(authErrorMessage({ code: 'locked', status: 429 })).toBe('auth.errors.accountLocked');
    expect(authErrorMessage({ code: 'rate_limited', status: 429 })).toBe('auth.errors.rateLimited');
    expect(authErrorMessage({ code: 'captcha_failed' })).toBe('auth.errors.captchaFailed');
    expect(authErrorMessage({ name: 'AuthRetryableFetchError', status: 0 })).toBe(
      'auth.errors.network',
    );
    expect(authErrorMessage({ code: 'something_new', message: 'raw server text' })).toBe(
      'auth.errors.generic',
    );
  });
});

describe('client-side validation', () => {
  it('validates usernames like the database (profiles_username_format)', () => {
    expect(validateUsername('')).toBe('auth.errors.usernameRequired');
    expect(validateUsername('ab')).toBe('auth.errors.usernameInvalid');
    expect(validateUsername('.joao')).toBe('auth.errors.usernameInvalid');
    expect(validateUsername('joão')).toBe('auth.errors.usernameInvalid');
    expect(validateUsername('a@b.co')).toBe('auth.errors.usernameInvalid');
    expect(validateUsername(' Joao.Silva ')).toBeNull();
    expect(normalizeUsername(' Joao.Silva ')).toBe('joao.silva');
  });
  it('accepts exactly 8 digits as a password', () => {
    expect(PASSWORD_PATTERN.test('01234567')).toBe(true);
    expect(PASSWORD_PATTERN.test('1234567')).toBe(false);
    expect(PASSWORD_PATTERN.test('123456789')).toBe(false);
    expect(PASSWORD_PATTERN.test('1234567a')).toBe(false);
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
