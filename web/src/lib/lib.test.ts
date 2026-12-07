import { describe, expect, it } from 'vitest';
import jsQR from 'jsqr';
import { labelFilename, labelSvg, qrMatrix, qrUrl } from './qr';
import { PublicUrlError, isProductionQrBase, resolveQrBase } from './publicUrl';
import { OFFICIAL_PUBLIC_URL } from '../config/officialUrl';
import { MANIFESTATION_CATEGORIES, isCategoryCode } from './categories';
import { dbErrorKey } from './dbErrors';

const TOKEN = 'AbCdEfGhIjKlMnOpQr_-12';

/** Renders a QR matrix to RGBA pixels (4 px per module, 4-module quiet zone) for jsQR. */
function decode(matrix: boolean[][]): string | null {
  const scale = 4;
  const quiet = 4;
  const size = (matrix.length + quiet * 2) * scale;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  matrix.forEach((row, r) =>
    row.forEach((dark, c) => {
      if (!dark) return;
      for (let y = 0; y < scale; y++)
        for (let x = 0; x < scale; x++) {
          const i = (((r + quiet) * scale + y) * size + (c + quiet) * scale + x) * 4;
          data[i] = data[i + 1] = data[i + 2] = 0;
        }
    }),
  );
  return jsQR(data, size, size)?.data ?? null;
}

describe('QR URLs', () => {
  const problem = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      return e instanceof PublicUrlError ? e.problem : 'other';
    }
    return 'none';
  };

  it('uses the configured https base URL and the stable /q/<token> path', () => {
    const base = resolveQrBase('https://forms.example.test/', 'http://x', false);
    expect(base).toEqual({ url: 'https://forms.example.test', production: true });
    expect(qrUrl(TOKEN, base.url)).toBe(`https://forms.example.test/q/${TOKEN}`);
    expect(resolveQrBase('https://zap.example.com/app/', '', false).url).toBe(
      'https://zap.example.com/app',
    );
  });

  it('blocks QR generation without a permanent public https base (production builds)', () => {
    expect(problem(() => resolveQrBase(undefined, 'https://zap.example.com', false))).toBe(
      'missing',
    );
    expect(problem(() => resolveQrBase('  ', 'https://zap.example.com', false))).toBe('missing');
    expect(problem(() => resolveQrBase('http://zap.example.com', '', false))).toBe('insecure');
    expect(problem(() => resolveQrBase('https://localhost', '', false))).toBe('forbiddenHost');
    expect(problem(() => resolveQrBase('http://127.0.0.1:3000', '', false))).toBe('insecure');
    expect(problem(() => resolveQrBase('https://127.0.0.1', '', false))).toBe('forbiddenHost');
    expect(problem(() => resolveQrBase('https://10.0.0.5', '', false))).toBe('forbiddenHost');
    expect(problem(() => resolveQrBase('https://zappro-git-x.vercel.app', '', false))).toBe(
      'forbiddenHost',
    );
    expect(problem(() => resolveQrBase('https://tauri.localhost', '', false))).toBe(
      'forbiddenHost',
    );
    expect(problem(() => resolveQrBase('tauri://localhost', '', false))).toBe('invalid');
    expect(problem(() => resolveQrBase('javascript:alert(1)', '', false))).toBe('invalid');
    expect(problem(() => resolveQrBase('https://zap.example.com/?x=1', '', false))).toBe('invalid');
  });

  it('shows the test-environment warning only where QR Codes are not for real use', () => {
    // Production: the official URL (Vercel production default) or another permanent https base.
    expect(isProductionQrBase(OFFICIAL_PUBLIC_URL, '', false)).toBe(true);
    expect(isProductionQrBase('https://forms.example.test', 'http://localhost:3000', true)).toBe(
      true,
    );
    // Not production: development / local demo loopback bases.
    expect(isProductionQrBase(undefined, 'http://localhost:3000', true)).toBe(false);
    expect(isProductionQrBase('http://127.0.0.1:3000', '', true)).toBe(false);
    // Not production: QR generation blocked (preview without a base, preview host, insecure).
    expect(isProductionQrBase(undefined, 'https://zappro-git-x.vercel.app', false)).toBe(false);
    expect(isProductionQrBase('https://zappro-git-x.vercel.app', '', false)).toBe(false);
    expect(isProductionQrBase('http://zap.example.com', '', false)).toBe(false);
  });

  it('accepts the official production URL, but no other *.vercel.app host', () => {
    expect(resolveQrBase(OFFICIAL_PUBLIC_URL, '', false)).toEqual({
      url: 'https://zappro-beige.vercel.app',
      production: true,
    });
    expect(qrUrl(TOKEN, resolveQrBase(`${OFFICIAL_PUBLIC_URL}/`, '', false).url)).toBe(
      `https://zappro-beige.vercel.app/q/${TOKEN}`,
    );
    for (const preview of [
      'https://zappro-git-claude-zap-pro-connect-phase-f374d3-crewdetes-projects.vercel.app',
      'https://zappro-7etkrqcxm-crewdetes-projects.vercel.app',
      'https://zappro.vercel.app',
      'https://beige.zappro-beige.vercel.app',
      'https://zappro-beige.vercel.app.evil.example',
    ]) {
      const p = (() => {
        try {
          return resolveQrBase(preview, '', false).url;
        } catch (e) {
          return (e as PublicUrlError).problem;
        }
      })();
      expect(p, preview).toBe(preview.endsWith('.evil.example') ? preview : 'forbiddenHost');
    }
    expect(problem(() => resolveQrBase('http://zappro-beige.vercel.app', '', false))).toBe(
      'insecure',
    );
  });

  it('allows a loopback base only in development / local demo builds, marked non-production', () => {
    expect(resolveQrBase(undefined, 'http://127.0.0.1:3000', true)).toEqual({
      url: 'http://127.0.0.1:3000',
      production: false,
    });
    expect(problem(() => resolveQrBase(undefined, 'http://192.168.0.9:3000', true))).toBe(
      'insecure',
    );
  });

  it('rejects malformed tokens', () => {
    expect(() => qrUrl('short', 'https://a.test')).toThrow();
    expect(() => qrUrl(`${TOKEN.slice(0, 21)}/`, 'https://a.test')).toThrow();
  });

  it('encodes exactly the URL, and the same token always yields the same code', () => {
    const url = qrUrl(TOKEN, 'http://127.0.0.1:3000');
    const a = qrMatrix(url);
    expect(decode(a)).toBe(url);
    expect(qrMatrix(url)).toEqual(a);
  });

  it('label SVG escapes text and always carries the test marker', () => {
    const svg = labelSvg(qrMatrix('http://a.test/q/' + TOKEN), {
      product: 'P',
      environment: 'Garagem <G1> & "B"',
      condominium: 'Residencial',
      instruction: 'Aponte',
      testMarker: 'TESTE',
      url: 'http://a.test/q/' + TOKEN,
    });
    expect(svg).toContain('Garagem &lt;G1&gt; &amp; &quot;B&quot;');
    expect(svg).not.toContain('<G1>');
    expect(svg).toContain('>TESTE<');
  });

  it('builds file names without accents or unsafe characters', () => {
    expect(labelFilename('Salão de Festas / Bloco A', TOKEN, 'png')).toBe(
      'qr-salao-de-festas-bloco-a-AbCdEfGh.png',
    );
    expect(labelFilename('***', TOKEN, 'svg')).toBe('qr-ambiente-AbCdEfGh.svg');
  });
});

