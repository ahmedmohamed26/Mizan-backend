-- Additive Module 05 migration. Existing users and authentication records are preserved.
CREATE TABLE "Category" (
  "id" VARCHAR(64) NOT NULL PRIMARY KEY,
  "name" VARCHAR(1000) NOT NULL
);
CREATE TABLE "Product" (
  "barcode" VARCHAR(14) NOT NULL PRIMARY KEY,
  "name" VARCHAR(500), "brand" VARCHAR(500), "categoryId" VARCHAR(64),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Product_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "Product_barcode_format" CHECK ("barcode" ~ '^([0-9]{8}|[0-9]{12,14})$')
);
CREATE INDEX "Product_categoryId_barcode_idx" ON "Product"("categoryId","barcode");
CREATE INDEX "Product_name_idx" ON "Product"("name");
CREATE INDEX "Product_brand_idx" ON "Product"("brand");
CREATE TABLE "ProductRecord" (
  "barcode" VARCHAR(14) NOT NULL, "language" VARCHAR(2) NOT NULL,
  "facts" JSONB NOT NULL, "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProductRecord_pkey" PRIMARY KEY ("barcode","language"),
  CONSTRAINT "ProductRecord_barcode_fkey" FOREIGN KEY ("barcode") REFERENCES "Product"("barcode") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProductRecord_language" CHECK ("language" IN ('ar','en'))
);
CREATE INDEX "ProductRecord_fetchedAt_idx" ON "ProductRecord"("fetchedAt");
CREATE TABLE "ProductReport" (
  "id" UUID NOT NULL PRIMARY KEY, "userId" UUID NOT NULL, "barcode" VARCHAR(14) NOT NULL,
  "field" VARCHAR(30) NOT NULL, "description" VARCHAR(1500) NOT NULL, "fingerprint" CHAR(64) NOT NULL,
  "status" VARCHAR(30) NOT NULL DEFAULT 'pending_review',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProductReport_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProductReport_barcode_fkey" FOREIGN KEY ("barcode") REFERENCES "Product"("barcode") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ProductReport_pending_status" CHECK ("status" IN ('pending_review','reviewed','rejected'))
);
CREATE UNIQUE INDEX "ProductReport_userId_fingerprint_key" ON "ProductReport"("userId","fingerprint");
CREATE INDEX "ProductReport_userId_createdAt_idx" ON "ProductReport"("userId","createdAt");

