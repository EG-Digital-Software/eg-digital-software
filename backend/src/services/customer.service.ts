import {
  Prisma,
  CustomerStatus,
  CustomerAccountStatus,
  AddressType,
  LicenceStatus,
  ActivityAction,
  Role,
} from '@prisma/client';
import fs from 'node:fs/promises';
import path from 'node:path';
import argon2 from 'argon2';
import { isDemoContext, prisma } from '../config/prisma.js';
import { storage } from './storage/index.js';
import { logger } from '../config/logger.js';
import { ApiError } from '../utils/ApiError.js';
import type { PageQuery } from '../utils/http.js';
import { encryptSecret, decryptSecret } from '../utils/secretBox.js';
import { reserveStock } from './product.service.js';
import { billCustomerNow } from './recurringBilling.service.js';
import { removeAssignmentsFromUnpaidInvoices, syncUnpaidInvoicesSafely } from './invoice.service.js';
import { nextSequence, formatClientId, formatLicenceKey } from '../utils/sequence.js';
import { computeLicenceStatus } from '../utils/licence.js';
import { effectiveAccountStatus, dormancyCutoff } from '../utils/accountStatus.js';
import { signImpersonationToken } from '../utils/tokens.js';
import { pushToCustomer } from './push.service.js';

/**
 * The customer-list filter. `ALL` is every non-archived customer and `ARCHIVED`
 * the archived ones; `ACTIVE`, `ACTIVE_TRIAL`, `DORMANT` and `SUSPENDED` narrow
 * the non-archived set by the *effective* status shown in the table — matching
 * what the operator sees.
 */
export type CustomerListStatus = 'ALL' | 'ACTIVE' | 'ARCHIVED' | 'DORMANT' | 'SUSPENDED' | 'ACTIVE_TRIAL';

interface ListParams extends PageQuery {
  search?: string;
  /** Match the search against the company / trading name only (admin launcher). */
  nameOnly?: boolean;
  status?: CustomerListStatus;
  businessType?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
}

export async function listCustomers(params: ListParams) {
  const where: Prisma.CustomerWhereInput = {};
  const status = params.status ?? 'ALL';

  if (status === 'ARCHIVED') {
    where.status = CustomerStatus.ARCHIVED;
  } else {
    // Account-status filters live inside the working (non-archived) set.
    where.status = CustomerStatus.ACTIVE;
    if (status === 'SUSPENDED') {
      // Suspended is always a pinned override, so stored == effective.
      where.accountStatus = CustomerAccountStatus.SUSPENDED;
    } else if (status === 'ACTIVE_TRIAL') {
      // Active-Trial is a pinned override, so stored == effective.
      where.accountStatus = CustomerAccountStatus.ACTIVE_TRIAL;
    } else if (status === 'ACTIVE') {
      // Effective active: stored active and not lapsed into dormancy — a
      // renewal still running, created within the grace period, or a recent invoice.
      where.accountStatus = CustomerAccountStatus.ACTIVE;
      // Kept inside AND so a name search (which sets where.OR) doesn't replace it.
      where.AND = [
        {
          OR: [
            { accountRenewedUntil: { gt: new Date() } },
            { createdAt: { gte: dormancyCutoff() } },
            { invoices: { some: { invoiceDate: { gte: dormancyCutoff() } } } },
          ],
        },
      ];
    } else if (status === 'DORMANT') {
      // Effective dormant: pinned dormant, or active with no recent invoice.
      where.AND = [
        {
          OR: [
            { accountStatus: CustomerAccountStatus.DORMANT },
            {
              accountStatus: CustomerAccountStatus.ACTIVE,
              invoices: { none: { invoiceDate: { gte: dormancyCutoff() } } },
              createdAt: { lt: dormancyCutoff() },
              // …and no admin renewal still running.
              OR: [{ accountRenewedUntil: null }, { accountRenewedUntil: { lte: new Date() } }],
            },
          ],
        },
      ];
    }
    // status === 'ALL' keeps the whole non-archived set.
  }

  // businessType is a comma-separated list, so match by substring.
  if (params.businessType) where.businessType = { contains: params.businessType };

  if (params.search && params.nameOnly) {
    // Admin launcher: a client is picked by name, so e-mail, city or country
    // ("aus" → Australia) must not pull in every client.
    const like = { contains: params.search.trim(), mode: 'insensitive' as const };
    where.OR = [{ companyName: like }, { tradingAs: like }];
  } else if (params.search) {
    const q = params.search.trim();
    const like = { contains: q, mode: 'insensitive' as const };
    where.OR = [
      { companyName: like },
      { tradingAs: like },
      { clientId: like },
      { contactPerson: like },
      { contactEmail: like },
      { billingEmail: like },
      // ABN/ACN are stored as bare digits — match on what the operator typed
      // with any spacing removed, so "51 824 753 556" finds 51824753556.
      { abn: { contains: q.replace(/\D/g, '') || q } },
      { acn: { contains: q.replace(/\D/g, '') || q } },
      { contactMobile: { contains: q.replace(/\D/g, '') || q } },
      // The list shows a Location column, so let operators search by it too.
      { addresses: { some: { OR: [{ city: like }, { country: like }] } } },
    ];
  }

  const orderBy: Prisma.CustomerOrderByWithRelationInput = params.sortBy
    ? { [params.sortBy]: params.sortDir ?? 'asc' }
    : { createdAt: 'desc' };

  const [items, total] = await Promise.all([
    prisma.customer.findMany({
      where,
      orderBy,
      skip: params.skip,
      take: params.take,
      include: {
        _count: { select: { customerProducts: true } },
        invoices: { select: { status: true, total: true, amountPaid: true, invoiceDate: true } },
        customerProducts: { select: { status: true, expiryDate: true } },
        addresses: { select: { type: true, city: true, country: true } },
      },
    }),
    prisma.customer.count({ where }),
  ]);

  const withStatus = items.map((c) => ({
    ...c,
    accountStatusEffective: effectiveAccountStatus(
      c.accountStatus,
      c.invoices.map((i) => i.invoiceDate),
      c.createdAt,
      c.accountRenewedUntil
    ),
  }));

  return { items: withStatus, total };
}

/**
 * Best-effort preview of the Client ID the next customer will receive, shown on
 * the Add form. It peeks at the counter without incrementing, so it can shift if
 * another customer is created first — the real ID is assigned atomically on save.
 */
export async function previewNextClientId(): Promise<string> {
  const counter = await prisma.counter.findUnique({ where: { key: 'clientId' } });
  return formatClientId((counter?.value ?? 0) + 1);
}

/**
 * Mint an impersonation session so an admin can open a client's portal (every tab,
 * real data) without the client's password. The token carries the customer id
 * directly, so it works even for customers with no portal login. Read-only by
 * default — the client route layer refuses writes unless `edit` was chosen.
 */
export async function impersonateCustomer(clientId: string, edit = false) {
  const customer = await prisma.customer.findUnique({
    where: { clientId },
    select: { id: true, clientId: true, companyName: true, contactPerson: true },
  });
  if (!customer) throw ApiError.notFound('Customer not found');

  // Prefer the real portal login's identity when one exists.
  const login = await prisma.clientUser.findFirst({
    where: { customerId: customer.id },
    orderBy: { createdAt: 'asc' },
    select: { id: true, firstName: true, lastName: true, email: true, avatarUrl: true },
  });

  const displayName = (customer.companyName || customer.contactPerson || 'Client').trim();
  const accessToken = signImpersonationToken({
    sub: login?.id ?? customer.id,
    role: 'CLIENT',
    email: login?.email ?? '',
    cid: customer.id,
    ...(edit ? { edit: true } : {}),
    // Opened from inside the demo portal → stay on the demo database.
    ...(isDemoContext() ? { demo: true } : {}),
  });

  const user = {
    id: login?.id ?? customer.id,
    firstName: login?.firstName || displayName,
    lastName: login?.lastName || '',
    email: login?.email ?? '',
    role: 'CLIENT' as const,
    avatarUrl: login?.avatarUrl ?? null,
  };

  return {
    accessToken,
    user,
    company: { clientId: customer.clientId, companyName: customer.companyName },
  };
}

