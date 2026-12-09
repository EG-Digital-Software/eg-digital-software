import { Prisma, InvoiceStatus, LicenceStatus } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { ApiError } from '../utils/ApiError.js';
import type { PageQuery } from '../utils/http.js';
import { computeLicenceStatus, daysRemaining } from '../utils/licence.js';
import { formatLicenceKey } from '../utils/sequence.js';
import { ensurePayable } from './invoice.service.js';
import {
  submitSignedDocument as submitSignedDocumentForCustomer,
  readDocumentFile,
  latestSuspension,
} from './customer.service.js';
import { getResolvedAccountManager } from './settings.service.js';
import type { Signer } from './customer.service.js';

/** Resolve the Customer a signed-in client user is linked to. */
export async function resolveCustomerId(userId: string): Promise<string> {
  const user = await prisma.clientUser.findUnique({ where: { id: userId } });
  if (!user?.customerId) throw ApiError.forbidden('No customer is linked to this account');
  return user.customerId;
}

export async function getProfile(customerId: string) {
  const [customer, globalManager, latestTerm] = await Promise.all([
    prisma.customer.findUnique({
      where: { id: customerId },
      include: {
        addresses: true,
        directors: true,
        documents: { orderBy: { createdAt: 'desc' } },
        // The account manager assigned to THIS client specifically (admin-set).
        accountManager: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            avatarUrl: true,
            designation: true,
          },
        },
      },
    }),
    // Fallback: the single global account manager, used only when this client
    // has no one assigned of their own.
    getResolvedAccountManager(),
    // The invoicing term is agreed per product assignment; surface the most
    // recently set one as the client's current term in their Invoicing Details.
    prisma.customerProduct.findFirst({
      where: { customerId, invoicingTerm: { not: null } },
      orderBy: { createdAt: 'desc' },
      select: { invoicingTerm: true },
    }),
  ]);
  if (!customer) throw ApiError.notFound('Customer not found');
  const { accountManager: assigned, ...rest } = customer;
  // Why the account is suspended (shown on the client's Overview), and whether it
  // was for an overdue payment — then Invoices stay open so the client can pay.
  const suspension = customer.accountStatus === 'SUSPENDED' ? await latestSuspension(customerId) : null;
  return {
    ...rest,
    accountManager: assigned ?? globalManager,
    invoicingTerm: latestTerm?.invoicingTerm ?? null,
    suspendReason: suspension?.reason ?? null,
    suspendedForPayment: suspension?.forPayment ?? false,
  };
}

/**
 * Submit a filled + signed copy of an agreement PDF. Delegates to the shared
 * customer-document logic, scoped to the client's own customer so a client can
 * only sign their own documents.
 */
export function signDocument(
  customerId: string,
  documentId: string,
  file: { originalname: string; buffer: Buffer; mimetype: string; size: number },
  filledFieldIds: string[] = [],
  signer?: Signer
) {
  return submitSignedDocumentForCustomer(customerId, documentId, file, filledFieldIds, signer);
}

/**
 * Still owed — a real balance on an invoice that is neither cancelled nor a
 * draft. Mirrors the Billing page so the client and the admin never disagree
 * about what is outstanding.
 */
function unpaidWhere(customerId: string): Prisma.InvoiceWhereInput {
  return {
    customerId,
    status: {
      notIn: [InvoiceStatus.PAID, InvoiceStatus.CANCELLED, InvoiceStatus.DRAFT],
    },
    amountPaid: { lt: prisma.invoice.fields.total },
  };
}

/** Drafts have not been sent yet, so the client never sees them. */
const ISSUED = { status: { not: InvoiceStatus.DRAFT } } satisfies Prisma.InvoiceWhereInput;

const balanceOf = (agg: {
  _sum: { total: Prisma.Decimal | null; amountPaid: Prisma.Decimal | null };
}) => Number((Number(agg._sum.total ?? 0) - Number(agg._sum.amountPaid ?? 0)).toFixed(2));

