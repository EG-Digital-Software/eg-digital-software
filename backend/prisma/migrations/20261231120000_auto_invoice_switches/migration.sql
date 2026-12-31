-- Per-customer and per-invoice automatic invoicing switches. Additive only:
-- four new columns with defaults. No existing row or value is changed or
-- deleted. Every customer reads as auto-invoice OFF (admins invoice by hand
-- until they switch a customer on), and every invoice reads as "next invoice
-- automatic + emailed", which only matters once its customer is switched on.
ALTER TABLE "Customer" ADD COLUMN "autoInvoiceEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Customer" ADD COLUMN "autoInvoiceStartDate" TIMESTAMP(3);
ALTER TABLE "Invoice" ADD COLUMN "autoNextInvoice" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Invoice" ADD COLUMN "autoEmail" BOOLEAN NOT NULL DEFAULT true;
