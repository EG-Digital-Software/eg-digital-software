import { CustomerAccountStatus } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { dormancyCutoff, effectiveAccountStatus } from '../utils/accountStatus.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

/**
 * The date automatic invoicing resumes from, or null when it must not run:
 * switched off (AUTO_INVOICING_ENABLED), or switched on without a valid
 * AUTO_INVOICING_START_DATE. Billing periods that start before this date are
 * passed unbilled, so turning it back on never catches up missed months.
 * Returned as a local midnight, like every billing date.
 */
export function autoInvoicingStartDate(): Date | null {
  if (!env.AUTO_INVOICING_ENABLED) return null;
  const raw = env.AUTO_INVOICING_START_DATE;
  const m = raw ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw) : null;
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
  if (!d || d.getMonth() !== Number(m![2]) - 1 || d.getDate() !== Number(m![3])) {
    logger.error(
      { AUTO_INVOICING_START_DATE: raw ?? null },
      'Automatic invoicing is on but AUTO_INVOICING_START_DATE is missing or invalid — no invoices raised'
    );
    return null;
  }
  return d;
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