export async function getDashboard(customerId: string) {
  const [invoiceAgg, outstandingAgg, overdueAgg, invoiceCount, customerProducts] = await Promise.all([
    prisma.invoice.aggregate({ _sum: { total: true, amountPaid: true }, where: { customerId, ...ISSUED } }),
    prisma.invoice.aggregate({
      _sum: { total: true, amountPaid: true },
      _count: true,
      where: unpaidWhere(customerId),
    }),
    prisma.invoice.aggregate({
      _sum: { total: true, amountPaid: true },
      _count: true,
      where: { AND: [unpaidWhere(customerId), { dueDate: { lt: new Date() } }] },
    }),
    prisma.invoice.count({ where: { customerId, ...ISSUED } }),
    prisma.customerProduct.findMany({ where: { customerId }, select: { expiryDate: true, status: true } }),
  ]);

  const totalPaid = Number(invoiceAgg._sum.amountPaid ?? 0);

  const buckets = { active: 0, expiringSoon: 0, expired: 0 };
  for (const cp of customerProducts) {
    const status = computeLicenceStatus(cp.expiryDate, cp.status);
    if (status === LicenceStatus.EXPIRED) buckets.expired++;
    else if (status === LicenceStatus.EXPIRING_SOON || status === LicenceStatus.CRITICAL)
      buckets.expiringSoon++;
    else if (status !== LicenceStatus.SUSPENDED) buckets.active++;
  }

  return {
    outstanding: { amount: balanceOf(outstandingAgg), count: outstandingAgg._count },
    overdue: { amount: balanceOf(overdueAgg), count: overdueAgg._count },
    totalPaid: Number(totalPaid.toFixed(2)),
    invoices: invoiceCount,
    products: customerProducts.length,
    licences: buckets,
  };
}

export async function listInvoices(
  customerId: string,
  page: PageQuery,
  params: {
    status?: string;
    /** Tab: derived from balance + due date, never from the stored status. */
    filter?: 'all' | 'outstanding' | 'paid' | 'overdue';
    search?: string;
  } = {}
) {
  const and: Prisma.InvoiceWhereInput[] = [{ customerId }, ISSUED];
  if (params.status) and.push({ status: params.status as InvoiceStatus });

  switch (params.filter) {
    case 'outstanding':
      and.push(unpaidWhere(customerId));
      break;
    case 'overdue':
      and.push(unpaidWhere(customerId), { dueDate: { lt: new Date() } });
      break;
    case 'paid':
      and.push({ status: InvoiceStatus.PAID });
      break;
    default:
      break;
  }

  if (params.search) {
    const like = { contains: params.search.trim(), mode: 'insensitive' as const };
    and.push({ OR: [{ invoiceNumber: like }, { reference: like }] });
  }

  const where: Prisma.InvoiceWhereInput = { AND: and };
  const [items, total, outstandingAgg] = await Promise.all([
    prisma.invoice.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: page.skip,
      take: page.take,
    }),
    prisma.invoice.count({ where }),
    // Balance across the whole filtered set, not just this page.
    prisma.invoice.aggregate({ _sum: { total: true, amountPaid: true }, where }),
  ]);
  return { items, total, balance: balanceOf(outstandingAgg) };
}

export async function getInvoice(customerId: string, invoiceId: string) {
  const owned = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    select: { customerId: true, status: true },
  });
  if (!owned || owned.customerId !== customerId || owned.status === InvoiceStatus.DRAFT) throw ApiError.notFound('Invoice not found');

  // Ensure a scannable QR + pay link exists (backfills older invoices).
  await ensurePayable(invoiceId);

  const invoice = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    include: {
      // The invoice template shows each line's product and its details.
      items: {
        // products = the per-product snapshot taken when the invoice was issued.
        include: { product: true, products: { orderBy: { position: 'asc' } } },
      },
      payments: true,
      customer: {
        include: {
          addresses: true,
          // The template breaks each line down per product exactly as the create
          // and edit forms do — agreed price, Unit/Hours and net per product —
          // and those live on the customer's product assignments.
          customerProducts: { include: { product: true, licence: true } },
        },
      },
    },
  });
  if (!invoice) throw ApiError.notFound('Invoice not found');
  return invoice;
}

