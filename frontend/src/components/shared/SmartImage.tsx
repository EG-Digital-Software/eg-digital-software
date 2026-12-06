import { useEffect, useState, type ImgHTMLAttributes } from 'react';
import { isHeic } from '@/lib/heic';

/**
 * <img> that also shows iPhone HEIC/HEIF photos. Only Safari can draw HEIC,
 * so elsewhere the file is fetched and turned into a JPEG in the browser
 * (the converter loads on first use only). Other images render untouched.
 */

const converted = new Map<string, Promise<string>>();
// One conversion at a time so a folder of HEIC photos doesn't freeze the page.
let chain: Promise<unknown> = Promise.resolve();

function toJpegUrl(src: string): Promise<string> {
  let p = converted.get(src);
  if (!p) {
    const job = chain.then(async () => {
      const res = await fetch(src);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const { heicTo } = await import('heic-to');
      const jpeg = await heicTo({ blob, type: 'image/jpeg', quality: 0.8 });
      return URL.createObjectURL(jpeg);
    });
    chain = job.catch(() => undefined);
    p = job;
    // A failed attempt may be retried later (e.g. after a network blip).
    p.catch(() => converted.delete(src));
    converted.set(src, p);
  }
  return p;
}

type Props = ImgHTMLAttributes<HTMLImageElement> & {
  src: string;
  /** File name, used to spot HEIC files when the MIME type is missing. */
  fileName?: string | null;
  contentType?: string | null;
};

const canDrawHeic = typeof navigator !== 'undefined' && /^((?!chrome|android|crios|fxios|edg).)*safari/i.test(navigator.userAgent);

export function SmartImage({ src, fileName, contentType, ...rest }: Props) {
  const heic = !canDrawHeic && isHeic(fileName, contentType);
  const [out, setOut] = useState<{ from: string; url: string } | null>(null);

  useEffect(() => {
    if (!heic || !src) return;
    let alive = true;
    toJpegUrl(src).then(
      (url) => alive && setOut({ from: src, url }),
      () => alive && setOut({ from: src, url: src })
    );
    return () => {
      alive = false;
    };
  }, [heic, src]);

  if (!heic) return <img src={src} {...rest} />;
  if (out?.from !== src) {
    // Converting: keep the box size with a soft placeholder.
    return <span aria-busy="true" className={rest.className} style={{ ...rest.style, display: 'inline-block', background: 'var(--line, #e5e7eb)' }} />;
  }
  return <img src={out.url} {...rest} />;
}
