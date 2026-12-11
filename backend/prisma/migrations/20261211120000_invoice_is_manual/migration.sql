-- Manual invoices (admin "Manual Invoice" button). Additive only: one new
-- column with a default, so every existing invoice reads as not manual. No
-- existing row or value is changed.
ALTER TABLE "Invoice" ADD COLUMN "isManual" BOOLEAN NOT NULL DEFAULT false;
