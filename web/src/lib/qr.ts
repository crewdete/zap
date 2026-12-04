import qrcode from 'qrcode-generator';

/**
 * QR Code URLs and printable labels (docs/QR_CODE_SYSTEM.md).
 *
 *  - The QR encodes `<PUBLIC_FORM_BASE_URL>/q/<public_token>`. The base URL is configuration
 *    (VITE_PUBLIC_FORM_BASE_URL), never hard-coded; without it the app's own origin is used.
 *  - The production domain is deferred (D-01, BR-40). Until then every label carries a visible
 *    TEST marker; nothing generated here is meant for printing in real condominiums.
 */

export const QR_PATH_PREFIX = '/q/';
const TOKEN = /^[A-Za-z0-9_-]{22}$/;

export function publicFormBaseUrl(
  configured: string | undefined = import.meta.env.VITE_PUBLIC_FORM_BASE_URL as string | undefined,
  origin: string = window.location.origin,
): string {
  const raw = configured?.trim() ? configured.trim() : origin;
  const url = new URL(raw);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Invalid base URL');
  return url.origin + url.pathname.replace(/\/+$/, '');
}

export function qrUrl(token: string, baseUrl: string = publicFormBaseUrl()): string {
  if (!TOKEN.test(token)) throw new Error('Invalid QR token');
  return `${baseUrl}${QR_PATH_PREFIX}${token}`;
}

/** QR matrix, error-correction level M (recommended for stickers, QR_CODE_SYSTEM.md § 6). */
export function qrMatrix(text: string): boolean[][] {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
}

function modulesPath(matrix: boolean[][], x0: number, y0: number, cell: number): string {
  let d = '';
  matrix.forEach((row, r) =>
    row.forEach((dark, c) => {
      if (dark) d += `M${x0 + c * cell} ${y0 + r * cell}h${cell}v${cell}h${-cell}z`;
    }),
  );
  return d;
}

function xml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export interface LabelText {
  product: string;
  environment: string;
  condominium: string;
  detail?: string | null;
  instruction: string;
  testMarker: string;
  url: string;
}

export const LABEL_WIDTH = 480;
export const LABEL_HEIGHT = 680;

/**
 * Printable label as a standalone SVG (QR + place names + instruction + TEST marker).
 * Colours follow DESIGN_SYSTEM.md; text uses the system sans-serif stack.
 */
export function labelSvg(matrix: boolean[][], text: LabelText): string {
  const quiet = 4;
  const size = 320;
  const cell = size / (matrix.length + quiet * 2);
  const qrX = (LABEL_WIDTH - size) / 2;
  const qrY = 96;
  const font = 'Arial, Helvetica, sans-serif';
  const lines = [
    `<text x="240" y="${qrY + size + 48}" text-anchor="middle" font-family="${font}" font-size="26" font-weight="700" fill="#1C1C1A">${xml(clip(text.environment, 32))}</text>`,
    `<text x="240" y="${qrY + size + 80}" text-anchor="middle" font-family="${font}" font-size="18" fill="#5C5C57">${xml(clip(text.condominium, 44))}</text>`,
  ];
  if (text.detail) {
    lines.push(
      `<text x="240" y="${qrY + size + 106}" text-anchor="middle" font-family="${font}" font-size="15" fill="#6B6B65">${xml(clip(text.detail, 52))}</text>`,
    );
  }
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${LABEL_WIDTH}" height="${LABEL_HEIGHT}" viewBox="0 0 ${LABEL_WIDTH} ${LABEL_HEIGHT}" role="img" aria-label="${xml(text.environment)}">`,
    `<rect width="${LABEL_WIDTH}" height="${LABEL_HEIGHT}" rx="16" fill="#FFFFFF" stroke="#E3E3DE" stroke-width="2"/>`,
    `<rect x="0" y="0" width="${LABEL_WIDTH}" height="44" rx="0" fill="#C2410C"/>`,
    `<text x="240" y="29" text-anchor="middle" font-family="${font}" font-size="17" font-weight="700" fill="#FFFFFF">${xml(text.testMarker)}</text>`,
    `<text x="240" y="78" text-anchor="middle" font-family="${font}" font-size="18" font-weight="700" fill="#1C1C1A">${xml(text.product)}</text>`,
    `<rect x="${qrX}" y="${qrY}" width="${size}" height="${size}" fill="#FFFFFF"/>`,
    `<path d="${modulesPath(matrix, qrX + quiet * cell, qrY + quiet * cell, cell)}" fill="#000000" shape-rendering="crispEdges"/>`,
    ...lines,
    `<text x="240" y="${LABEL_HEIGHT - 56}" text-anchor="middle" font-family="${font}" font-size="16" fill="#1C1C1A">${xml(clip(text.instruction, 56))}</text>`,
    `<text x="240" y="${LABEL_HEIGHT - 24}" text-anchor="middle" font-family="${font}" font-size="11" fill="#6B6B65">${xml(clip(text.url, 72))}</text>`,
    `</svg>`,
  ].join('');
}

/** Renders an SVG string to a PNG blob (scale 2 → 960 × 1360 px, sharp when printed). */
export async function svgToPng(svg: string, scale = 2): Promise<Blob> {
  const blobUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'sync';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('SVG rendering failed'));
      img.src = blobUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = LABEL_WIDTH * scale;
    canvas.height = LABEL_HEIGHT * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG export failed'))), 'image/png'),
    );
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** File-system friendly name: "qr-garagem-ABC123xy.png". */
export function labelFilename(environment: string, token: string, ext: 'png' | 'svg'): string {
  const slug = environment
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `qr-${slug || 'ambiente'}-${token.slice(0, 8)}.${ext}`;
}