export async function getCustomerByClientId(clientId: string) {
  const customer = await prisma.customer.findUnique({
    where: { clientId },
    include: {
      addresses: true,
      directors: true,
      itContacts: true,
      documents: { orderBy: { createdAt: 'desc' } },
      customerProducts: { include: { product: true, licence: true } },
      invoices: { include: { payments: true }, orderBy: { createdAt: 'desc' } },
      accountManager: {
        select: { id: true, firstName: true, lastName: true, email: true, phone: true, avatarUrl: true, designation: true },
      },
    },
  });
  if (!customer) throw ApiError.notFound('Customer not found');
  // The portal login (if any) linked to this customer. Never expose the hash or
  // the encrypted copy here — only whether a login exists and its email.
  const login = await prisma.clientUser.findFirst({
    where: { customerId: customer.id },
    select: { email: true },
    orderBy: { createdAt: 'asc' },
  });
  return {
    ...customer,
    credentialEmail: login?.email ?? null,
    hasCredential: !!login,
    accountStatusEffective: effectiveAccountStatus(
      customer.accountStatus,
      customer.invoices.map((i) => i.invoiceDate),
      customer.createdAt,
      customer.accountRenewedUntil
    ),
  };
}

/** First + last name for a provisioned login, derived from the customer. */
function credentialName(customer: { contactPerson: string | null; companyName: string | null }) {
  const source = (customer.contactPerson || customer.companyName || 'Customer').trim();
  const [first, ...rest] = source.split(/\s+/);
  return { firstName: first || 'Customer', lastName: rest.join(' ') || 'Account' };
}

/**
 * An email may exist in AT MOST ONE portal table (see services/accounts.ts).
 * Enforce that inside the credential transaction, ignoring the login we're
 * updating.
 */
async function ensureEmailFree(
  tx: Prisma.TransactionClient,
  email: string,
  exceptClientUserId?: string
) {
  const e = email.toLowerCase();
  const [admin, client, supplier, employee] = await Promise.all([
    tx.adminUser.findUnique({ where: { email: e }, select: { id: true } }),
    tx.clientUser.findUnique({ where: { email: e }, select: { id: true } }),
    tx.supplierUser.findUnique({ where: { email: e }, select: { id: true } }),
    tx.employeeUser.findUnique({ where: { email: e }, select: { id: true } }),
  ]);
  const clash = admin || supplier || employee || (client && client.id !== exceptClientUserId);
  if (clash) throw ApiError.badRequest('That login email is already in use by another account');
}

/**
 * Create or update the customer's portal login from the admin form.
 *
 * A brand-new login is auto-approved so the customer can sign in immediately.
 * The password is stored twice: a one-way argon2 hash (used to authenticate)
 * and a reversible AES copy (so the admin can reveal it later, as required).
 */
async function upsertCredential(
  tx: Prisma.TransactionClient,
  customer: { id: string; contactPerson: string | null; companyName: string | null },
  credential?: { email?: string; password?: string }
) {
  if (!credential) return;
  const email = credential.email?.trim().toLowerCase() || '';
  const password = credential.password?.trim() || '';

  const existing = await tx.clientUser.findFirst({
    where: { customerId: customer.id },
    orderBy: { createdAt: 'asc' },
  });

  if (!existing) {
    // Nothing typed and no login yet — leave it alone.
    if (!email && !password) return;
    if (!email) throw ApiError.badRequest('A login email is required to create customer credentials');
    if (!password) throw ApiError.badRequest('A password is required to create customer credentials');
    await ensureEmailFree(tx, email);
    const { firstName, lastName } = credentialName(customer);
    await tx.clientUser.create({
      data: {
        firstName,
        lastName,
        email,
        passwordHash: await argon2.hash(password),
        passwordEnc: encryptSecret(password),
        approvalStatus: 'APPROVED',
        customerId: customer.id,
      },
    });
    return;
  }

  // Update the existing login — change the email and/or reset the password.
  const data: Prisma.ClientUserUpdateInput = {};
  if (email && email !== existing.email) {
    await ensureEmailFree(tx, email, existing.id);
    data.email = email;
  }
  if (password) {
    data.passwordHash = await argon2.hash(password);
    const enc = encryptSecret(password);
    if (enc) data.passwordEnc = enc;
  }
  if (Object.keys(data).length) {
    await tx.clientUser.update({ where: { id: existing.id }, data });
  }
}

/**
 * Reveal the customer's current portal password for an admin. Returns null when
 * no reveal copy exists (self-registered login, or set before encryption was
 * configured) — the admin can still reset it from the form.
 */
export async function revealCredential(clientId: string) {
  const customer = await prisma.customer.findUnique({
    where: { clientId },
    select: {
      users: {
        select: { email: true, passwordEnc: true },
        orderBy: { createdAt: 'asc' },
        take: 1,
      },
    },
  });
  if (!customer) throw ApiError.notFound('Customer not found');
  const login = customer.users[0];
  if (!login) throw ApiError.notFound('This customer has no portal login yet');
  const password = decryptSecret(login.passwordEnc);
  return { email: login.email, password, available: password !== null };
}

const CREDENTIAL_SELECT = {
  id: true,
  email: true,
  isActive: true,
  approvalStatus: true,
  createdAt: true,
} as const;

/**
 * Every portal login linked to this customer. An admin can grant access to more
 * than one person, so this returns the full list (no secrets — reveal is a
 * separate, explicit call).
 */
export async function listCredentials(clientId: string) {
  const customer = await prisma.customer.findUnique({
    where: { clientId },
    select: { users: { select: CREDENTIAL_SELECT, orderBy: { createdAt: 'asc' } } },
  });
  if (!customer) throw ApiError.notFound('Customer not found');
  return customer.users;
}

/**
 * Add an additional portal login for this customer so the admin can give access
 * to someone else. Auto-approved, exactly like the first login.
 */
export async function addCredential(clientId: string, input: { email?: string; password?: string }) {
  const customer = await prisma.customer.findUnique({
    where: { clientId },
    select: { id: true, contactPerson: true, companyName: true },
  });
  if (!customer) throw ApiError.notFound('Customer not found');
  const email = input.email?.trim().toLowerCase() || '';
  const password = input.password?.trim() || '';
  if (!email) throw ApiError.badRequest('A login email is required');
  if (!password) throw ApiError.badRequest('A password is required');
  await ensureEmailFree(prisma, email);
  const { firstName, lastName } = credentialName(customer);
  return prisma.clientUser.create({
    data: {
      firstName,
      lastName,
      email,
      passwordHash: await argon2.hash(password),
      passwordEnc: encryptSecret(password),
      approvalStatus: 'APPROVED',
      customerId: customer.id,
    },
    select: CREDENTIAL_SELECT,
  });
}

/** Reveal a specific login's password (admin only). */
export async function revealCredentialById(clientId: string, userId: string) {
  const customer = await prisma.customer.findUnique({ where: { clientId }, select: { id: true } });
  if (!customer) throw ApiError.notFound('Customer not found');
  const login = await prisma.clientUser.findFirst({
    where: { id: userId, customerId: customer.id },
    select: { email: true, passwordEnc: true },
  });
  if (!login) throw ApiError.notFound('Login not found for this customer');
  const password = decryptSecret(login.passwordEnc);
  return { email: login.email, password, available: password !== null };
}

/** Reset a specific login's password (admin only). Updates both the argon2 hash
 *  used to authenticate and the reversible copy the admin can later reveal. */
export async function changeCredentialPassword(clientId: string, userId: string, password?: string) {
  const customer = await prisma.customer.findUnique({ where: { clientId }, select: { id: true } });
  if (!customer) throw ApiError.notFound('Customer not found');
  const login = await prisma.clientUser.findFirst({
    where: { id: userId, customerId: customer.id },
    select: { id: true },
  });
  if (!login) throw ApiError.notFound('Login not found for this customer');
  const pw = password?.trim() || '';
  if (pw.length < 8) throw ApiError.badRequest('Password must be at least 8 characters');
  await prisma.clientUser.update({
    where: { id: login.id },
    data: { passwordHash: await argon2.hash(pw), passwordEnc: encryptSecret(pw) },
  });
  return { id: login.id };
}

