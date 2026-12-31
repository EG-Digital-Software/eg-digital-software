import { z } from 'zod';

// The invoice's own payment link (e.g. a Stripe / PayPal / bank pay page). When
// set, "View and pay online", the QR code and "Pay now" all go straight to it.
// An empty string on update removes it (back to the built-in pay page).
const paymentLinkSchema = z
  .string()
  .trim()
  .max(2000, 'Payment link is too long')
  .refine((v) => v === '' || /^https?:\/\/[^\s]+\.[^\s]+/i.test(v), 'Enter a full link starting with https://')
  .optional();

const lineItemSchema = z.object({
  productId: z.string().uuid().optional(),
  sku: z.string().optional(),
  description: z.string().min(1, 'Description is required'),
  quantity: z.coerce.number().int().positive(),
  unitPrice: z.coerce.number().min(0),
  taxRate: z.coerce.number().min(0).max(100).default(0),
  contractType: z.enum(['LOCKED', 'TRIAL']).optional(),
  gstType: z.enum(['INCLUSIVE', 'EXCLUSIVE']).optional(),
});

export const createInvoiceSchema = z.object({
  clientId: z.string().min(1, 'Customer is required'),
  invoiceDate: z.coerce.date().optional(),
  dueDate: z.coerce.date().optional(),
  // The payment window only: how long the client has to pay.
  term: z.string().optional(),
  // Start of the next billing period — drives the billing period and pro-rata.
  nextBillingDate: z.coerce.date().optional(),
  customDays: z.coerce.number().int().positive().optional(),
  reference: z.string().optional(),
  discount: z.coerce.number().min(0).default(0),
  notes: z.string().optional(),
  status: z.enum(['DRAFT', 'SENT', 'PENDING']).optional(),
  // "Manual Invoice": a one-off that never starts the monthly auto-invoicing.
  isManual: z.boolean().optional(),
  paymentLink: paymentLinkSchema,
  items: z.array(lineItemSchema).min(1, 'At least one line item is required'),
});

// Editing an existing invoice — same shape as create minus the customer (an
// invoice can't be moved to another client) and minus the initial status.
export const updateInvoiceSchema = z.object({
  invoiceDate: z.coerce.date().optional(),
  dueDate: z.coerce.date().optional(),
  // The payment window only: how long the client has to pay.
  term: z.string().optional(),
  // Start of the next billing period — drives the billing period and pro-rata.
  nextBillingDate: z.coerce.date().optional(),
  customDays: z.coerce.number().int().positive().optional(),
  reference: z.string().optional(),
  discount: z.coerce.number().min(0).default(0),
  notes: z.string().optional(),
  paymentLink: paymentLinkSchema,
  items: z.array(lineItemSchema).min(1, 'At least one line item is required'),
});

export const updateInvoiceStatusSchema = z.object({
  status: z.enum([
    'DRAFT',
    'SENT',
    'PENDING',
    'PARTIALLY_PAID',
    'PAID',
    'OVERDUE',
    'CANCELLED',
  ]),
});

export const INVOICE_STATUSES = [
  'DRAFT',
  'SENT',
  'PENDING',
  'PARTIALLY_PAID',
  'PAID',
  'OVERDUE',
  'CANCELLED',
] as const;

/**
 * `filter` drives the Billing tabs. They are computed from the balance and due
 * date rather than the stored status, because nothing in the system transitions
 * an invoice to OVERDUE when its due date passes — filtering on the stored
 * status alone would leave the Overdue tab permanently empty.
 */
export const listInvoiceQuerySchema = z.object({
  page: z.coerce.number().optional(),
  pageSize: z.coerce.number().optional(),
  search: z.string().optional(),
  status: z.enum(INVOICE_STATUSES).optional().or(z.literal('')),
  filter: z.enum(['all', 'outstanding', 'paid', 'overdue', 'draft']).optional().or(z.literal('')),
  clientId: z.string().optional(),
  // 'client' groups the Manage Billing list by customer (alphabetical) so an
  // admin can review and manage each client's invoices together.
  sort: z.enum(['client']).optional().or(z.literal('')),
});

/** Per-customer "Auto invoice" switch. Turning it on needs a start date. */
export const customerAutoInvoiceSchema = z
  .object({
    enabled: z.boolean(),
    // YYYY-MM-DD — the first day automatic invoicing may bill from.
    startDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Start date must be YYYY-MM-DD')
      .optional(),
  })
  .refine((v) => !v.enabled || !!v.startDate, {
    message: 'Choose the date automatic invoicing starts from',
    path: ['startDate'],
  });

/** Per-invoice switches: raise the next invoice automatically / email it. */
export const invoiceAutoSchema = z
  .object({
    autoNextInvoice: z.boolean().optional(),
    autoEmail: z.boolean().optional(),
  })
  .refine((v) => v.autoNextInvoice !== undefined || v.autoEmail !== undefined, {
    message: 'Nothing to change',
  });
