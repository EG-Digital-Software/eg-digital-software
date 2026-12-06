/** HEIC/HEIF by MIME type or file name (Windows often sends an empty type for .heic). */
export function isHeic(name?: string | null, contentType?: string | null): boolean {
  const t = (contentType ?? '').toLowerCase();
  return t === 'image/heic' || t === 'image/heif' || t === 'image/heic-sequence' || t === 'image/heif-sequence' || /\.(heic|heif)$/i.test(name ?? '');
}

/** True when the file is an image we can show — any image/* type, or a HEIC by name. */
export const isImageLike = (name?: string | null, contentType?: string | null) =>
  (contentType ?? '').startsWith('image/') || isHeic(name, contentType);
