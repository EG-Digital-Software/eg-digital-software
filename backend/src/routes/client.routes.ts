import { Router } from 'express';
import multer from 'multer';
import { CustomerAccountStatus, Role } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { resolveCustomerId } from '../services/client.service.js';
import { latestSuspension } from '../services/customer.service.js';
import { suspendIfOverdue } from '../services/overdueSuspension.service.js';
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

// Suspended account: the portal locks every tab but the Overview, and the API
// refuses everything except what the Overview reads. When the suspension is
// for an overdue payment, Invoices stay open too so the client can pay.
// Every request first checks for overdue invoices, so an account is suspended
// the moment its payment term has passed (not only at the scheduled check).
const OVERVIEW_READS = new Set(['/profile', '/dashboard', '/invoices', '/products']);
const isInvoicePage = (path: string) => /^\/invoices\/[^/]+$/.test(path);
router.use(async (req, _res, next) => {
  try {
    const customerId = req.user?.cid ?? (await resolveCustomerId(req.user!.sub));
    await suspendIfOverdue(customerId);
    if (req.method === 'GET' && OVERVIEW_READS.has(req.path)) return next();
    const customer = await prisma.customer.findUnique({ where: { id: customerId }, select: { accountStatus: true } });
    if (customer?.accountStatus === CustomerAccountStatus.SUSPENDED) {
      const forPayment = (await latestSuspension(customerId)).forPayment;
      if (forPayment && req.method === 'GET' && isInvoicePage(req.path)) return next();
      return next(ApiError.forbidden('Your account is suspended. Please contact EG Admin.'));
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
