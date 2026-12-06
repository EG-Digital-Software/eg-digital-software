-- Staff-only client uploads (Upload tab in the Admin / Team portals). Additive
-- only: one new table (+ index and FK). No existing table, row or value is changed.
CREATE TABLE "ClientUpload" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "size" BIGINT NOT NULL,
    "contentType" TEXT,
    "uploadedById" TEXT NOT NULL,
    "uploadedByType" "Role" NOT NULL,
    "uploadedByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientUpload_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ClientUpload_customerId_createdAt_idx" ON "ClientUpload"("customerId", "createdAt");

ALTER TABLE "ClientUpload" ADD CONSTRAINT "ClientUpload_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
