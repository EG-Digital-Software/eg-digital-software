import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { storage } from '../services/storage/index.js';
import { heicToJpeg } from '../services/heicPreview.service.js';
import { asyncHandler } from '../utils/http.js';

const router = Router();

const downloadQuerySchema = z.object({
  url: z.string().url().max(2048),
  name: z.string().min(1).max(255),
});

const downloadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Save a stored file (chat/attachment/archive) under its own name. Redirects to
 * a short-lived signed storage link that carries Content-Disposition:
 * attachment, so the browser streams the file straight to disk — videos and
 * very large files download instead of opening in a tab or failing in memory.
 * Public like the files themselves (the container is publicly readable); only
 * files in our own storage are accepted, so this is not an open redirect.
 */
router.get(
  '/download',
  downloadLimiter,
  asyncHandler(async (req, res) => {
    const parsed = downloadQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ success: false, message: 'Invalid download link' });
    const target = await storage.downloadUrl(parsed.data.url, parsed.data.name);
    if (!target) return res.status(404).json({ success: false, message: 'File not found' });
    res.setHeader('Cache-Control', 'no-store');
    return res.redirect(302, target);
  })
);

const heicQuerySchema = z.object({ url: z.string().min(1).max(2048) });

const heicLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * A stored HEIC/HEIF photo as a JPEG, for screens that can't draw HEIC (the
 * Android app). Public like the files themselves; only HEIC files in our own
 * storage are accepted. Stored files never change, so the result is cached.
 */
router.get(
  '/heic-preview',
  heicLimiter,
  asyncHandler(async (req, res) => {
    const parsed = heicQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ success: false, message: 'Invalid file link' });
    const url = parsed.data.url;
    const key = storage.keyOf(url);
    const ours = key !== url || url.startsWith('/uploads/');
    if (!ours || !key || key.split('/').includes('..') || !/\.(heic|heif)$/i.test(key)) {
      return res.status(400).json({ success: false, message: 'Not a stored HEIC file' });
    }
    let jpeg: Buffer | null;
    try {
      jpeg = await heicToJpeg(key, () => storage.read(url));
    } catch {
      return res.status(422).json({ success: false, message: 'Could not convert this photo' });
    }
    if (!jpeg) return res.status(404).json({ success: false, message: 'File not found' });
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return res.send(jpeg);
  })
);

export default router;