/** Remove a portal login from this customer, revoking that person's access. */
export async function removeCredential(clientId: string, userId: string) {
  const customer = await prisma.customer.findUnique({ where: { clientId }, select: { id: true } });
  if (!customer) throw ApiError.notFound('Customer not found');
  const login = await prisma.clientUser.findFirst({
    where: { id: userId, customerId: customer.id },
    select: { id: true },
  });
  if (!login) throw ApiError.notFound('Login not found for this customer');
  await prisma.clientUser.delete({ where: { id: login.id } });
  return { id: login.id };
}

type AddressInput = Record<string, string | undefined>;

type CreateInput = {
  // Company Information
  registrationCountry?: string;
  /** Country-specific identifiers keyed by field, e.g. { abn, acn } or { companyNumber, vat }. */
  companyIdentifiers?: Record<string, string>;
  companyName?: string;
  tradingAs?: string;
  tradingNames?: string[];
  businessType?: string;
  principalAddress?: AddressInput;
  billingAddress?: AddressInput;
  sameAsPrincipal?: boolean;

  // Contact Information
  contactPerson?: string;
  contactEmail?: string;
  contactMobile?: string;
  contactMobileCountry?: string;
  contactPosition?: string;
  authorized?: boolean;
  authorizedPerson?: string;
  authorizedEmail?: string;
  authorizedMobile?: string;
  authorizedMobileCountry?: string;

  // Company C-Suite Details
  directors?: Array<{
    firstName?: string;
    middleName?: string;
    lastName?: string;
    email?: string;
    contactNumber?: string;
    contactNumberCountry?: string;
  }>;

  // IT Details — technical contacts (name / email / phone), repeatable.
  itContacts?: Array<{
    name?: string;
    email?: string;
    phone?: string;
    phoneCountry?: string;
  }>;

  // Invoicing Details
  billingEmail?: string;
  billingContactPerson?: string;
  billingContactNumber?: string;
  billingContactNumberCountry?: string;
  creditScore?: number | '';

  reference?: string;
  accountStatus?: CustomerAccountStatus;
  accountManagerId?: string;

  // Customer Credential — the admin-provisioned client portal login. Optional:
  // present it only when the admin is setting or changing the login.
  credential?: {
    email?: string;
    password?: string;
  };

  assignedProducts?: Array<{
    productId: string;
    price?: number;
    discountPercent?: number;
    priceBasis?: 'DAILY' | 'MONTHLY' | null;
    unit?: string;
    unitHoursEnabled?: boolean;
    unitHours?: number;
    advancePayment?: boolean;
    taxRate?: number;
    contractType?: 'LOCKED' | 'TRIAL';
    gstType?: 'INCLUSIVE' | 'EXCLUSIVE';
    invoicingTerm?: string;
    licence?: string;
    status?: 'ACTIVE' | 'SUSPENDED';
    issueDate?: Date;
    expiryDate?: Date;
    notes?: string;
  }>;
};

/** Empty strings arrive from cleared form inputs - persist them as NULL. */
const orNull = (v?: string) => (v?.trim() ? v.trim() : null);
const digitsOrNull = (v?: string) => {
  const d = (v ?? '').replace(/\D/g, '');
  return d ? d : null;
};
/**
 * Trading names arrive as a list from the form (the ABR hands back every name a
 * business is registered under). Blanks and duplicates are dropped, and the
 * first survivor is mirrored into `tradingAs` so search and the list views keep
 * working off a single column.
 */
function tradingNameFields(input: Partial<CreateInput>) {
  const seen = new Set<string>();
  const names = (input.tradingNames ?? [])
    .map((n) => n.trim())
    .filter((n) => {
      const key = n.toLowerCase();
      if (!n || seen.has(key)) return false;
      seen.add(key);
      return true;
    });

  // An older client that only knows `tradingAs` must not be silently dropped.
  if (!names.length && input.tradingAs?.trim()) names.push(input.tradingAs.trim());

  return { tradingAs: names[0] ?? null, tradingNames: names };
}

const numOrNull = (v?: number | '') =>
  v === '' || v === undefined || v === null || Number.isNaN(v) ? null : Number(v);

/** Keep only the non-empty identifier values; return null when nothing is set. */
function cleanIdentifiers(map?: Record<string, string>) {
  if (!map) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(map)) {
    const trimmed = (v ?? '').trim();
    if (trimmed) out[k] = trimmed;
  }
  return Object.keys(out).length ? out : null;
}

/** Column values shared by create and update, derived from the form payload. */
function customerFields(input: Partial<CreateInput>) {
  const registrationCountry = orNull(input.registrationCountry) ?? 'AU';
  const identifiers = cleanIdentifiers(input.companyIdentifiers);
  // Mirror Australia's ABN/ACN into their own columns so the ABN lookup and the
  // list search (which query these columns) keep working; other countries store
  // everything in companyIdentifiers only.
  const isAu = registrationCountry.toUpperCase() === 'AU';

  return {
    registrationCountry,
    // DbNull (not undefined) so switching to a country with no values actually
    // clears a previously-saved set rather than leaving it behind.
    companyIdentifiers: identifiers ?? Prisma.DbNull,
    abn: isAu ? digitsOrNull(identifiers?.abn) : null,
    acn: isAu ? digitsOrNull(identifiers?.acn) : null,
    companyName: orNull(input.companyName),
    ...tradingNameFields(input),
    businessType: input.businessType || null,

    contactPerson: orNull(input.contactPerson),
    contactEmail: orNull(input.contactEmail),
    contactMobile: orNull(input.contactMobile),
    contactMobileCountry: orNull(input.contactMobileCountry) ?? 'AU',
    contactPosition: orNull(input.contactPosition),
    authorized: input.authorized ?? false,
    // Representative details are captured when Authorised is "No"; a "Yes" answer
    // clears them so no stale contact data is left behind.
    authorizedPerson: !input.authorized ? orNull(input.authorizedPerson) : null,
    authorizedEmail: !input.authorized ? orNull(input.authorizedEmail) : null,
    authorizedMobile: !input.authorized ? orNull(input.authorizedMobile) : null,
    authorizedMobileCountry: !input.authorized
      ? (orNull(input.authorizedMobileCountry) ?? 'AU')
      : null,

    billingEmail: orNull(input.billingEmail),
    billingContactPerson: orNull(input.billingContactPerson),
    billingContactNumber: orNull(input.billingContactNumber),
    billingContactNumberCountry: orNull(input.billingContactNumberCountry) ?? 'AU',
    creditScore: numOrNull(input.creditScore),

    reference: orNull(input.reference),
    // Left undefined on create, Prisma falls back to the ACTIVE default; on
    // update, undefined leaves the admin's pinned standing untouched.
    accountStatus: input.accountStatus,
  };
}

/**
 * Fields for an UPDATE: only what the caller actually sent. customerFields()
 * turns every absent field into `null` (right for create), which would wipe
 * data on a partial update — so keep only the keys whose source input was
 * provided, leaving the rest untouched.
 */
function customerUpdateFields(input: Partial<CreateInput>): Prisma.CustomerUpdateInput {
  const full = customerFields(input);
  const has = (k: keyof typeof input) => input[k] !== undefined;
  const provided: Record<string, boolean> = {
    registrationCountry: has('registrationCountry') || has('companyIdentifiers'),
    companyIdentifiers: has('companyIdentifiers'),
    abn: has('companyIdentifiers'),
    acn: has('companyIdentifiers'),
    companyName: has('companyName'),
    tradingAs: has('tradingNames') || has('companyName'),
    tradingNames: has('tradingNames') || has('companyName'),
    businessType: has('businessType'),
    contactPerson: has('contactPerson'),
    contactEmail: has('contactEmail'),
    contactMobile: has('contactMobile'),
    contactMobileCountry: has('contactMobileCountry'),
    contactPosition: has('contactPosition'),
    authorized: has('authorized'),
    authorizedPerson: has('authorized'),
    authorizedEmail: has('authorized'),
    authorizedMobile: has('authorized'),
    authorizedMobileCountry: has('authorized'),
    billingEmail: has('billingEmail'),
    billingContactPerson: has('billingContactPerson'),
    billingContactNumber: has('billingContactNumber'),
    billingContactNumberCountry: has('billingContactNumberCountry'),
    creditScore: has('creditScore'),
    reference: has('reference'),
    accountStatus: has('accountStatus'),
  };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(full)) {
    if (provided[k]) out[k] = v;
  }
  return out as Prisma.CustomerUpdateInput;
}

