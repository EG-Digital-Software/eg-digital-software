import cron from 'node-cron';
import { env } from './env.js';
import { logger } from './logger.js';
import { runLicenceReminders } from '../services/reminder.service.js';
import { runInvoiceOverdueSweep } from '../services/invoiceOverdue.service.js';
import { runOverdueSuspensionCheck } from '../services/overdueSuspension.service.js';
import { runTokenCleanup } from '../services/housekeeping.service.js';
import { runAdvanceBilling } from '../services/recurringBilling.service.js';
import { runInvoiceRollover } from '../services/invoice.service.js';
import { runDueContentPosts } from '../services/content.service.js';
import { runFeatureAnnouncements } from '../services/featureAnnouncement.service.js';

/**
 * Registers scheduled jobs. Runs in the app process (fine for a single App
 * Service instance). For multi-instance deployments, guard with a distributed
 * lock or move to an external scheduler (e.g. Azure Functions timer trigger).
 */
export function startScheduler() {
  if (!env.SCHEDULER_ENABLED) {
    logger.warn('Scheduler disabled (SCHEDULER_ENABLED=false) — no cron jobs registered');
    return;
  }

  // New feature announcements: push any not yet sent to every phone (once, after a deploy).
  runFeatureAnnouncements().catch((err) => logger.error({ err }, 'Feature announcements failed'));

  // Daily licence-expiry reminders at 08:00 (server timezone).
  cron.schedule('0 8 * * *', () => {
    logger.info('⏰ Running daily licence reminders');
    runLicenceReminders().catch((err) => logger.error({ err }, 'Licence reminder job failed'));
  });

  // Daily invoice-overdue sweep at 07:30, before the licence reminders so the
  // Billing status column is already up to date when admins start the day.
  cron.schedule('30 7 * * *', () => {
    logger.info('⏰ Running daily invoice overdue sweep');
    runInvoiceOverdueSweep().catch((err) =>
      logger.error({ err }, 'Invoice overdue sweep failed')
    );
  });

  // Overdue payment → account suspended: on start, then every hour, so an account
  // is suspended soon after its payment term passes (the client's own portal
  // and app also check on every request).
  runOverdueSuspensionCheck().catch((err) => logger.error({ err }, 'Overdue suspension check failed'));
  cron.schedule('5 * * * *', () => {
    runOverdueSuspensionCheck().catch((err) => logger.error({ err }, 'Overdue suspension check failed'));
  });

  // Nightly auth-token cleanup at 03:00, off-peak.
  cron.schedule('0 3 * * *', () => {
    logger.info('⏰ Running nightly token cleanup');
    runTokenCleanup().catch((err) => logger.error({ err }, 'Token cleanup failed'));
  });

  // Automatic invoicing is switched off (AUTO_INVOICING_ENABLED) — admins raise
  // and send invoices manually, so neither billing job is registered. When it is
  // on, periods before AUTO_INVOICING_START_DATE are never billed.
  if (env.AUTO_INVOICING_ENABLED) {
    // Daily advance recurring billing at 06:00 — generates & emails invoices for
    // licence groups whose next billing period has started (monthly on the 1st;
    // other terms on their own cycle). Idempotent, so a missed day catches up.
    cron.schedule('0 6 * * *', () => {
      logger.info('⏰ Running daily advance billing');
      runAdvanceBilling().catch((err) => logger.error({ err }, 'Advance billing job failed'));
    });

    // Daily invoice rollover at 06:15, after advance billing: when the next
    // billing date on a customer's latest invoice arrives, raise and email the
    // next period's invoice. Idempotent, so a missed day catches up.
    cron.schedule('15 6 * * *', () => {
      logger.info('⏰ Running daily invoice rollover');
      runInvoiceRollover().catch((err) => logger.error({ err }, 'Invoice rollover job failed'));
    });
  } else {
    logger.warn('Automatic invoicing disabled (AUTO_INVOICING_ENABLED=false) — invoices are raised manually');
  }

  // Content Calendar auto-publish: every minute, publish approved posts whose
  // scheduled time has come (only on tasks with auto-publish on). A run still
  // going when the next minute starts is skipped, so a post is never sent twice.
  let contentRunning = false;
  cron.schedule('* * * * *', () => {
    if (contentRunning) return;
    contentRunning = true;
    runDueContentPosts()
      .catch((err) => logger.error({ err }, 'Content auto-publish job failed'))
      .finally(() => {
        contentRunning = false;
      });
  });

  logger.info(
    `Scheduler started — content auto-publish every minute, token cleanup 03:00, ${
      env.AUTO_INVOICING_ENABLED ? 'advance billing 06:00, invoice rollover 06:15, ' : ''
    }invoice overdue sweep 07:30, licence reminders 08:00`
  );
}
