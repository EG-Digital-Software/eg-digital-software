import type { Request, Response } from 'express';
import { ActivityAction } from '@prisma/client';
import * as invoiceService from '../services/invoice.service.js';
import { logActivity } from '../services/activity.service.js';
import { asyncHandler, ok, parsePagination, paginated } from '../utils/http.js';

export const list = asyncHandler(async (req: Request, res: Response) => {
  const page = parsePagination(req.query);
  const { items, total } = await invoiceService.listInvoices({
    ...page,
    search: req.query.search as string | undefined,
    status: (req.query.status as string | undefined) || undefined,
    filter: (req.query.filter as never) || undefined,
    clientId: req.query.clientId as string | undefined,
    sort: (req.query.sort as never) || undefined,
  });
  return paginated(res, items, total, page);
});

export const nextReference = asyncHandler(async (_req: Request, res: Response) => {
  return ok(res, { reference: await invoiceService.previewNextInvoiceReference() });
});

export const getOne = asyncHandler(async (req: Request, res: Response) => {
  const invoice = await invoiceService.getInvoice(req.params.id);
  return ok(res, invoice);
});

export const create = asyncHandler(async (req: Request, res: Response) => {
  const invoice = await invoiceService.createInvoice(req.body);
  logActivity({
    userId: req.user?.sub,
    userType: req.user?.role,
    action: ActivityAction.INVOICE_CREATED,
    entityType: 'Invoice',
    entityId: invoice.id,
    metadata: { invoiceNumber: invoice.invoiceNumber, total: invoice.total.toString() },
  });
  return ok(res, invoice, 'Invoice created', 201);
});

export const update = asyncHandler(async (req: Request, res: Response) => {
  const invoice = await invoiceService.updateInvoice(req.params.id, req.body);
  logActivity({
    userId: req.user?.sub,
    userType: req.user?.role,
    action: ActivityAction.INVOICE_UPDATED,
    entityType: 'Invoice',
    entityId: invoice.id,
    metadata: { invoiceNumber: invoice.invoiceNumber, total: invoice.total.toString(), edited: true },
  });
  return ok(res, invoice, 'Invoice updated');
});

export const updateStatus = asyncHandler(async (req: Request, res: Response) => {
  const invoice = await invoiceService.updateStatus(req.params.id, req.body.status);
  logActivity({
    userId: req.user?.sub,
    userType: req.user?.role,
    action: ActivityAction.INVOICE_UPDATED,
    entityType: 'Invoice',
    entityId: invoice.id,
    metadata: { status: invoice.status },
  });
  return ok(res, invoice, 'Invoice updated');
});

export const send = asyncHandler(async (req: Request, res: Response) => {
  const { recipients } = await invoiceService.sendInvoiceEmail(req.params.id);
  logActivity({
    userId: req.user?.sub,
    userType: req.user?.role,
    action: ActivityAction.INVOICE_UPDATED,
    entityType: 'Invoice',
    entityId: req.params.id,
    metadata: { sentTo: recipients.join(', ') },
  });
  return ok(res, { recipients }, `Invoice sent to ${recipients.join(', ')}`);
});

export const remove = asyncHandler(async (req: Request, res: Response) => {
  const { invoiceNumber, customerId } = await invoiceService.deleteInvoice(req.params.id);
  logActivity({
    userId: req.user?.sub,
    userType: req.user?.role,
    action: ActivityAction.INVOICE_UPDATED,
    entityType: 'Invoice',
    entityId: req.params.id,
    // The invoice is gone, so the customer rides along for their Account History.
    metadata: { deleted: true, invoiceNumber, customerId },
  });
  return ok(res, { id: req.params.id }, `Invoice ${invoiceNumber} deleted`);
});

/** Public, read-only invoice for the printable "Download PDF" page. */
export const getDocument = asyncHandler(async (req: Request, res: Response) => {
  const invoice = await invoiceService.getInvoiceDocument(req.params.id, req.query.demo === '1');
  return ok(res, invoice);
});

export const getPublic = asyncHandler(async (req: Request, res: Response) => {
  const invoice = await invoiceService.getPublicInvoice(req.params.id);
  return ok(res, invoice);
});

/** Per-customer "Auto invoice" switch. Body: { enabled, startDate? (YYYY-MM-DD) }. */
export const setCustomerAutoInvoice = asyncHandler(async (req: Request, res: Response) => {
  const { before, customer } = await invoiceService.setCustomerAutoInvoice(req.params.clientId, req.body);
  logActivity({
    userId: req.user?.sub,
    userType: req.user?.role,
    action: ActivityAction.CUSTOMER_UPDATED,
    entityType: 'Customer',
    entityId: customer.id,
    metadata: {
      autoInvoiceFrom: before.autoInvoiceEnabled,
      autoInvoiceTo: customer.autoInvoiceEnabled,
      autoInvoiceStartDate: customer.autoInvoiceStartDate?.toISOString() ?? null,
    },
  });
  return ok(res, customer, customer.autoInvoiceEnabled ? 'Auto invoice turned on' : 'Auto invoice turned off');
});

/** Per-invoice switches. Body: { autoNextInvoice?, autoEmail? }. */
export const setAuto = asyncHandler(async (req: Request, res: Response) => {
  const invoice = await invoiceService.setInvoiceAuto(req.params.id, req.body);
  logActivity({
    userId: req.user?.sub,
    userType: req.user?.role,
    action: ActivityAction.INVOICE_UPDATED,
    entityType: 'Invoice',
    entityId: invoice.id,
    metadata: {
      invoiceNumber: invoice.invoiceNumber,
      autoNextInvoice: invoice.autoNextInvoice,
      autoEmail: invoice.autoEmail,
    },
  });
  return ok(res, invoice, 'Invoice automation updated');
});
