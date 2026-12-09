import { ActivityAction, CustomerAccountStatus, CustomerStatus, InvoiceStatus } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { logger } from '../config/logger.js';

/**
 * Overdue-payment suspension.
 *
 * - The daily overdue sweep suspends every customer with an invoice past its
 *   due date that still carries a balance. The reason shown on the client's
 *   Overview names the overdue invoice(s) and asks them to contact EG Admin.
 * - Once the customer's overdue invoices are all paid (admin "Mark as paid",
 *   an online payment, or the status set to Paid/Cancelled), an account that
 *   was suspended BY THIS SWEEP goes back to the standing it had before: an
 *   Active account is Active again, a Trial account stays on Trial (until an
 *   admin renews it). A suspension an admin made by hand is never lifted
 *   automatically.
 *
 * Each change is written to the activity log (statusFrom → statusTo), which
 * also holds the reason and the `autoSuspended` flag — no extra columns.
 */

function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

/** An invoice past its due date that still carries a balance. */
function overdueWhere(customerId?: string) {
  return {
    ...(customerId ? { customerId } : {}),
    dueDate: { lt: startOfToday() },
    status: { notIn: [InvoiceStatus.PAID, InvoiceStatus.CANCELLED, InvoiceStatus.DRAFT] },
    amountPaid: { lt: prisma.invoice.fields.total },
  };
}

function overdueReason(invoiceNumbers: string[]): string {
  const list = invoiceNumbers.slice(0, 5).join(', ') + (invoiceNumbers.length > 5 ? ` and ${invoiceNumbers.length - 5} more` : '');
  const verb = invoiceNumbers.length === 1 ? 'is' : 'are';
  return `Your account has been suspended because of a pending payment — invoice ${list} ${verb} overdue. After payment, please contact EG Admin.`;
}

/** Suspend every non-archived, not-yet-suspended customer that has overdue invoices. Returns how many. */
export async function suspendOverdueCustomers(
  overdue: Array<{ customerId: string; invoiceNumber: string }>
): Promise<number> {
  const byCustomer = new Map<string, string[]>();
  for (const inv of overdue) {
    const list = byCustomer.get(inv.customerId) ?? [];
    list.push(inv.invoiceNumber);
    byCustomer.set(inv.customerId, list);
  }
  if (byCustomer.size === 0) return 0;

  const customers = await prisma.customer.findMany({
    where: {
      id: { in: [...byCustomer.keys()] },
      status: { not: CustomerStatus.ARCHIVED },
      accountStatus: { not: CustomerAccountStatus.SUSPENDED },
    },
    select: { id: true, clientId: true, accountStatus: true },
  });

  let suspended = 0;
  for (const c of customers) {
    const reason = overdueReason(byCustomer.get(c.id) ?? []);
    try {
      // Guarded update: two requests checking at once suspend (and log) only once.
      const done = await prisma.$transaction(async (tx) => {
        const r = await tx.customer.updateMany({
          where: { id: c.id, accountStatus: { not: CustomerAccountStatus.SUSPENDED } },
          data: { accountStatus: CustomerAccountStatus.SUSPENDED },
        });
        if (r.count === 0) return false;
        await tx.activityLog.create({
          data: {
            action: ActivityAction.CUSTOMER_UPDATED,
            entityType: 'Customer',
            entityId: c.id,
            metadata: {
              statusFrom: c.accountStatus,
              statusTo: CustomerAccountStatus.SUSPENDED,
              suspendReason: reason,
              autoSuspended: true,
            },
          },
        });
        return true;
      });
      if (!done) continue;
      suspended++;
      logger.info({ clientId: c.clientId }, 'Account suspended for overdue payment');
    } catch (err) {
      logger.error({ err, clientId: c.clientId }, 'Could not suspend account for overdue payment');
    }
  }
  return suspended;
}

/**
 * Check one customer right now (the client opening their portal or app): an
 * invoice past its due date with a balance suspends the account immediately,
 * without waiting for the scheduled check. Never throws.
 */
export async function suspendIfOverdue(customerId: string): Promise<boolean> {
  try {
    const overdue = await prisma.invoice.findMany({
      where: overdueWhere(customerId),
      select: { customerId: true, invoiceNumber: true },
      orderBy: { dueDate: 'asc' },
    });
    if (overdue.length === 0) return false;
    return (await suspendOverdueCustomers(overdue)) > 0;
  } catch (err) {
    logger.error({ err, customerId }, 'Overdue suspension check failed');
    return false;
  }
}

/** Every customer at once — run on server start and every hour by the scheduler. */
export async function runOverdueSuspensionCheck(): Promise<number> {
  const overdue = await prisma.invoice.findMany({
    where: overdueWhere(),
    select: { customerId: true, invoiceNumber: true },
    orderBy: { dueDate: 'asc' },
  });
  const n = await suspendOverdueCustomers(overdue);
  if (n > 0) logger.info({ suspended: n }, 'Overdue suspension check: accounts suspended');
  return n;
}

/**
 * After a payment or a status change on one of the customer's invoices: if the
 * account was suspended by the overdue sweep and nothing is overdue any more,
 * restore the standing it had before (Active → Active, Trial → Trial).
 * Never throws — a payment must not fail because of this.
 */
export async function liftOverdueSuspension(customerId: string): Promise<boolean> {
  try {
    const customer = await prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true, clientId: true, accountStatus: true },
    });
    if (customer?.accountStatus !== CustomerAccountStatus.SUSPENDED) return false;

    // Only lift a suspension the sweep made — the latest suspension decides.
    const last = await prisma.activityLog.findFirst({
      where: {
        entityType: 'Customer',
        entityId: customerId,
        action: ActivityAction.CUSTOMER_UPDATED,
        metadata: { path: ['statusTo'], equals: CustomerAccountStatus.SUSPENDED },
      },
      orderBy: { createdAt: 'desc' },
      select: { metadata: true },
    });
    const meta = last?.metadata as { autoSuspended?: unknown; statusFrom?: unknown } | null | undefined;
    if (meta?.autoSuspended !== true) return false;
    // Back to what it was before the sweep suspended it (Trial stays Trial).
    const previous = meta.statusFrom;
    const restoreTo =
      typeof previous === 'string' &&
      previous in CustomerAccountStatus &&
      previous !== CustomerAccountStatus.SUSPENDED
        ? (previous as CustomerAccountStatus)
        : CustomerAccountStatus.ACTIVE;

    const stillOverdue = await prisma.invoice.count({ where: overdueWhere(customerId) });
    if (stillOverdue > 0) return false;

    await prisma.$transaction([
      prisma.customer.update({ where: { id: customerId }, data: { accountStatus: restoreTo } }),
      prisma.activityLog.create({
        data: {
          action: ActivityAction.CUSTOMER_UPDATED,
          entityType: 'Customer',
          entityId: customerId,
          metadata: {
            statusFrom: CustomerAccountStatus.SUSPENDED,
            statusTo: restoreTo,
            autoRestored: true,
          },
        },
      }),
    ]);
    logger.info({ clientId: customer.clientId, restoreTo }, 'Overdue suspension lifted — invoices paid');
    return true;
  } catch (err) {
    logger.error({ err, customerId }, 'Could not lift overdue suspension');
    return false;
  }
}
