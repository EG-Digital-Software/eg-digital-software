import { Router, type Request } from 'express';
import multer from 'multer';
import { Role } from '@prisma/client';
import { z } from 'zod';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler, ok } from '../utils/http.js';
import { ApiError } from '../utils/ApiError.js';
import { findById } from '../services/accounts.js';
import * as uploads from '../services/clientUpload.service.js';

/**
 * Upload tab — Admin and Team portals only (clients never reach this API).
 * Pick a client, upload any file of any size. Only admins can upload or
 * delete; the Team portal is download-only.
 */
const router = Router();
router.use(authenticate, authorize(Role.SUPER_ADMIN, Role.EMPLOYEE));

// Local-dev fallback (storage without direct uploads): no size cap, like task files.
const upload = multer({ storage: multer.memoryStorage() });

async function actorOf(req: Request): Promise<uploads.UploadActor> {
  const { sub, role, email } = req.user!;
  const acc = await findById(role, sub);
  if (!acc || !acc.isActive) throw ApiError.unauthorized();
  return { id: sub, type: role, name: `${acc.firstName ?? ''} ${acc.lastName ?? ''}`.trim() || email };
}

const adminOnly = authorize(Role.SUPER_ADMIN);

const customerParam = z.object({ customerId: z.string().uuid() });
const fileParams = customerParam.extend({ fileId: z.string().uuid() });
const uploadUrlBody = z.object({ fileName: z.string().trim().min(1).max(255) });
const directUpload = z.object({
  url: z.string().url().max(2048),
  fileName: z.string().trim().min(1).max(255),
  size: z.number().int().nonnegative(),
  contentType: z.string().max(255).optional(),
});

router.get(
  '/customers',
  asyncHandler(async (_req, res) => ok(res, await uploads.listCustomers()))
);

router.get(
  '/:customerId/files',
  validate({ params: customerParam }),
  asyncHandler(async (req, res) => ok(res, await uploads.listFiles(req.params.customerId)))
);

router.post(
  '/:customerId/upload-url',
  adminOnly,
  validate({ params: customerParam, body: uploadUrlBody }),
  asyncHandler(async (req, res) => ok(res, await uploads.createUploadUrl(req.params.customerId, req.body.fileName)))
);

router.post(
  '/:customerId/files',
  adminOnly,
  validate({ params: customerParam }),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const actor = await actorOf(req);
    if (req.file) return ok(res, await uploads.addFile(req.params.customerId, actor, req.file), 'Uploaded', 201);
    const parsed = directUpload.safeParse(req.body?.upload);
    if (!parsed.success) throw ApiError.badRequest('No file was sent');
    return ok(res, await uploads.addFile(req.params.customerId, actor, parsed.data), 'Uploaded', 201);
  })
);

router.delete(
  '/:customerId/files/:fileId',
  validate({ params: fileParams }),
  asyncHandler(async (req, res) => {
    if (req.user!.role !== Role.SUPER_ADMIN) throw ApiError.forbidden('Only an admin can delete uploaded files');
    return ok(res, await uploads.deleteFile(req.params.customerId, req.params.fileId), 'Deleted');
  })
);

export default router;
