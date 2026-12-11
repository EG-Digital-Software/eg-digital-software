import { CustomerAccountStatus } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { dormancyCutoff, effectiveAccountStatus } from '../utils/accountStatus.js';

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
