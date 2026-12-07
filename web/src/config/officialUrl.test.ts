import { describe, expect, it } from 'vitest';
import { OFFICIAL_PUBLIC_HOST, OFFICIAL_PUBLIC_URL, publicUrlDefaults } from './officialUrl';

const URL_JSON = JSON.stringify('https://zappro-beige.vercel.app');

describe('official public URL', () => {
  it('is the https Vercel production alias', () => {
    expect(OFFICIAL_PUBLIC_URL).toBe('https://zappro-beige.vercel.app');
    expect(OFFICIAL_PUBLIC_HOST).toBe('zappro-beige.vercel.app');
  });

  it('is the default of production builds only (Vercel production, Windows app)', () => {
    const both = {
      'import.meta.env.VITE_PUBLIC_FORM_BASE_URL': URL_JSON,
      'import.meta.env.VITE_PUBLIC_APP_URL': URL_JSON,
    };
    expect(publicUrlDefaults('production', 'production', {})).toEqual(both);
    expect(publicUrlDefaults(undefined, 'desktop', { VITE_PUBLIC_APP_URL: '  ' })).toEqual(both);
    expect(publicUrlDefaults('preview', 'production', {})).toEqual({});
    expect(publicUrlDefaults('development', 'production', {})).toEqual({});
    expect(publicUrlDefaults(undefined, 'production', {})).toEqual({});
    expect(publicUrlDefaults(undefined, 'development', {})).toEqual({});
  });

  it('never overrides a value set in the environment', () => {
    expect(
      publicUrlDefaults('production', 'production', {
        VITE_PUBLIC_FORM_BASE_URL: 'https://zap.example.com',
      }),
    ).toEqual({ 'import.meta.env.VITE_PUBLIC_APP_URL': URL_JSON });
  });
});