export async function createCustomer(input: CreateInput) {
  return prisma.$transaction(async (tx) => {
    // Client ID is always system-generated - it is the immutable business key
    // and is never accepted from the client.
    const clientId = formatClientId(await nextSequence(tx, 'clientId'));

    const billing = input.sameAsPrincipal ? input.principalAddress : input.billingAddress;

    const customer = await tx.customer.create({
      data: {
        clientId,
        ...customerFields(input),
        addresses: {
          create: [
            ...(input.principalAddress
              ? [{ type: AddressType.PRINCIPAL, ...cleanAddress(input.principalAddress) }]
              : []),
            ...(billing ? [{ type: AddressType.BILLING, ...cleanAddress(billing) }] : []),
          ],
        },
      },
    });

    await assignProducts(tx, customer.id, input.assignedProducts);

    const directors = cleanDirectors(input.directors);
    if (directors.length) {
      await tx.director.createMany({
        data: directors.map((d) => ({ ...d, customerId: customer.id })),
      });
    }

    const itContacts = cleanItContacts(input.itContacts);
    if (itContacts.length) {
      await tx.customerITContact.createMany({
        data: itContacts.map((c) => ({ ...c, customerId: customer.id })),
      });
    }

    await upsertCredential(tx, customer, input.credential);

    return tx.customer.findUniqueOrThrow({
      where: { id: customer.id },
      include: {
        addresses: true,
        directors: true,
        itContacts: true,
        customerProducts: { include: { product: true, licence: true } },
      },
    });
    // Creating a customer can assign several products + licences and a login, so
    // allow more than Prisma's 5s interactive-transaction default over the
    // remote database.
  }, { timeout: 20000, maxWait: 15000 });
}

/** Drop blank director rows; a row counts once it has an email. */
function cleanDirectors(list?: CreateInput['directors']) {
  return (list ?? [])
    .filter((d) => d.email?.trim())
    .map((d) => ({
      firstName: d.firstName?.trim() || null,
      middleName: d.middleName?.trim() || null,
      lastName: d.lastName?.trim() || null,
      email: d.email!.trim(),
      contactNumber: (d.contactNumber ?? '').replace(/\D/g, '') || null,
      contactNumberCountry: d.contactNumberCountry?.trim() || 'AU',
    }));
}

/** Drop blank IT-contact rows; a row counts once any of its fields is filled. */
function cleanItContacts(list?: CreateInput['itContacts']) {
  return (list ?? [])
    .filter((c) => c.name?.trim() || c.email?.trim() || c.phone?.trim())
    .map((c) => ({
      name: c.name?.trim() || null,
      email: c.email?.trim() || null,
      phone: (c.phone ?? '').replace(/\D/g, '') || null,
      phoneCountry: c.phoneCountry?.trim() || 'AU',
    }));
}

function cleanAddress(a: Record<string, string | undefined>) {
  return {
    line1: a.line1 || null,
    line2: a.line2 || null,
    city: a.city || null,
    suburb: a.suburb || null,
    state: a.state || null,
    postcode: a.postcode || null,
    country: a.country || 'Australia',
  };
}

export async function updateCustomer(clientId: string, input: Partial<CreateInput>) {
  const existing = await prisma.customer.findUnique({ where: { clientId } });
  if (!existing) throw ApiError.notFound('Customer not found');

  return prisma.$transaction(async (tx) => {
    const data = customerUpdateFields(input);
    // Account manager is a relation — connect the chosen team member, or
    // disconnect when cleared (empty string). Undefined leaves it untouched.
    if (input.accountManagerId !== undefined) {
      data.accountManager = input.accountManagerId
        ? { connect: { id: input.accountManagerId } }
        : { disconnect: true };
    }
    await tx.customer.update({ where: { clientId }, data });

    const billing = input.sameAsPrincipal ? input.principalAddress : input.billingAddress;
    await upsertAddress(tx, existing.id, AddressType.PRINCIPAL, input.principalAddress);
    await upsertAddress(tx, existing.id, AddressType.BILLING, billing);

    // Directors are a full list from the form — replace the set outright so a
    // removed director actually disappears rather than lingering.
    if (input.directors !== undefined) {
      await tx.director.deleteMany({ where: { customerId: existing.id } });
      const directors = cleanDirectors(input.directors);
      if (directors.length) {
        await tx.director.createMany({
          data: directors.map((d) => ({ ...d, customerId: existing.id })),
        });
      }
    }

    // IT contacts are a full list from the form — replace the set outright so a
    // removed row actually disappears rather than lingering.
    if (input.itContacts !== undefined) {
      await tx.customerITContact.deleteMany({ where: { customerId: existing.id } });
      const itContacts = cleanItContacts(input.itContacts);
      if (itContacts.length) {
        await tx.customerITContact.createMany({
          data: itContacts.map((c) => ({ ...c, customerId: existing.id })),
        });
      }
    }

    await upsertCredential(tx, existing, input.credential);

    // Append any newly-assigned products (existing assignments are untouched).
    await assignProducts(tx, existing.id, input.assignedProducts);

    return tx.customer.findUniqueOrThrow({
      where: { id: existing.id },
      include: { addresses: true, directors: true, itContacts: true },
    });
    // The shared Azure DB adds round-trip latency; this transaction touches
    // addresses, directors and the portal login, so give it more than the 5s
    // interactive default.
  }, { timeout: 20000, maxWait: 15000 });
}

/**
 * Create the customer-product assignments (with their licences) for a list of
 * assignments. Used on create and when adding products while editing a
 * customer — it appends, never touching existing assignments.
 */
async function assignProducts(
  tx: Prisma.TransactionClient,
  customerId: string,
  assignedProducts?: CreateInput['assignedProducts'],
  // When set, every product in this batch shares this one licence key (they form
  // a single licence "group"). Otherwise each product gets its own key.
  sharedLicenceKey?: string
) {
  for (const ap of assignedProducts ?? []) {
    await reserveStock(tx, ap.productId, 1);
    const status = (ap.status as LicenceStatus) ?? computeLicenceStatus(ap.expiryDate);
    // No agreed price / GST type given → fall back to the product's own.
    const product = await tx.product.findUnique({
      where: { id: ap.productId },
      select: { pricePerQty: true, gstType: true },
    });
    const price = ap.price ?? Number(product?.pricePerQty ?? 0);
    const gstType = ap.gstType ?? (product?.gstType === 'INCLUSIVE' ? 'INCLUSIVE' : 'EXCLUSIVE');
    const cp = await tx.customerProduct.create({
      data: {
        customerId,
        productId: ap.productId,
        price: new Prisma.Decimal(price),
        discountPercent: new Prisma.Decimal(ap.discountPercent ?? 0),
        priceBasis: ap.priceBasis ?? null,
        unit: ap.unit ?? null,
        unitHoursEnabled: ap.unitHoursEnabled ?? false,
        unitHours: ap.unitHours != null ? new Prisma.Decimal(ap.unitHours) : null,
        advancePayment: ap.advancePayment ?? false,
        // Advance billing starts from the assignment/issue date — the first
        // period runs from here to its end (pro-rated for a mid-month monthly
        // start). Null when advance billing is off.
        nextInvoiceDate: ap.advancePayment ? (ap.issueDate ?? new Date()) : null,
        taxRate: new Prisma.Decimal(ap.taxRate ?? 10), // GST — fixed at 10%
        contractType: ap.contractType ?? 'LOCKED',
        gstType,
        invoicingTerm: ap.invoicingTerm?.trim() || null,
        issueDate: ap.issueDate ?? new Date(),
        expiryDate: ap.expiryDate ?? null,
        status,
        notes: ap.notes,
      },
    });
    await tx.licence.create({
      data: {
        customerProductId: cp.id,
        licenceKey: sharedLicenceKey || ap.licence?.trim() || formatLicenceKey(),
        issueDate: ap.issueDate ?? new Date(),
        expiryDate: ap.expiryDate ?? null,
        status,
      },
    });
  }
}

