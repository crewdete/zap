import type { MessageKey } from '../i18n/translate';
import type { FormLimits } from './api';

/**
 * Browser-side attachment checks (a convenience: the server re-checks type, size and the real
 * file content before anything is stored, and refuses everything else).
 */

export type AttachmentKind = 'photo' | 'video';

const BY_EXTENSION: Record<string, { kind: AttachmentKind; mime: string }> = {
  jpg: { kind: 'photo', mime: 'image/jpeg' },
  jpeg: { kind: 'photo', mime: 'image/jpeg' },
  png: { kind: 'photo', mime: 'image/png' },
  webp: { kind: 'photo', mime: 'image/webp' },
  heic: { kind: 'photo', mime: 'image/heic' },
  heif: { kind: 'photo', mime: 'image/heif' },
  mp4: { kind: 'video', mime: 'video/mp4' },
  m4v: { kind: 'video', mime: 'video/mp4' },
  mov: { kind: 'video', mime: 'video/quicktime' },
  webm: { kind: 'video', mime: 'video/webm' },
};

const MIMES = new Set(Object.values(BY_EXTENSION).map((v) => v.mime));

export const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif';
export const VIDEO_ACCEPT = 'video/mp4,video/quicktime,video/webm,.mov,.m4v';

export function extensionOf(name: string): string {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(name);
  return m ? m[1]!.toLowerCase() : '';
}

/** Kind and MIME type from the file's type, or from its extension when the browser has none. */
export function classify(file: { name: string; type: string }): {
  kind: AttachmentKind;
  mime: string;
} | null {
  const byExt = BY_EXTENSION[extensionOf(file.name)];
  if (!byExt) return null;
  const type = file.type.toLowerCase();
  if (type && MIMES.has(type)) {
    const kind: AttachmentKind = type.startsWith('image/') ? 'photo' : 'video';
    return kind === byExt.kind ? { kind, mime: type } : null;
  }
  // Empty or generic type (common for HEIC/MOV): trust the extension; the server checks content.
  return type === '' || type === 'application/octet-stream' ? byExt : null;
}

export interface FileProblem {
  key: MessageKey;
  params?: Record<string, number>;
}

export function sizeProblem(
  kind: AttachmentKind,
  size: number,
  limits: FormLimits,
): FileProblem | null {
  const max = kind === 'photo' ? limits.max_photo_bytes : limits.max_video_bytes;
  if (size <= 0) return { key: 'publicForm.fileInvalid' };
  if (size > max) {
    return {
      key: kind === 'photo' ? 'publicForm.photoTooBig' : 'publicForm.videoTooBig',
      params: { mb: toMb(max) },
    };
  }
  return null;
}

export function toMb(bytes: number): number {
  return Math.round(bytes / (1024 * 1024));
}

/** Video duration in seconds from its metadata, or null if the browser cannot read it. */
export function videoDuration(file: Blob): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    const finish = (v: number | null) => {
      URL.revokeObjectURL(url);
      resolve(v);
    };
    const timer = window.setTimeout(() => finish(null), 8000);
    video.preload = 'metadata';
    video.muted = true;
    video.onloadedmetadata = () => {
      window.clearTimeout(timer);
      finish(Number.isFinite(video.duration) ? video.duration : null);
    };
    video.onerror = () => {
      window.clearTimeout(timer);
      finish(null);
    };
    video.src = url;
  });
}
