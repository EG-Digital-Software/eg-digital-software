import { Router } from 'express';
import multer from 'multer';
import { Role } from '@prisma/client';
import * as ctrl from '../controllers/customer.controller.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { authorizeTab, requireSection } from '../middleware/staffAccess.js';
import { buildTaskRouter } from './task.routes.js';
import {
  createCustomerSchema,
  updateCustomerSchema,
  listCustomerQuerySchema,
  addCredentialSchema,
  changePasswordSchema,
  assignedProductSchema,
  bulkAssignProductsSchema,
  updateAssignedProductSchema,
  updateProductGroupSchema,
} from '../validators/customer.validator.js';

const router = Router();
router.use(authenticate);
// Logins, passwords, impersonation and permanent deletes stay admin-only even
// for team members granted the Customers tab. Adding, editing, renewing and
// archiving customers come with the Overview sub-tab at edit level.
const adminOnly = authorize(Role.SUPER_ADMIN);

// Agreement documents: no size cap — the admin uploads contracts/agreements of
// any size or type, kept raw for original-quality download.
const docUpload = multer({ storage: multer.memoryStorage() });

// Microsoft Planner-style task board for a customer (full CRUD for admins).
// Team members get in through the Tasks tab or the customer's Task sub-tab.
router.use('/:clientId/tasks', authorizeTab(['tasks', 'customers.task']), buildTaskRouter());

// Everything below is the Customers tab; Billing, Tasks, Payments and Products
// may read customers (pickers, invoice and task screens).
// Writes then also need the sub-tab they belong to at edit level (a role can
// grant e.g. Agreement as view-only and Products & Licences as editable).
router.use(authorizeTab(['customers'], ['billing', 'tasks', 'payments', 'products', 'dashboard']));
const overview = requireSection('customers.overview');
const agreement = requireSection('customers.agreement');
const products = requireSection('customers.products');
const history = requireSection('customers.history');

router.get('/', validate({ query: listCustomerQuerySchema }), ctrl.list);
// Must precede `/:clientId` or "next-client-id" would be read as a Client ID.
router.get('/next-client-id', ctrl.nextClientId);
// The signed-in admin's name + IP for an agreement's "Signed By" footer.
router.get('/signer', ctrl.signer);
router.get('/:clientId', ctrl.getOne);
// Read-only "view as client" — mints an impersonation token for the admin.
router.post('/:clientId/impersonate', adminOnly, ctrl.impersonate);
// Renew the account (ACTIVE for N months). Body: { months: 1-60 }.
router.post('/:clientId/renew', overview, ctrl.renewAccount);
// Suspend the account or set it to trial. Body: { status: 'SUSPENDED' | 'ACTIVE_TRIAL' }.
router.post('/:clientId/account-status', overview, ctrl.setAccountStatus);
// Reveal the customer's portal password (admin-only, like every route here).
// Agreement Document uploads (admin-only, like every route here).
router.post('/:clientId/documents', agreement, docUpload.single('file'), ctrl.uploadDocument);
// Stream the PDF through the API so the in-app viewer doesn't depend on storage CORS.
router.get('/:clientId/documents/:documentId/file', agreement, ctrl.documentFile);
router.patch('/:clientId/documents/:documentId', agreement, ctrl.updateDocument);
// Admin fills the fields the client left empty on the submitted copy.
router.post('/:clientId/documents/:documentId/fill', agreement, docUpload.single('file'), ctrl.fillDocument);
router.delete('/:clientId/documents/:documentId', agreement, ctrl.deleteDocument);

router.post('/:clientId/products', products, validate({ body: assignedProductSchema }), ctrl.assignProduct);
// Assign several products in one action (multi-select on the client detail page).
router.post('/:clientId/products/bulk', products, validate({ body: bulkAssignProductsSchema }), ctrl.assignProducts);
// A licence "group" = the products sharing one licence key. Edit/remove as a unit.
router.put('/:clientId/product-groups/:licenceKey', products, validate({ body: updateProductGroupSchema }), ctrl.updateProductGroup);
router.delete('/:clientId/product-groups/:licenceKey', products, ctrl.removeProductGroup);
router.patch('/:clientId/products/:customerProductId', products, validate({ body: updateAssignedProductSchema }), ctrl.updateProduct);
router.delete('/:clientId/products/:customerProductId', products, ctrl.removeProduct);

// Account History: one timeline of the account, its products, invoices and payments.
router.get('/:clientId/history', history, ctrl.history);

router.get('/:clientId/credential', adminOnly, ctrl.revealCredential);
// Multiple portal logins per customer — the admin can grant access to others.
router.get('/:clientId/credentials', ctrl.listCredentials);
router.post('/:clientId/credentials', adminOnly, validate({ body: addCredentialSchema }), ctrl.addCredential);
router.get('/:clientId/credentials/:userId/reveal', adminOnly, ctrl.revealCredentialById);
router.patch(
  '/:clientId/credentials/:userId/password',
  adminOnly,
  validate({ body: changePasswordSchema }),
  ctrl.changeCredentialPassword
);
router.delete('/:clientId/credentials/:userId', adminOnly, ctrl.removeCredential);
router.post('/', overview, validate({ body: createCustomerSchema }), ctrl.create);
router.put('/:clientId', overview, validate({ body: updateCustomerSchema }), ctrl.update);
router.delete('/:clientId', overview, ctrl.archive);
// Permanent, irreversible delete — distinct from the soft archive above.
router.delete('/:clientId/permanent', adminOnly, ctrl.remove);

export default router;