/** Create the address row on first save, update it on every save after that. */
async function upsertAddress(
  tx: Prisma.TransactionClient,
  customerId: string,
  type: AddressType,
  address?: AddressInput
) {
  if (!address) return;
  const current = await tx.address.findFirst({ where: { customerId, type } });
  if (current) {
    await tx.address.update({ where: { id: current.id }, data: cleanAddress(address) });
  } else {
    await tx.address.create({ data: { customerId, type, ...cleanAddress(address) } });
  }
}

/** Assign a single product (with its licence) to an existing customer. */
export async function assignProductToCustomer(
  clientId: string,
  ap: NonNullable<CreateInput['assignedProducts']>[number]
) {
  const existing = await prisma.customer.findUnique({ where: { clientId } });
  if (!existing) throw ApiError.notFound('Customer not found');
  await prisma.$transaction((tx) => assignProducts(tx, existing.id, [ap]));
  // Send the first advance invoice straight away if this assignment opted in.
  await billCustomerNow(existing.id);
  // A product assigned while the latest invoice is unpaid joins it straight away.
  await syncUnpaidInvoicesSafely({ customerIds: [existing.id] });
  return getCustomerByClientId(clientId);
}

/**
 * Assign several products at once (each with its own licence) in a single
 * transaction, so an admin can hand a client multiple products in one action.
 * All-or-nothing: if any one fails, none are created.
 */
export async function assignProductsToCustomer(
  clientId: string,
  aps: NonNullable<CreateInput['assignedProducts']>
) {
  const existing = await prisma.customer.findUnique({ where: { clientId } });
  if (!existing) throw ApiError.notFound('Customer not found');
  if (!aps.length) throw ApiError.badRequest('Select at least one product');
  // One licence key for the whole batch: use the admin's typed key if any, else
  // generate a single shared one.
  const sharedKey = aps.map((a) => a.licence?.trim()).find(Boolean) || formatLicenceKey();
  await prisma.$transaction((tx) => assignProducts(tx, existing.id, aps, sharedKey), {
    timeout: 20000,
    maxWait: 15000,
  });
  // Send the first advance invoice straight away for any opted-in group.
  await billCustomerNow(existing.id);
  // A product assigned while the latest invoice is unpaid joins it straight away.
  await syncUnpaidInvoicesSafely({ customerIds: [existing.id] });
  return getCustomerByClientId(clientId);
}

/**
 * Edit an already-assigned product's terms (quantity, pricing, dates, licence
 * key, status). The product itself is not swapped — to change which product,
 * remove and assign again. Non-destructive: updates the existing rows only, and
 * keeps the licence row in step with the customer-product.
 */
export async function updateCustomerProduct(
  clientId: string,
  customerProductId: string,
  input: {
    productId?: string;
    price?: number;
    discountPercent?: number;
    priceBasis?: 'DAILY' | 'MONTHLY' | null;
    unit?: string;
    taxRate?: number;
    contractType?: 'LOCKED' | 'TRIAL';
    gstType?: 'INCLUSIVE' | 'EXCLUSIVE';
    invoicingTerm?: string;
    licence?: string;
    status?: 'ACTIVE' | 'SUSPENDED';
    approvalStatus?: string;
    issueDate?: Date;
    expiryDate?: Date;
    notes?: string;
  }
) {
  const existing = await prisma.customer.findUnique({ where: { clientId } });
  if (!existing) throw ApiError.notFound('Customer not found');
  const cp = await prisma.customerProduct.findFirst({
    where: { id: customerProductId, customerId: existing.id },
    include: { licence: true },
  });
  if (!cp) throw ApiError.notFound('Assigned product not found');

  // The admin can swap the assigned product for another; verify it exists first.
  if (input.productId && input.productId !== cp.productId) {
    const product = await prisma.product.findUnique({ where: { id: input.productId } });
    if (!product) throw ApiError.notFound('Product not found');
  }

  // Fall back to the current values for anything the caller left out.
  const issueDate = input.issueDate ?? cp.issueDate;
  const expiryDate = input.expiryDate !== undefined ? input.expiryDate : cp.expiryDate;
  // The admin's manual choice (Active / Suspended) is authoritative and sticky:
  // it is stored as-is and shown to the client verbatim. When no status is sent
  // (e.g. editing other fields), keep whatever is already set — never clobber it.
  const status = (input.status as LicenceStatus | undefined) ?? (cp.status as LicenceStatus);

  await prisma.$transaction(async (tx) => {
    await tx.customerProduct.update({
      where: { id: cp.id },
      data: {
        ...(input.productId ? { productId: input.productId } : {}),
        ...(input.price !== undefined ? { price: new Prisma.Decimal(input.price) } : {}),
        ...(input.discountPercent !== undefined ? { discountPercent: new Prisma.Decimal(input.discountPercent) } : {}),
        ...(input.priceBasis !== undefined ? { priceBasis: input.priceBasis } : {}),
        ...(input.unit !== undefined ? { unit: input.unit || null } : {}),
        ...(input.taxRate !== undefined ? { taxRate: new Prisma.Decimal(input.taxRate) } : {}),
        ...(input.contractType !== undefined ? { contractType: input.contractType } : {}),
        ...(input.gstType !== undefined ? { gstType: input.gstType } : {}),
        ...(input.invoicingTerm !== undefined ? { invoicingTerm: input.invoicingTerm.trim() || null } : {}),
        ...(input.notes !== undefined ? { notes: input.notes || null } : {}),
        ...(input.approvalStatus ? { approvalStatus: input.approvalStatus } : {}),
        issueDate,
        expiryDate,
        status,
      },
    });
    if (cp.licence) {
      await tx.licence.update({
        where: { id: cp.licence.id },
        data: {
          ...(input.licence && input.licence.trim() ? { licenceKey: input.licence.trim() } : {}),
          issueDate,
          expiryDate,
          status,
        },
      });
    }
  });
  // Unpaid invoices follow the change straight away.
  await syncUnpaidInvoicesSafely({ customerIds: [existing.id] });
  return getCustomerByClientId(clientId);
}

/** Remove one assigned product (its licence cascades) and hand the stock back. */
export async function removeCustomerProduct(clientId: string, customerProductId: string) {
  const existing = await prisma.customer.findUnique({ where: { clientId } });
  if (!existing) throw ApiError.notFound('Customer not found');
  const cp = await prisma.customerProduct.findFirst({
    where: { id: customerProductId, customerId: existing.id },
  });
  if (!cp) throw ApiError.notFound('Assigned product not found');
  // Inventory is unlimited, so nothing to hand back — just remove the row
  // (its licence cascades). If it was the last product of its group, that
  // group's line comes off unpaid invoices too.
  await prisma.$transaction(async (tx) => {
    await removeAssignmentsFromUnpaidInvoices(tx, existing.id, [cp.id]);
    await tx.customerProduct.delete({ where: { id: cp.id } });
  });
  // Unpaid invoices follow the change straight away (a group that keeps other
  // products is re-priced without this one).
  await syncUnpaidInvoicesSafely({ customerIds: [existing.id] });
  return getCustomerByClientId(clientId);
}

/**
 * Edit a whole licence "group" — the set of products that share one licence key.
 * Reconciles the desired product set against what is currently in the group:
 * updates products that stay (price + shared terms), assigns products that were
 * added, and removes products that were dropped. Everything keeps (or moves to)
 * the one shared key. All-or-nothing.
 */