describe('fixed categories', () => {
  it('are exactly the four fixed labels, in order, and cannot be extended', () => {
    expect(MANIFESTATION_CATEGORIES.map((c) => c.label)).toEqual([
      'SOLICITAR REFORÇO NA LIMPEZA',
      'SOLICITAR ATENÇÃO NA ZELADORIA',
      'SUGERIR UMA MELHORIA',
      'REGISTRAR UM ELOGIO',
    ]);
    expect(isCategoryCode('compliment')).toBe(true);
    expect(isCategoryCode('other')).toBe(false);
    expect(isCategoryCode(undefined)).toBe(false);
  });
});

describe('database error messages', () => {
  it('maps the database refusals to explanations', () => {
    expect(dbErrorKey({ code: '23505' })).toBe('admin.errors.duplicate');
    expect(
      dbErrorKey({
        code: '42501',
        message: 'Administrators cannot change their own role, scope or account status.',
      }),
    ).toBe('admin.errors.selfChange');
    expect(dbErrorKey({ code: '42501', message: 'permission denied' })).toBe(
      'admin.errors.forbidden',
    );
    expect(
      dbErrorKey({
        code: '23514',
        message: 'Cannot demote, suspend or deactivate the last active administrator.',
      }),
    ).toBe('admin.errors.lastAdmin');
    expect(
      dbErrorKey({
        code: '23514',
        message:
          'An active field supervisor or assigned coordinator needs at least one assigned condominium.',
      }),
    ).toBe('admin.errors.assignmentsRequired');
    expect(
      dbErrorKey({
        code: '23514',
        message:
          'A staff member with access to all condominiums (TODOS) cannot also hold individual assignments.',
      }),
    ).toBe('admin.errors.scopeConflict');
    expect(dbErrorKey({ code: '23514', message: 'A garage cannot be above a floor.' })).toBe(
      'admin.structure.errorGarageAbove',
    );
    expect(
      dbErrorKey({ code: '23503', message: 'A level with active environments cannot be removed.' }),
    ).toBe('admin.structure.errorLevelInUse');
    expect(dbErrorKey({ message: 'TypeError: Failed to fetch' })).toBe('auth.errors.network');
    expect(dbErrorKey({ code: 'XX000' })).toBe('admin.errors.generic');
  });
});
