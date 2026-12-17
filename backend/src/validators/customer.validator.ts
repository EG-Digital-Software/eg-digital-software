import { z } from 'zod';

const addressSchema = z.object({
  line1: z.string().optional(),
  line2: z.string().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  postcode: z.string().optional(),
  country: z.string().optional(),
});

/** ISO-3166 alpha-2 country code for a phone number's dial code. */
const countryCode = z
  .string()
  .regex(/^[A-Z]{2}$/, 'Invalid country')
  .optional();

const optionalEmail = z.string().email().optional().or(z.literal(''));

export const BUSINESS_TYPES = [
  'HOSPITALITY_AND_TOURISM',
  'FARMING_AND_AGRICULTURE',
  'MINING',
  'FISHING_AND_FORESTRY',
  'MANUFACTURING',
  'CONSTRUCTION',
  'PROCESSING',
  'RETAIL_AND_WHOLESALE',
  'HEALTHCARE_AND_TRANSPORT',
  'INFORMATION_TECHNOLOGY',
  'EDUCATION_AND_RESEARCH',
  'FINANCE_AND_MEDIA',
] as const;

// Names carry letters, spaces, hyphens and apostrophes only — never digits.
const nameField = z
  .string()
  .trim()
  .regex(/^[\p{L}][\p{L} '-]*$/u, 'Use letters only')
  .optional()
  .or(z.literal(''));

const directorSchema = z.object({
  firstName: nameField,
  middleName: nameField,
  lastName: nameField,
  email: optionalEmail,
  contactNumber: z.string().optional(),
  contactNumberCountry: countryCode,
});

const itContactSchema = z.object({
  name: z.string().optional(),
  email: optionalEmail,
  phone: z.string().optional(),
  phoneCountry: countryCode,
});

export const assignedProductSchema = z.object({
  productId: z.string().uuid(),
  price: z.coerce.number().min(0).optional(),
  discountPercent: z.coerce.number().min(0).max(100).optional(),
  // What the agreed price is per (null = the product's own charge period).
  priceBasis: z.enum(['DAILY', 'MONTHLY']).nullable().optional(),
  unit: z.string().max(30).optional(),
  unitHoursEnabled: z.boolean().optional(),
  unitHours: z.coerce.number().min(0).optional(),
  advancePayment: z.boolean().optional(),
  taxRate: z.coerce.number().min(0).max(100).optional(),
  contractType: z.enum(['LOCKED', 'TRIAL']).optional(),
  gstType: z.enum(['INCLUSIVE', 'EXCLUSIVE']).optional(),
  invoicingTerm: z.string().max(60).optional().or(z.literal('')),
  licence: z.string().optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
  issueDate: z.coerce.date().optional(),
  expiryDate: z.coerce.date().optional(),
  notes: z.string().optional(),
});

// Assigning several products in one action — each entry is a full assignment,
// so the client can share the common terms (price, dates, contract) across the
// selected products or vary them per line.
export const bulkAssignProductsSchema = z.object({
  products: z.array(assignedProductSchema).min(1, 'Select at least one product').max(100),
});

// Editing a whole licence group: shared terms plus the desired final set of
// products (each with its own agreed price). Products dropped from the list are
// removed from the group; new ones are added — all under the one shared key.
export const updateProductGroupSchema = z.object({
  licenceKey: z.string().max(60).optional(),
  contractType: z.enum(['LOCKED', 'TRIAL']).optional(),
  gstType: z.enum(['INCLUSIVE', 'EXCLUSIVE']).optional(),
  invoicingTerm: z.string().max(60).optional().or(z.literal('')),
  unitHoursEnabled: z.boolean().optional(),
  unitHours: z.coerce.number().min(0).optional(),
  advancePayment: z.boolean().optional(),
  issueDate: z.coerce.date().optional(),
  expiryDate: z.coerce.date().optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
  products: z
    .array(
      z.object({
        productId: z.string().uuid(),
        price: z.coerce.number().min(0).optional(),
        discountPercent: z.coerce.number().min(0).max(100).optional(),
        priceBasis: z.enum(['DAILY', 'MONTHLY']).nullable().optional(),
        // Qty/Hours is now per product (defaults to 1); accepted per line so
        // each product in the group can carry its own multiplier.
        unitHoursEnabled: z.boolean().optional(),
        unitHours: z.coerce.number().min(0).optional(),
      })
    )
    .min(1, 'Select at least one product')
    .max(100),
});

// Editing an already-assigned product: same fields, all optional, including the
// product itself (admin can swap it for another). `approvalStatus` lets an admin
// approve a product a client added themselves.
export const updateAssignedProductSchema = assignedProductSchema
  .partial()
  .extend({ approvalStatus: z.enum(['PENDING', 'APPROVED']).optional() });

export const createCustomerSchema = z
  .object({
    // ── Company Information ──
    /// ISO-3166 alpha-2 registration country; drives which identifiers apply.
    registrationCountry: z.string().length(2).optional(),
    /// Country-specific identifiers keyed by field. Kept permissive — the exact
    /// field set is validated on the client from the per-country config.
    companyIdentifiers: z.record(z.string()).optional(),
    companyName: z.string().optional(),
    tradingAs: z.string().optional(),
    /// Every trading name; the first is mirrored into tradingAs.
    tradingNames: z.array(z.string()).optional(),
    businessType: z.string().max(60).optional().or(z.literal('')),
    principalAddress: addressSchema.optional(),
    billingAddress: addressSchema.optional(),
    sameAsPrincipal: z.boolean().optional(),

    // ── Contact Information ──
    contactPerson: z.string().optional(),
    contactEmail: optionalEmail,
    contactMobile: z.string().optional(),
    contactMobileCountry: countryCode,
    contactPosition: z.string().optional(),
    authorized: z.boolean().optional(),
    authorizedPerson: z.string().optional(),
    authorizedEmail: optionalEmail,
    authorizedMobile: z.string().optional(),
    authorizedMobileCountry: countryCode,

    // ── Invoicing Details ──
    billingContactPerson: z.string().optional(),
    billingContactNumber: z.string().optional(),
    billingContactNumberCountry: countryCode,
    billingEmail: optionalEmail,
    creditScore: z.coerce.number().int().min(0).max(1200).optional().or(z.literal('')),

    reference: z
      .string()
      .regex(/^[a-zA-Z0-9]*$/, 'Reference must be alphanumeric')
      .optional(),

    accountStatus: z.enum(['ACTIVE', 'ACTIVE_TRIAL', 'DORMANT', 'SUSPENDED']).optional(),

    /// Team member assigned as this client's account manager. Empty string clears it.
    accountManagerId: z.string().uuid().optional().or(z.literal('')),

    // ── Customer Credential (admin-provisioned portal login) ──
    // Present only when the admin sets or changes the login. Empty strings are
    // allowed so the form can submit the section untouched.
    credential: z
      .object({
        email: optionalEmail,
        password: z.string().min(8, 'At least 8 characters').optional().or(z.literal('')),
      })
      .optional(),

    directors: z.array(directorSchema).optional(),

    itContacts: z.array(itContactSchema).optional(),

    assignedProducts: z.array(assignedProductSchema).optional(),
  });

export const updateCustomerSchema = createCustomerSchema.partial();

export const addCredentialSchema = z.object({
  email: z.string().email('Enter a valid email'),
  password: z.string().min(8, 'At least 8 characters'),
});

export const changePasswordSchema = z.object({
  password: z.string().min(8, 'At least 8 characters'),
});

export const listCustomerQuerySchema = z.object({
  page: z.coerce.number().optional(),
  pageSize: z.coerce.number().optional(),
  search: z.string().optional(),
  /** "true" → match the search against the company / trading name only. */
  nameOnly: z.enum(['true', 'false']).optional(),
  status: z.enum(['ALL', 'ACTIVE', 'ARCHIVED', 'DORMANT', 'SUSPENDED', 'ACTIVE_TRIAL']).optional(),
  businessType: z.string().optional(),
  sortBy: z
    .enum(['createdAt', 'companyName', 'firstName', 'clientId', 'creditScore'])
    .optional(),
  sortDir: z.enum(['asc', 'desc']).optional(),
});
