import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.js';
import { asyncHandler, ok } from '../utils/http.js';
import { ApiError } from '../utils/ApiError.js';
import * as taskSeen from '../services/taskSeen.service.js';

const router = Router();
router.use(authenticate); // any role — each user only ever reads/writes their own marks

router.get(
  '/',
  asyncHandler(async (req: Request, res: Response) => ok(res, await taskSeen.listSeen(req.user!.sub)))
);

const markBody = z.object({ taskId: z.string().min(1), upTo: z.coerce.date() });

router.post(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = markBody.safeParse(req.body);
    if (!parsed.success) throw ApiError.badRequest('taskId and upTo are required');
    // An admin viewing a client's portal must not clear that client's dots.
    if (req.user!.imp) return ok(res, null);
    return ok(res, await taskSeen.markSeen(req.user!.sub, parsed.data.taskId, parsed.data.upTo));
  })
);

export default router;