export async function updateProductGroup(
  clientId: string,
  currentKey: string,
  input: {
    licenceKey?: string;
    contractType?: 'LOCKED' | 'TRIAL';
    gstType?: 'INCLUSIVE' | 'EXCLUSIVE';
    invoicingTerm?: string;
    unitHoursEnabled?: boolean;
    unitHours?: number;
    advancePayment?: boolean;
    issueDate?: Date;
    expiryDate?: Date;
    status?: 'ACTIVE' | 'SUSPENDED';
    products: Array<{
      productId: string;
      price?: number;
      discountPercent?: number;
      priceBasis?: 'DAILY' | 'MONTHLY' | null;
      unitHoursEnabled?: boolean;
      unitHours?: number;
    }>;
  }
) {
  const existing = await prisma.customer.findUnique({ where: { clientId } });
  if (!existing) throw ApiError.notFound('Customer not found');
  if (!input.products.length) throw ApiError.badRequest('Select at least one product');

  const group = await prisma.customerProduct.findMany({
    where: { customerId: existing.id, licence: { licenceKey: currentKey } },
    include: { licence: true },
  });
  if (!group.length) throw ApiError.notFound('Licence group not found');

  const targetKey = input.licenceKey?.trim() || currentKey;
  const byProduct = new Map(group.map((cp) => [cp.productId, cp]));
  const desiredIds = new Set(input.products.map((p) => p.productId));
  const forcedStatus = input.status as LicenceStatus | undefined;

  await prisma.$transaction(
    async (tx) => {
      // Drop products no longer in the group (their licence cascades).
      for (const cp of group) {
        if (!desiredIds.has(cp.productId)) {
          await tx.customerProduct.delete({ where: { id: cp.id } });
        }
      }
      // Upsert every desired product with the shared terms + its own price.
      for (const p of input.products) {
        const cur = byProduct.get(p.productId);
        const issueDate = input.issueDate ?? cur?.issueDate ?? new Date();
        const expiryDate =
          input.expiryDate !== undefined ? input.expiryDate : (cur?.expiryDate ?? null);
        const status = forcedStatus ?? (cur?.status as LicenceStatus) ?? computeLicenceStatus(expiryDate);
        // Qty/Hours is per product now: prefer the line's own value, then any
        // shared value (legacy callers), then the current row's stored value.
        const unitHoursEnabled =
          p.unitHoursEnabled ?? input.unitHoursEnabled ?? cur?.unitHoursEnabled ?? false;
        const unitHours =
          p.unitHours !== undefined
            ? new Prisma.Decimal(p.unitHours)
            : input.unitHours !== undefined
              ? new Prisma.Decimal(input.unitHours)
              : (cur?.unitHours ?? null);
        // Advance billing: preserve the running cursor when it's already on, set
        // it from the issue date when turning on, clear it when turning off.
        const advancePayment = input.advancePayment ?? cur?.advancePayment ?? false;
        const nextInvoiceDate = advancePayment
          ? cur?.advancePayment && cur?.nextInvoiceDate
            ? cur.nextInvoiceDate
            : issueDate
          : null;
        const data = {
          // GST is fixed at 10% — set it explicitly so products added here don't
          // fall back to the column's 0 default (which drops GST from totals/invoices).
          taxRate: new Prisma.Decimal(10),
          price: new Prisma.Decimal(
            p.price ??
              (cur
                ? Number(cur.price)
                : Number(
                    (await tx.product.findUnique({ where: { id: p.productId }, select: { pricePerQty: true } }))
                      ?.pricePerQty ?? 0
                  ))
          ),
          discountPercent: new Prisma.Decimal(p.discountPercent ?? Number(cur?.discountPercent ?? 0)),
          priceBasis: p.priceBasis !== undefined ? p.priceBasis : (cur?.priceBasis ?? null),
          contractType: input.contractType ?? cur?.contractType ?? 'LOCKED',
          gstType: input.gstType ?? cur?.gstType ?? 'EXCLUSIVE',
          invoicingTerm:
            input.invoicingTerm !== undefined ? input.invoicingTerm.trim() || null : (cur?.invoicingTerm ?? null),
          unitHoursEnabled,
          unitHours,
          advancePayment,
          nextInvoiceDate,
          issueDate,
          expiryDate,
          status,
        };
        if (cur) {
          await tx.customerProduct.update({ where: { id: cur.id }, data });
          await tx.licence.update({
            where: { customerProductId: cur.id },
            data: { licenceKey: targetKey, issueDate, expiryDate, status },
          });
        } else {
          await reserveStock(tx, p.productId, 1);
          const created = await tx.customerProduct.create({
            data: { customerId: existing.id, productId: p.productId, ...data },
          });
          await tx.licence.create({
            data: { customerProductId: created.id, licenceKey: targetKey, issueDate, expiryDate, status },
          });
        }
      }
    },
    { timeout: 20000, maxWait: 15000 }
  );
  // If advance billing was just turned on (or is due), send the invoice now.
  await billCustomerNow(existing.id);
  // Unpaid invoices follow the change straight away.
  await syncUnpaidInvoicesSafely({ customerIds: [existing.id] });
  return getCustomerByClientId(clientId);
}

/** Remove an entire licence group (all products sharing the key). */
export async function removeProductGroup(clientId: string, licenceKey: string) {
  const existing = await prisma.customer.findUnique({ where: { clientId } });
  if (!existing) throw ApiError.notFound('Customer not found');
  const group = await prisma.customerProduct.findMany({
    where: { customerId: existing.id, licence: { licenceKey } },
    select: { id: true },
  });
  if (!group.length) throw ApiError.notFound('Licence group not found');
  const ids = group.map((cp) => cp.id);
  // The group's line comes off unpaid invoices along with the group.
  await prisma.$transaction(async (tx) => {
    await removeAssignmentsFromUnpaidInvoices(tx, existing.id, ids);
    await tx.customerProduct.deleteMany({ where: { id: { in: ids } } });
  });
  // Unpaid invoices follow the change straight away.
  await syncUnpaidInvoicesSafely({ customerIds: [existing.id] });
  return getCustomerByClientId(clientId);
}

export async function archiveCustomer(clientId: string) {
  const existing = await prisma.customer.findUnique({ where: { clientId } });
  if (!existing) throw ApiError.notFound('Customer not found');
  return prisma.customer.update({
    where: { clientId },
    data: { status: CustomerStatus.ARCHIVED },
  });
}

/**
 * Permanently delete a customer and everything scoped to it — addresses,
 * directors, assigned products and their licences cascade at the database level,
 * and portal users are unlinked. Any stock the customer's products were holding
 * is returned to available first.
 *
 * A customer with invoices is refused: invoices are financial records and must
 * be kept, so the operator is directed to archive instead. This is irreversible.
 */
export async function deleteCustomer(clientId: string) {
  const existing = await prisma.customer.findUnique({
    where: { clientId },
    include: {
      _count: { select: { invoices: true } },
    },
  });
  if (!existing) throw ApiError.notFound('Customer not found');

  if (existing._count.invoices > 0) {
    throw ApiError.badRequest(
      'This customer has invoices and cannot be permanently deleted. Archive it instead to keep the billing history.'
    );
  }

  // Inventory is unlimited (nothing is reserved on assign), so there is no stock
  // to hand back — assigned products and their licences cascade on delete.
  await prisma.customer.delete({ where: { id: existing.id } });

  // Bare details for the audit log — the row itself is gone.
  return { id: existing.id, clientId: existing.clientId, companyName: existing.companyName };
}

// ─── Agreement Documents ──────────────────────────────────
// Files uploaded against a customer (Agreement Document section). Stored raw so
// the original downloads intact; no size cap is enforced (the route uses an
// uncapped uploader). Admin-only, like every customer route.

export async function addDocument(
  clientId: string,
  file: { originalname: string; buffer: Buffer; mimetype: string; size: number },
  uploadedById?: string
) {
  const customer = await prisma.customer.findUnique({ where: { clientId }, select: { id: true } });
  if (!customer) throw ApiError.notFound('Customer not found');
  const safeName = file.originalname.replace(/[^\w.\-]+/g, '_');
  const key = `customers/${customer.id}/documents/${Date.now()}-${safeName}`;
  const url = await storage.save(key, file.buffer, file.mimetype);
  const doc = await prisma.customerDocument.create({
    data: {
      customerId: customer.id,
      fileName: file.originalname,
      url,
      size: file.size,
      contentType: file.mimetype,
      // The client fills + signs before the admin reviews.
      status: 'AWAITING_CLIENT',
      uploadedById,
    },
  });
  // Let the client know on their phone that there's something to sign.
  pushToCustomer(customer.id, {
    title: 'New agreement to sign',
    body: file.originalname.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' '),
    data: { type: 'AGREEMENT', entityType: 'document', entityId: doc.id },
  });
  return doc;
}

