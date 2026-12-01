import { z } from 'zod';

/** ABN is 11 digits; blank is allowed while an operator is still filling it in. */
const abnField = z
  .string()
  .max(20)
  .transform((v) => v.replace(/\D/g, ''))
  .refine((v) => v.length === 0 || v.length === 11, 'ABN must be 11 digits')
  .optional();

export const organisationSettingsSchema = z.object({
  companyName: z.string().min(1, 'Company name is required').max(120).optional(),
  legalName: z.string().max(160).optional(),
  abn: abnField,
  addressLine1: z.string().max(160).optional(),
  addressLine2: z.string().max(160).optional(),
  city: z.string().max(80).optional(),
  state: z.string().max(40).optional(),
  postcode: z.string().max(20).optional(),
  country: z.string().max(80).optional(),
  billingEmail: z.string().email('Enter a valid email').optional().or(z.literal('')),
  supportEmail: z.string().email('Enter a valid email').optional().or(z.literal('')),
  phone: z.string().max(30).optional(),
  phoneCountry: z.string().regex(/^[A-Z]{2}$/, 'Invalid country').optional(),
  website: z.string().max(200).optional(),
  disputeWindowDays: z.coerce.number().int().min(0).max(365).optional(),
  locale: z.string().max(20).optional(),
  currency: z.string().max(10).optional(),
});

export const paymentSettingsSchema = z.object({
  provider: z.enum(['worldline', 'mock', 'stripe', 'razorpay']).optional(),
  publishableKey: z.string().max(255).optional(),
  // Only sent when the admin wants to change it; blank keeps the stored value.
  secretKey: z.string().max(255).optional(),
  worldlineEnvironment: z.enum(['live', 'test']).optional(),
  worldlineMerchantId: z.string().max(60).optional(),
  worldlineApiKeyId: z.string().max(120).optional(),
  // Secrets, like secretKey, are blank unless the admin is replacing them.
  worldlineApiSecret: z.string().max(255).optional(),
  worldlineWebhookKeyId: z.string().max(120).optional(),
  worldlineWebhookSecret: z.string().max(255).optional(),
  cardPaymentsEnabled: z.boolean().optional(),
  payOnlineCardEnabled: z.boolean().optional(),
  upiEnabled: z.boolean().optional(),
  upiId: z.string().max(120).optional(),
  bankTransferEnabled: z.boolean().optional(),
  bankName: z.string().max(120).optional(),
  accountName: z.string().max(120).optional(),
  bsb: z.string().max(20).optional(),
  accountNumber: z.string().max(40).optional(),
  payInstructions: z.string().max(2000).optional(),
});

/** Set the single, global account manager shown to every client. Blank clears it. */
export const accountManagerSettingSchema = z.object({
  employeeId: z.string().uuid().optional().or(z.literal('')).or(z.null()),
});

/** Admin creating a team (EMPLOYEE) login directly from the Approvals page. */
export const createEmployeeSchema = z.object({
  firstName: z.string().min(1, 'First name is required').max(60),
  lastName: z.string().max(60).optional().or(z.literal('')),
  email: z.string().email('Enter a valid email'),
  designation: z.string().max(80).optional().or(z.literal('')),
  password: z.string().min(8, 'At least 8 characters'),
});

/** Admin editing a team member's profile from the Approvals page. */
export const updateEmployeeSchema = z.object({
  firstName: z.string().min(1, 'First name is required').max(60).optional(),
  lastName: z.string().max(60).optional().or(z.literal('')),
  email: z.string().email('Enter a valid email').optional(),
  designation: z.string().max(80).optional().or(z.literal('')),
  phone: z.string().max(40).optional().or(z.literal('')),
});

/** Admin resetting a team member's password. */
export const employeePasswordSchema = z.object({
  password: z.string().min(8, 'At least 8 characters'),
});

export const listRegistrationQuerySchema = z.object({
  page: z.coerce.number().optional(),
  pageSize: z.coerce.number().optional(),
  search: z.string().optional(),
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional().or(z.literal('')),
  role: z.enum(['CLIENT', 'SUPPLIER', 'EMPLOYEE']).optional().or(z.literal('')),
});

const staffTab = z.enum(['dashboard', 'customers', 'tasks', 'billing', 'products', 'payments', 'reports', 'preview']);
/** Permission key (tab or "tab.section") → level; unknown keys are dropped by the service. */
const staffAccess = z.record(z.string().max(40), z.enum(['view', 'edit']));

/** Admin creating a team role and choosing which admin tabs it grants. */
export const createTeamRoleSchema = z.object({
  name: z.string().trim().min(1, 'Role name is required').max(60),
  tabs: z.array(staffTab).max(20).default([]),
  access: staffAccess.optional(),
});

export const updateTeamRoleSchema = z.object({
  name: z.string().trim().min(1, 'Role name is required').max(60).optional(),
  tabs: z.array(staffTab).max(20).optional(),
  access: staffAccess.optional(),
});

/** Replace the roles a team member holds. */
export const employeeRolesSchema = z.object({
  roleIds: z.array(z.string().uuid()).max(50),
});

/** Preview › Website showcases (old vs new website). */
const showcaseUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => v === '' || /^https?:\/\/[^\s]+$/i.test(v), 'Enter a full website address, starting with https://')
  .nullable()
  .optional();
const showcaseBase = {
  clientId: z.string().trim().min(1).max(40),
  title: z.string().trim().max(120),
  oldArchiveId: z.string().uuid().nullable().optional(),
  oldSiteUrl: showcaseUrl,
  newSiteUrl: showcaseUrl,
  newArchiveId: z.string().uuid().nullable().optional(),
  status: z.enum(['DRAFT', 'PUBLISHED']),
  newLaunchedAt: z.string().datetime({ offset: true }).or(z.string().date()).nullable().optional(),
};
export const createShowcaseSchema = z.object({
  ...showcaseBase,
  title: showcaseBase.title.optional(),
  status: showcaseBase.status.optional(),
});
export const updateShowcaseSchema = z.object(showcaseBase).partial();
/** A task's old/new website links (Archive tab); blank clears one. */
export const taskSiteLinksSchema = z.object({ oldSiteUrl: showcaseUrl, newSiteUrl: showcaseUrl });
