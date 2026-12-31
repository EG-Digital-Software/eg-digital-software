import { CustomerAccountStatus } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { dormancyCutoff, effectiveAccountStatus } from '../utils/accountStatus.js';

/**
 * The date a customer's automatic invoicing may bill from, or null when it must
 * not run for them: their "Auto invoice" switch is off, or on without a start
 * date. Automatic invoicing is per customer and OFF by default — admins raise
 * and send invoices by hand until they switch a customer on.
 */
export function customerAutoInvoiceFrom(c: {
  autoInvoiceEnabled: boolean;
  autoInvoiceStartDate: Date | null;
}): Date | null {
  if (!c.autoInvoiceEnabled || !c.autoInvoiceStartDate) return null;
  const d = new Date(c.autoInvoiceStartDate);
  d.setHours(0, 0, 0, 0);
  return d;
}

/**
 * The per-invoice switches on the customer's latest regular (non-manual,
 * non-cancelled) invoice: whether the next invoice is raised automatically, and
 * whether it is emailed. With no such invoice, both default to on.
 */
export async function latestInvoiceSwitches(
  customerId: string
): Promise<{ autoNextInvoice: boolean; autoEmail: boolean }> {
  const latest = await prisma.invoice.findFirst({
    where: { customerId, isManual: false, status: { not: 'CANCELLED' } },
    orderBy: [{ invoiceDate: 'desc' }, { createdAt: 'desc' }],
    select: { autoNextInvoice: true, autoEmail: true },
  });
  return { autoNextInvoice: latest?.autoNextInvoice ?? true, autoEmail: latest?.autoEmail ?? true };
}

/**
 * Account standings that receive automatic invoices. Any other standing
 * (DORMANT — pinned by an admin or derived from no recent invoices — and
 * SUSPENDED) gets none: its billing periods pass unbilled, and once the account
 * is Active or Trial again invoicing resumes from the next billing date, without
 * catching up the months it missed.
 */
const AUTO_INVOICE_STANDINGS = new Set<CustomerAccountStatus>([
  CustomerAccountStatus.ACTIVE,
  CustomerAccountStatus.ACTIVE_TRIAL,
]);

/**
 * Of the given customers, the ids whose account standing (as the UI shows it —
 * see effectiveAccountStatus) allows automatic invoicing right now.
 */
export async function customersAllowedAutoInvoice(customerIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(customerIds)];
  if (!ids.length) return new Set();
  const cutoff = dormancyCutoff();
  const customers = await prisma.customer.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      accountStatus: true,
      createdAt: true,
      accountRenewedUntil: true,
      // Only "is there an invoice since the cutoff" matters for dormancy.
      invoices: { where: { invoiceDate: { gte: cutoff } }, select: { invoiceDate: true }, take: 1 },
    },
  });
  const allowed = new Set<string>();
  for (const c of customers) {
    const standing = effectiveAccountStatus(
      c.accountStatus,
      c.invoices.map((i) => i.invoiceDate),
      c.createdAt,
      c.accountRenewedUntil
    );
    if (AUTO_INVOICE_STANDINGS.has(standing)) allowed.add(c.id);
  }
  return allowed;
}