/** Keep only well-formed editable-region definitions before persisting them. */
function sanitizeFields(input: unknown): Prisma.InputJsonValue | undefined {
  if (!Array.isArray(input)) return undefined;
  const clean = input
    .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object')
    .map((f) => ({
      id: String(f.id ?? ''),
      kind: f.kind === 'signature' || f.kind === 'checkbox' ? f.kind : 'text',
      label: typeof f.label === 'string' ? f.label.slice(0, 120) : '',
      page: Number.isFinite(f.page) ? Number(f.page) : 0,
      xPct: Number(f.xPct) || 0,
      yPct: Number(f.yPct) || 0,
      wPct: Number(f.wPct) || 0,
      hPct: Number(f.hPct) || 0,
      // Who filled the field in — set on submit, never by the field editor.
      ...(f.filledBy === 'client' || f.filledBy === 'admin' ? { filledBy: f.filledBy } : {}),
    }))
    .filter((f) => f.id && f.wPct > 0 && f.hPct > 0);
  return clean;
}

/** Who signed and from where — read server-side, appended to `signLog`. */
export type Signer = { name: string; ip: string };

const appendSignLog = (log: Prisma.JsonValue | null, by: 'client' | 'admin', s: Signer) =>
  [...(Array.isArray(log) ? log : []), { by, name: s.name, ip: s.ip, at: new Date().toISOString() }] as Prisma.InputJsonValue;

type StoredField = { id: string; filledBy?: 'client' | 'admin' } & Record<string, unknown>;

const storedFields = (fields: Prisma.JsonValue | null): StoredField[] =>
  Array.isArray(fields) ? (fields as StoredField[]).filter((f) => f && typeof f === 'object' && f.id) : [];

export async function updateDocument(
  clientId: string,
  documentId: string,
  changes: { fileName?: string; status?: string; fields?: unknown },
  approvedById?: string
) {
  const customer = await prisma.customer.findUnique({ where: { clientId }, select: { id: true } });
  if (!customer) throw ApiError.notFound('Customer not found');
  const doc = await prisma.customerDocument.findFirst({
    where: { id: documentId, customerId: customer.id },
  });
  if (!doc) throw ApiError.notFound('Document not found');
  const data: {
    fileName?: string;
    status?: string;
    approvedAt?: Date | null;
    approvedById?: string | null;
    fields?: Prisma.InputJsonValue;
  } = {};
  if (changes.fileName && changes.fileName.trim()) data.fileName = changes.fileName.trim();
  if (changes.fields !== undefined) {
    const fields = sanitizeFields(changes.fields) as StoredField[] | undefined;
    if (fields !== undefined) {
      if (doc.signedUrl) {
        // A submitted / approved copy: every field already filled in (by the client
        // or the admin) is burnt into the signed PDF, so it stays exactly as stored —
        // it can't be moved, relabelled or removed. The admin may only add new
        // fields (or change ones still empty). The status is left untouched, so an
        // approved agreement stays approved and nothing goes back to the client.
        // Copies submitted before partial filling existed carry no marks and were
        // filled completely — every stored field on those is locked as the client's.
        const stored = storedFields(doc.fields);
        const locked = stored.some((f) => f.filledBy)
          ? stored.filter((f) => f.filledBy)
          : stored.map((f) => ({ ...f, filledBy: 'client' as const }));
        const lockedIds = new Set(locked.map((f) => f.id));
        const open = fields
          .filter((f) => !lockedIds.has(f.id))
          .map(({ filledBy: _ignored, ...f }) => f);
        data.fields = [...locked, ...open] as Prisma.InputJsonValue;
      } else {
        // Re-saving the regions keeps who already filled each one in.
        const filled = new Map(storedFields(doc.fields).map((f) => [f.id, f.filledBy]));
        data.fields = fields.map((f) => {
          const by = f.filledBy ?? filled.get(f.id);
          return by ? { ...f, filledBy: by } : f;
        }) as Prisma.InputJsonValue;
      }
    }
  }
  if (changes.status === 'APPROVED') {
    // Only a copy the client has actually submitted (or one already approved) can
    // be approved — an admin can't approve a document still awaiting the client.
    if (doc.status !== 'SUBMITTED' && doc.status !== 'APPROVED') {
      throw ApiError.badRequest('Document must be submitted by the client before it can be approved');
    }
    data.status = 'APPROVED';
    data.approvedAt = new Date();
    data.approvedById = approvedById ?? null;
  } else if (changes.status === 'REJECTED') {
    // Not approved — the client must fill, sign and resubmit. Only a submitted
    // copy can be turned down; the signed copy is kept so the admin can still view it.
    if (doc.status !== 'SUBMITTED') {
      throw ApiError.badRequest('Only a document the client has submitted can be marked not approved');
    }
    data.status = 'REJECTED';
    data.approvedAt = null;
    data.approvedById = null;
  } else if (changes.status === 'SUBMITTED') {
    // Revoke approval — send it back to the review queue.
    data.status = 'SUBMITTED';
    data.approvedAt = null;
    data.approvedById = null;
  }
  return prisma.customerDocument.update({ where: { id: documentId }, data });
}

// ─── Client-side signing ──────────────────────────────────
// A client fills the blank fields and signs a copy of the PDF in the portal, then
// submits it here. The original blank template (`url`) is left untouched; the
// signed copy lands in `signedUrl` and the document moves to SUBMITTED for admin
// approval. Scoped by customerId — a client can only sign their own documents.

export async function submitSignedDocument(
  customerId: string,
  documentId: string,
  file: { originalname: string; buffer: Buffer; mimetype: string; size: number },
  filledFieldIds: string[] = [],
  signer?: Signer
) {
  const doc = await prisma.customerDocument.findFirst({
    where: { id: documentId, customerId },
  });
  if (!doc) throw ApiError.notFound('Document not found');
  if (doc.contentType !== 'application/pdf') {
    throw ApiError.badRequest('Only PDF agreements can be signed');
  }
  const safeName = (doc.fileName || 'agreement.pdf').replace(/[^\w.\-]+/g, '_');
  const key = `customers/${customerId}/documents/signed/${Date.now()}-${safeName}`;
  const signedUrl = await storage.save(key, file.buffer, 'application/pdf');
  // The client may fill only some fields; the admin fills the rest afterwards.
  // The client always starts from the blank template, so earlier marks reset.
  const ids = new Set(filledFieldIds);
  const fields = storedFields(doc.fields).map(({ filledBy: _prev, ...f }) =>
    ids.has(f.id) ? { ...f, filledBy: 'client' as const } : f
  );
  return prisma.customerDocument.update({
    where: { id: documentId },
    data: {
      signedUrl,
      signedAt: new Date(),
      submittedAt: new Date(),
      status: 'SUBMITTED',
      ...(doc.fields ? { fields: fields as Prisma.InputJsonValue } : {}),
      ...(signer ? { signLog: appendSignLog(doc.signLog, 'client', signer) } : {}),
    },
  });
}

/**
 * Admin fills the fields the client left empty, on top of the client's submitted
 * copy. The updated PDF replaces `signedUrl` (the earlier blob is kept in storage);
 * the document stays SUBMITTED for approval.
 */
