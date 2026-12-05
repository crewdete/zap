/**
 * File-signature ("magic bytes") checks for resident attachments (docs/QR_CODE_SYSTEM.md § 7).
 * Pure TypeScript with no Deno or browser APIs, so the web unit tests can import it too.
 *
 * The browser-declared MIME type and extension are only hints: the public-form function reads
 * the first bytes of every uploaded object and accepts it only when the real content matches
 * the declared type.
 */

export type SignatureFamily = 'jpeg' | 'png' | 'webp' | 'heif' | 'isobmff' | 'quicktime' | 'webm';

/** Allowed MIME types and the signatures each may carry. */
export const ALLOWED_SIGNATURES: Record<string, readonly SignatureFamily[]> = {
  'image/jpeg': ['jpeg'],
  'image/png': ['png'],
  'image/webp': ['webp'],
  'image/heic': ['heif'],
  'image/heif': ['heif'],
  'video/mp4': ['isobmff'],
  'video/quicktime': ['isobmff', 'quicktime'],
  'video/webm': ['webm'],
};

const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'avif']);
const QUICKTIME_ATOMS = new Set(['moov', 'mdat', 'wide', 'free', 'skip', 'pnot']);

function ascii(bytes: Uint8Array, start: number, length: number): string {
  if (bytes.length < start + length) return '';
  return String.fromCharCode(...bytes.subarray(start, start + length));
}

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  return bytes.length >= signature.length && signature.every((b, i) => bytes[i] === b);
}

/** Identifies the container format from the first bytes (≥ 16 recommended), or null. */
export function detectSignature(bytes: Uint8Array): SignatureFamily | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'webp';
  if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return 'webm';
  const box = ascii(bytes, 4, 4);
  if (box === 'ftyp') {
    const brand = ascii(bytes, 8, 4);
    if (HEIF_BRANDS.has(brand)) return 'heif';
    return brand === 'qt  ' ? 'quicktime' : 'isobmff';
  }
  if (QUICKTIME_ATOMS.has(box)) return 'quicktime';
  return null;
}

/** True when the real content is acceptable for the declared MIME type. */
export function signatureMatches(mime: string, bytes: Uint8Array): boolean {
  const allowed = ALLOWED_SIGNATURES[mime];
  const found = detectSignature(bytes);
  return !!allowed && !!found && allowed.includes(found);
}

/** Lower-case extension of a file name ("" when none). */
export function fileExtension(name: string): string {
  const match = /\.([A-Za-z0-9]{1,5})$/.exec(name.trim());
  return match ? match[1]!.toLowerCase() : '';
}
