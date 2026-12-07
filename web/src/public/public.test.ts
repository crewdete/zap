import { describe, expect, it } from 'vitest';
import { classify, extensionOf, sizeProblem, toMb } from './attachments';
import { TOKEN_PATTERN, type FormLimits } from './api';
import {
  detectSignature,
  fileExtension,
  signatureMatches,
} from '../../../supabase/functions/_shared/fileSignature';

const MB = 1024 * 1024;
const LIMITS: FormLimits = {
  max_photos: 5,
  max_photo_bytes: 10 * MB,
  max_videos: 1,
  max_video_bytes: 50 * MB,
  max_video_seconds: 120,
  max_observation_chars: 2000,
};

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(
    parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)),
  );

describe('attachment classification (browser hint only)', () => {
  it('accepts photos and videos by type and extension', () => {
    expect(classify({ name: 'a.JPG', type: 'image/jpeg' })).toEqual({
      kind: 'photo',
      mime: 'image/jpeg',
    });
    expect(classify({ name: 'b.mov', type: '' })).toEqual({
      kind: 'video',
      mime: 'video/quicktime',
    });
    expect(classify({ name: 'c.heic', type: 'application/octet-stream' })).toEqual({
      kind: 'photo',
      mime: 'image/heic',
    });
    expect(classify({ name: 'd.webm', type: 'video/webm' })?.kind).toBe('video');
  });

  it('refuses other types and mismatched kind/extension', () => {
    expect(classify({ name: 'x.pdf', type: 'application/pdf' })).toBeNull();
    expect(classify({ name: 'x.exe', type: '' })).toBeNull();
    expect(classify({ name: 'x.jpg', type: 'video/mp4' })).toBeNull();
    expect(classify({ name: 'x.svg', type: 'image/svg+xml' })).toBeNull();
    expect(classify({ name: 'noext', type: 'image/jpeg' })).toBeNull();
    expect(extensionOf('a.tar.gz')).toBe('gz');
  });

  it('checks size against the configured limits', () => {
    expect(sizeProblem('photo', 10 * MB, LIMITS)).toBeNull();
    expect(sizeProblem('photo', 10 * MB + 1, LIMITS)).toEqual({
      key: 'publicForm.photoTooBig',
      params: { mb: 10 },
    });
    expect(sizeProblem('video', 50 * MB, LIMITS)).toBeNull();
    expect(sizeProblem('video', 50 * MB + 1, LIMITS)).toEqual({
      key: 'publicForm.videoTooBig',
      params: { mb: 50 },
    });
    expect(sizeProblem('video', 0, LIMITS)?.key).toBe('publicForm.fileInvalid');
    expect(toMb(50 * MB)).toBe(50);
  });

  it('accepts only well-formed public tokens', () => {
    expect(TOKEN_PATTERN.test('AbCdEfGhIjKlMnOpQr_-12')).toBe(true);
    expect(TOKEN_PATTERN.test('short')).toBe(false);
    expect(TOKEN_PATTERN.test("AbCdEfGhIjKlMnOpQr'-12")).toBe(false);
  });
});

describe('file signatures (server content check)', () => {
  const jpeg = bytes([0xff, 0xd8, 0xff, 0xe0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const png = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], [0, 0, 0, 0, 0, 0, 0, 0]);
  const webp = bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8 ');
  const mp4 = bytes([0, 0, 0, 0x18], 'ftypisom', [0, 0, 0, 0]);
  const heic = bytes([0, 0, 0, 0x18], 'ftypheic', [0, 0, 0, 0]);
  const qt = bytes([0, 0, 0, 0x14], 'ftypqt  ', [0, 0, 0, 0]);
  const webm = bytes([0x1a, 0x45, 0xdf, 0xa3], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

  it('detects each allowed container', () => {
    expect(detectSignature(jpeg)).toBe('jpeg');
    expect(detectSignature(png)).toBe('png');
    expect(detectSignature(webp)).toBe('webp');
    expect(detectSignature(mp4)).toBe('isobmff');
    expect(detectSignature(heic)).toBe('heif');
    expect(detectSignature(qt)).toBe('quicktime');
    expect(detectSignature(webm)).toBe('webm');
  });

  it('accepts content only when it matches the declared type', () => {
    expect(signatureMatches('image/jpeg', jpeg)).toBe(true);
    expect(signatureMatches('image/png', jpeg)).toBe(false);
    expect(signatureMatches('video/quicktime', mp4)).toBe(true);
    expect(signatureMatches('video/quicktime', qt)).toBe(true);
    expect(signatureMatches('video/mp4', qt)).toBe(false);
    expect(signatureMatches('image/heic', heic)).toBe(true);
    expect(
      signatureMatches('image/svg+xml', bytes('<svg xmlns="http://www.w3.org/2000/svg">')),
    ).toBe(false);
    expect(signatureMatches('image/jpeg', bytes('<html><script>alert(1)</script>'))).toBe(false);
    expect(signatureMatches('image/jpeg', new Uint8Array())).toBe(false);
  });

  it('reads file extensions', () => {
    expect(fileExtension(' Foto.JPEG ')).toBe('jpeg');
    expect(fileExtension('noext')).toBe('');
  });
});
