import { Router } from 'express';
import authRoutes from './auth.routes.js';
import customerRoutes from './customer.routes.js';
import productRoutes from './product.routes.js';
import invoiceRoutes from './invoice.routes.js';
import paymentRoutes from './payment.routes.js';
import dashboardRoutes from './dashboard.routes.js';
import clientRoutes from './client.routes.js';
import supplierRoutes from './supplier.routes.js';
import employeeRoutes from './employee.routes.js';
import adminRoutes from './admin.routes.js';
import notificationRoutes from './notification.routes.js';
import geoRoutes from './geo.routes.js';
import abnRoutes from './abn.routes.js';
import fileRoutes from './file.routes.js';
import vaultRoutes from './vault.routes.js';
import feedbackRoutes from './feedback.routes.js';
import clientUploadRoutes from './clientUpload.routes.js';
import hrEmployeeRoutes from './hrEmployee.routes.js';
import hrAdminRoutes from './hrAdmin.routes.js';
import taskSeenRoutes from './taskSeen.routes.js';
import * as socialCtrl from '../controllers/social.controller.js';

const router = Router();

router.get('/health', (_req, res) => res.json({ success: true, message: 'ok', data: { up: true } }));
// Meta sends the customer back here after they sign in (public; the signed state identifies them).
router.get('/social/oauth/meta/callback', socialCtrl.metaCallback);
// TikTok sends the customer back here after they sign in (public; the signed state identifies them).
router.get('/social/oauth/tiktok/callback', socialCtrl.tiktokCallback);
router.get('/social/oauth/linkedin/callback', socialCtrl.linkedinCallback);
router.get('/social/oauth/google/callback', socialCtrl.googleCallback);

router.use('/auth', authRoutes);
router.use('/customers', customerRoutes);
router.use('/products', productRoutes);
router.use('/invoices', invoiceRoutes);
router.use('/payments', paymentRoutes);
router.use('/dashboard', dashboardRoutes);
router.use('/client', clientRoutes);
router.use('/supplier', supplierRoutes);
// HR portal (mounted before the wider /employee and /admin routers).
router.use('/employee/hr', hrEmployeeRoutes);
router.use('/admin/hr', hrAdminRoutes);
router.use('/employee', employeeRoutes);
router.use('/admin', adminRoutes);
router.use('/notifications', notificationRoutes);
router.use('/task-seen', taskSeenRoutes);
router.use('/geo', geoRoutes);
router.use('/abn', abnRoutes);
router.use('/files', fileRoutes);
router.use('/vault', vaultRoutes);
router.use('/feedback', feedbackRoutes);
router.use('/client-uploads', clientUploadRoutes);

export default router;