export async function adminFillDocument(
  clientId: string,
  documentId: string,
  file: { originalname: string; buffer: Buffer; mimetype: string; size: number },
  filledFieldIds: string[] = [],
  signer?: Signer
) {
  const customer = await prisma.customer.findUnique({ where: { clientId }, select: { id: true } });
  if (!customer) throw ApiError.notFound('Customer not found');
  const doc = await prisma.customerDocument.findFirst({
    where: { id: documentId, customerId: customer.id },
  });
  if (!doc) throw ApiError.notFound('Document not found');
  // Submitted or already approved — an approved agreement can still take fields
  // the admin added afterwards. The status is never changed here.
  if ((doc.status !== 'SUBMITTED' && doc.status !== 'APPROVED') || !doc.signedUrl) {
    throw ApiError.badRequest('Only a document the client has submitted can be filled by the admin');
  }
  const ids = new Set(filledFieldIds);
  const fields = storedFields(doc.fields).map((f) =>
    !f.filledBy && ids.has(f.id) ? { ...f, filledBy: 'admin' as const } : f
  );
  const safeName = (doc.fileName || 'agreement.pdf').replace(/[^\w.\-]+/g, '_');
  const key = `customers/${customer.id}/documents/signed/${Date.now()}-admin-${safeName}`;
  const signedUrl = await storage.save(key, file.buffer, 'application/pdf');
  return prisma.customerDocument.update({
    where: { id: documentId },
    data: {
      signedUrl,
      fields: fields as Prisma.InputJsonValue,
      ...(signer ? { signLog: appendSignLog(doc.signLog, 'admin', signer) } : {}),
    },
  });
}

/** `filledFieldIds` arrives as a JSON string in the multipart body. */
export function parseFieldIds(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Read an agreement PDF's bytes server-side so the in-app viewer never fetches the
 * blob cross-origin (storage CORS only lists the deployed frontend, so a local or
 * new origin would get "Failed to fetch"). Read-only: nothing is written.
 */
export async function readDocumentFile(customerId: string, documentId: string, signed = false) {
  const doc = await prisma.customerDocument.findFirst({
    where: { id: documentId, customerId },
    select: { url: true, signedUrl: true, contentType: true },
  });
  if (!doc) throw ApiError.notFound('Document not found');
  const url = signed ? doc.signedUrl : doc.url;
  if (!url) throw ApiError.notFound('Document file not found');

  if (url.startsWith('/uploads/')) {
    const root = path.resolve(process.cwd(), 'uploads');
    const file = path.resolve(root, url.slice('/uploads/'.length));
    if (!file.startsWith(root + path.sep)) throw ApiError.notFound('Document file not found');
    const data = await fs.readFile(file).catch(() => null);
    if (!data) throw ApiError.notFound('Document file not found');
    return { data, contentType: doc.contentType ?? 'application/pdf' };
  }
  const res = await fetch(url);
  if (!res.ok) throw ApiError.notFound('Document file not found');
  return { data: Buffer.from(await res.arrayBuffer()), contentType: doc.contentType ?? 'application/pdf' };
}

export async function readDocumentFileForClientId(clientId: string, documentId: string, signed = false) {
  const customer = await prisma.customer.findUnique({ where: { clientId }, select: { id: true } });
  if (!customer) throw ApiError.notFound('Customer not found');
  return readDocumentFile(customer.id, documentId, signed);
}

// ─── Account renewal ──────────────────────────────────────
// Admin "Renew account": the account becomes ACTIVE (clearing a pinned Dormant /
// Suspended / Trial standing) and stays active for the chosen number of months.
// A renewal that is still running is extended from its end, not from today.

export const RENEW_MAX_MONTHS = 60;

export async function renewAccount(clientId: string, months: number) {
  if (!Number.isInteger(months) || months < 1 || months > RENEW_MAX_MONTHS) {
    throw ApiError.badRequest(`Choose between 1 and ${RENEW_MAX_MONTHS} months`);
  }
  const customer = await prisma.customer.findUnique({
    where: { clientId },
    select: { id: true, accountRenewedUntil: true },
  });
  if (!customer) throw ApiError.notFound('Customer not found');

  const now = new Date();
  const current = customer.accountRenewedUntil;
  const until = new Date(current && current > now ? current : now);
  until.setMonth(until.getMonth() + months);

  return prisma.customer.update({
    where: { id: customer.id },
    data: { accountStatus: CustomerAccountStatus.ACTIVE, accountRenewedUntil: until },
    select: { id: true, clientId: true, accountStatus: true, accountRenewedUntil: true },
  });
}

// ─── Suspend / Trial ──────────────────────────────────────
// Admin "Suspend account" / "Set to trial": pins the account's standing. A
// suspended client sees only the Overview and their Invoices until an admin
// sets the account back to Trial or renews it (Active). Only the status
// changes — the renewal date and every other field stay as they are.
// The suspension reason the admin types is kept on the activity-log entry for
// that change (no extra column) and shown on the client's Overview.

export type ManualAccountStatus = 'SUSPENDED' | 'ACTIVE_TRIAL';
export const SUSPEND_REASON_MAX = 500;

export async function setAccountStatus(
  clientId: string,
  status: ManualAccountStatus,
  reason: unknown,
  actor: { userId?: string; userType?: Role }
) {
  if (status !== 'SUSPENDED' && status !== 'ACTIVE_TRIAL') {
    throw ApiError.badRequest('Status must be SUSPENDED or ACTIVE_TRIAL');
  }
  const text = typeof reason === 'string' ? reason.trim() : '';
  if (status === 'SUSPENDED' && !text) throw ApiError.badRequest('Enter a reason for the suspension');
  if (text.length > SUSPEND_REASON_MAX) {
    throw ApiError.badRequest(`Keep the reason under ${SUSPEND_REASON_MAX} characters`);
  }
  const customer = await prisma.customer.findUnique({
    where: { clientId },
    select: { id: true, accountStatus: true },
  });
  if (!customer) throw ApiError.notFound('Customer not found');
  const next = CustomerAccountStatus[status];
  const [updated] = await prisma.$transaction([
    prisma.customer.update({
      where: { id: customer.id },
      data: { accountStatus: next },
      select: { id: true, clientId: true, accountStatus: true, accountRenewedUntil: true },
    }),
    // Recorded from → to so Account History shows the change; a suspension
    // also carries its reason (re-suspending with a new reason is logged too).
    ...(customer.accountStatus !== next || status === 'SUSPENDED'
      ? [
          prisma.activityLog.create({
            data: {
              userId: actor.userId,
              userType: actor.userType,
              action: ActivityAction.CUSTOMER_UPDATED,
              entityType: 'Customer',
              entityId: customer.id,
              metadata: {
                statusFrom: customer.accountStatus,
                statusTo: next,
                ...(status === 'SUSPENDED' ? { suspendReason: text } : {}),
              },
            },
          }),
        ]
      : []),
  ]);
  return updated;
}

/**
 * The account's latest suspension: the reason shown to the client, and whether
 * it was the automatic overdue-payment suspension (Invoices stay open then, so
 * the client can pay) or one an admin made by hand (Invoices locked too).
 */
export async function latestSuspension(customerId: string): Promise<{ reason: string | null; forPayment: boolean }> {
  const log = await prisma.activityLog.findFirst({
    where: {
      entityType: 'Customer',
      entityId: customerId,
      action: ActivityAction.CUSTOMER_UPDATED,
      metadata: { path: ['statusTo'], equals: CustomerAccountStatus.SUSPENDED },
    },
    orderBy: { createdAt: 'desc' },
    select: { metadata: true },
  });
  const meta = log?.metadata as { suspendReason?: unknown; autoSuspended?: unknown } | null | undefined;
  return {
    reason: typeof meta?.suspendReason === 'string' && meta.suspendReason ? meta.suspendReason : null,
    forPayment: meta?.autoSuspended === true,
  };
}

export async function deleteDocument(clientId: string, documentId: string) {
  const customer = await prisma.customer.findUnique({ where: { clientId }, select: { id: true } });
  if (!customer) throw ApiError.notFound('Customer not found');
  const doc = await prisma.customerDocument.findFirst({
    where: { id: documentId, customerId: customer.id },
  });
  if (!doc) throw ApiError.notFound('Document not found');
  await prisma.customerDocument.delete({ where: { id: documentId } });
  // Purge the blob too (best-effort) so removed agreements don't linger.
  await storage
    .remove(doc.url)
    .catch((err) => logger.warn({ err, url: doc.url }, 'Failed to remove customer document from storage'));
  return { id: documentId };
}
