import { describe, expect, it } from 'vitest';
import jsQR from 'jsqr';
import { labelFilename, labelSvg, publicFormBaseUrl, qrMatrix, qrUrl } from './qr';
import {
  EMPTY_CONTENT,
  MANIFESTATION_CATEGORIES,
  TEMPLATE_FIELDS,
  definitionFromContent,
  sameDefinition,
  validateContent,
} from './templateDefinition';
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
  it('uses the configured base URL and the stable /q/<token> path', () => {
    expect(qrUrl(TOKEN, publicFormBaseUrl('https://forms.example.test/', 'http://x'))).toBe(
      `https://forms.example.test/q/${TOKEN}`,
    );
  });

  it('keeps a base path and falls back to the app origin when not configured', () => {
    expect(publicFormBaseUrl('http://127.0.0.1:3000/sub/', 'http://o')).toBe(
      'http://127.0.0.1:3000/sub',
    );
    expect(publicFormBaseUrl(undefined, 'http://127.0.0.1:3000')).toBe('http://127.0.0.1:3000');
    expect(publicFormBaseUrl('  ', 'http://127.0.0.1:3000')).toBe('http://127.0.0.1:3000');
  });

  it('rejects non-http base URLs and malformed tokens', () => {
    expect(() => publicFormBaseUrl('javascript:alert(1)', 'http://o')).toThrow();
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

describe('template definition', () => {
  it('requires title, observation label and confirmation; enforces lengths', () => {
    const errors = validateContent(EMPTY_CONTENT);
    expect(Object.keys(errors).sort()).toEqual([
      'confirmation_message',
      'observation_label',
      'title',
    ]);
    const long = {
      ...EMPTY_CONTENT,
      title: 'x'.repeat(121),
      observation_label: 'a',
      confirmation_message: 'b',
    };
    expect(validateContent(long)).toEqual({ title: 'admin.validation.tooLong' });
  });

  it('omits empty optional fields and compares by content', () => {
    const def = definitionFromContent({
      ...EMPTY_CONTENT,
      title: ' T ',
      observation_label: 'O',
      confirmation_message: 'C',
    });
    expect(def).toEqual({
      schema_version: 1,
      title: 'T',
      observation_label: 'O',
      confirmation_message: 'C',
    });
    expect(sameDefinition(def, { ...def })).toBe(true);
    expect(sameDefinition(def, { ...def, intro: 'x' })).toBe(false);
  });

  it('has no configurable categories: the four fixed labels live outside the template', () => {
    expect(TEMPLATE_FIELDS.map((f) => f.key)).not.toContain('categories');
    expect(MANIFESTATION_CATEGORIES.map((c) => c.label)).toEqual([
      'SOLICITAR REFORÇO NA LIMPEZA',
      'SOLICITAR ATENÇÃO NA ZELADORIA',
      'SUGERIR UMA MELHORIA',
      'REGISTRAR UM ELOGIO',
    ]);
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
          'Choose whether the new version applies to the 2 existing QR Code(s) or only to new ones.',
      }),
    ).toBe('admin.errors.applyModeRequired');
    expect(dbErrorKey({ message: 'TypeError: Failed to fetch' })).toBe('auth.errors.network');
    expect(dbErrorKey({ code: 'XX000' })).toBe('admin.errors.generic');
  });
});
