import { Router } from 'express';
import multer from 'multer';
import { CustomerAccountStatus, Role } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { resolveCustomerId } from '../services/client.service.js';
import * as ctrl from '../controllers/client.controller.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { buildTaskRouter } from './task.routes.js';
import { ApiError } from '../utils/ApiError.js';
import {
  listClientInvoiceQuerySchema,
  listClientProductQuerySchema,
} from '../validators/client.validator.js';

const router = Router();
router.use(authenticate, authorize(Role.CLIENT));

// When an admin is viewing this portal (impersonation token) it is read-only,
// unless the admin opened it in Edit mode — then they can act on the client's behalf.
router.use((req, _res, next) => {
  if (req.user?.imp && !req.user.edit && req.method !== 'GET') {
    return next(ApiError.forbidden('Read-only: you are viewing this portal as an admin'));
  }
  next();
});

// A suspended account sees only its Overview and Invoices: the portal locks
// every other tab, and the API refuses everything except what those read.
const SUSPENDED_OPEN = new Set(['/profile', '/dashboard', '/invoices', '/products']);
const suspendedOpen = (path: string) => SUSPENDED_OPEN.has(path) || /^\/invoices\/[^/]+$/.test(path);
router.use(async (req, _res, next) => {
  try {
    if (req.method === 'GET' && suspendedOpen(req.path)) return next();
    const customerId = req.user?.cid ?? (await resolveCustomerId(req.user!.sub));
    const customer = await prisma.customer.findUnique({ where: { id: customerId }, select: { accountStatus: true } });
    if (customer?.accountStatus === CustomerAccountStatus.SUSPENDED) {
      return next(ApiError.forbidden('Your account is suspended. Please contact EG admin.'));
    }
    next();
  } catch (err) {
    next(err);
  }
});

// Signed agreement uploads: no size cap — the filled + flattened PDF is stored raw.
const docUpload = multer({ storage: multer.memoryStorage() });

// Read-only view of this customer's task board, plus comments/attachments.
router.use('/tasks', buildTaskRouter(true));

// Lightweight task list for the dashboard and the nav's new-activity dot.
router.get('/task-summary', ctrl.taskSummary);
router.get('/profile', ctrl.profile);
router.get('/dashboard', ctrl.dashboard);
router.get('/invoices', validate({ query: listClientInvoiceQuerySchema }), ctrl.invoices);
router.get('/invoices/:id', ctrl.invoice);
router.get('/products', validate({ query: listClientProductQuerySchema }), ctrl.products);
router.get('/available-products', ctrl.availableProducts);
// A client can add a product to their own account; it starts PENDING approval.
router.post('/products', ctrl.addProduct);

// Agreement PDF bytes for the in-app viewer (proxied, so no storage CORS needed).
router.get('/documents/:documentId/file', ctrl.documentFile);
// Submit a filled + signed copy of an agreement PDF for admin approval.
router.get('/signer', ctrl.signer);
router.post('/documents/:documentId/sign', docUpload.single('file'), ctrl.signDocument);

export default router;