export async function listProducts(
  customerId: string,
  params: { status?: string; search?: string } = {}
) {
  const where: Prisma.CustomerProductWhereInput = { customerId };
  if (params.search) {
    const like = { contains: params.search.trim(), mode: 'insensitive' as const };
    where.OR = [
      { product: { name: like } },
      { product: { sku: like } },
      { product: { productCode: like } },
      { licence: { licenceKey: like } },
    ];
  }

  const rows = await prisma.customerProduct.findMany({
    where,
    include: { product: true, licence: true },
    orderBy: { expiryDate: 'asc' },
  });

  const mapped = rows.map((r) => ({
    id: r.id,
    product: r.product.name,
    sku: r.product.sku ?? r.product.productCode,
    licence: r.licence?.licenceKey ?? '—',
    price: r.price,
    discountPercent: r.discountPercent,
    unitHoursEnabled: r.unitHoursEnabled,
    unitHours: r.unitHours,
    contractType: r.contractType,
    gstType: r.gstType,
    planInclusive: r.product.planInclusive,
    issueDate: r.issueDate,
    expiryDate: r.expiryDate,
    daysRemaining: daysRemaining(r.expiryDate),
    // Products the client added themselves stay "Pending" until an admin
    // approves them; approved products show the admin-set status verbatim.
    pending: r.approvalStatus === 'PENDING',
    // Show the admin-set status as-is, so the client sees exactly what the
    // admin chose (Active / Suspended - Overdue).
    status: r.status,
  }));

  // Status is computed from the expiry date, so it can only be filtered here.
  return params.status ? mapped.filter((r) => r.status === params.status) : mapped;
}

/**
 * Active product catalogue a client can choose from when adding a product.
 * MANUAL products carry their own price, so it is shown with them; AUTOMATIC
 * products are priced by the admin on approval, so no price is exposed.
 */
export async function listAvailableProducts() {
  const products = await prisma.product.findMany({
    where: { status: 'ACTIVE' },
    select: {
      id: true,
      name: true,
      productCode: true,
      sku: true,
      priceMode: true,
      country: true,
      pricePerQty: true,
      billingPeriod: true,
      contractTerm: true,
      gstType: true,
      planInclusive: true,
    },
    orderBy: { name: 'asc' },
  });
  return products.map(({ pricePerQty, billingPeriod, contractTerm, gstType, ...p }) =>
    p.priceMode === 'MANUAL'
      ? { ...p, price: pricePerQty.toString(), billingPeriod, contractTerm, gstType }
      : { ...p, price: null, billingPeriod: null, contractTerm: null, gstType: null }
  );
}

/**
 * A client adds a product to their own account. It is created PENDING and does
 * not count as active until an admin approves it. The admin then sets pricing,
 * dates and the visible status. A licence key is generated up front.
 */
export async function addClientProduct(customerId: string, productId: string) {
  const product = await prisma.product.findFirst({ where: { id: productId, status: 'ACTIVE' }, select: { id: true } });
  if (!product) throw ApiError.notFound('Product not found');
  const cp = await prisma.customerProduct.create({
    data: {
      customerId,
      productId,
      price: new Prisma.Decimal(0),
      taxRate: new Prisma.Decimal(10),
      issueDate: new Date(),
      status: LicenceStatus.ACTIVE,
      approvalStatus: 'PENDING',
    },
  });
  await prisma.licence.create({
    data: {
      customerProductId: cp.id,
      licenceKey: formatLicenceKey(),
      issueDate: new Date(),
      status: LicenceStatus.ACTIVE,
    },
  });
  return cp;
}

export function documentFile(customerId: string, documentId: string, signed = false) {
  return readDocumentFile(customerId, documentId, signed);
}
