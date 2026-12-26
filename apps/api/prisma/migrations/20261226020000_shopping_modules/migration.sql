-- CreateTable
CREATE TABLE "UserPreferences" (
    "userId" UUID NOT NULL,
    "diet" VARCHAR(200) NOT NULL DEFAULT '',
    "allergies" VARCHAR(200) NOT NULL DEFAULT '',
    "avoid" VARCHAR(200) NOT NULL DEFAULT '',
    "budgetPiastres" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserPreferences_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "FamilyMember" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "ageGroup" VARCHAR(10) NOT NULL,
    "diet" VARCHAR(200) NOT NULL DEFAULT '',
    "allergies" VARCHAR(200) NOT NULL DEFAULT '',
    "avoid" VARCHAR(200) NOT NULL DEFAULT '',
    "shopping" VARCHAR(200) NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FamilyMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductScan" (
    "userId" UUID NOT NULL,
    "barcode" VARCHAR(14) NOT NULL,
    "scannedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductScan_pkey" PRIMARY KEY ("userId","barcode")
);

-- CreateTable
CREATE TABLE "BasketItem" (
    "userId" UUID NOT NULL,
    "barcode" VARCHAR(14) NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "pricePiastres" INTEGER,
    "checked" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BasketItem_pkey" PRIMARY KEY ("userId","barcode")
);

-- CreateTable
CREATE TABLE "SavedProduct" (
    "userId" UUID NOT NULL,
    "barcode" VARCHAR(14) NOT NULL,
    "favorite" BOOLEAN NOT NULL DEFAULT false,
    "followed" BOOLEAN NOT NULL DEFAULT false,
    "language" VARCHAR(2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SavedProduct_pkey" PRIMARY KEY ("userId","barcode")
);

-- CreateTable
CREATE TABLE "ProductUpdate" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "barcode" VARCHAR(14) NOT NULL,
    "field" VARCHAR(20) NOT NULL,
    "before" VARCHAR(500) NOT NULL,
    "after" VARCHAR(500) NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductUpdate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductContribution" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "barcode" VARCHAR(14) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "brand" VARCHAR(200) NOT NULL DEFAULT '',
    "quantity" VARCHAR(80) NOT NULL DEFAULT '',
    "ingredients" VARCHAR(4000) NOT NULL DEFAULT '',
    "note" VARCHAR(500) NOT NULL DEFAULT '',
    "status" VARCHAR(20) NOT NULL DEFAULT 'pending_review',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductContribution_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FamilyMember_userId_createdAt_idx" ON "FamilyMember"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "ProductScan_userId_scannedAt_idx" ON "ProductScan"("userId", "scannedAt");

-- CreateIndex
CREATE INDEX "BasketItem_userId_createdAt_idx" ON "BasketItem"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "SavedProduct_barcode_followed_language_idx" ON "SavedProduct"("barcode", "followed", "language");

-- CreateIndex
CREATE INDEX "ProductUpdate_userId_createdAt_idx" ON "ProductUpdate"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProductUpdate_userId_fingerprint_key" ON "ProductUpdate"("userId", "fingerprint");

-- CreateIndex
CREATE INDEX "ProductContribution_userId_updatedAt_idx" ON "ProductContribution"("userId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProductContribution_userId_barcode_key" ON "ProductContribution"("userId", "barcode");

-- AddForeignKey
ALTER TABLE "UserPreferences" ADD CONSTRAINT "UserPreferences_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FamilyMember" ADD CONSTRAINT "FamilyMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductScan" ADD CONSTRAINT "ProductScan_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductScan" ADD CONSTRAINT "ProductScan_barcode_fkey" FOREIGN KEY ("barcode") REFERENCES "Product"("barcode") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BasketItem" ADD CONSTRAINT "BasketItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BasketItem" ADD CONSTRAINT "BasketItem_barcode_fkey" FOREIGN KEY ("barcode") REFERENCES "Product"("barcode") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedProduct" ADD CONSTRAINT "SavedProduct_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedProduct" ADD CONSTRAINT "SavedProduct_barcode_fkey" FOREIGN KEY ("barcode") REFERENCES "Product"("barcode") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductUpdate" ADD CONSTRAINT "ProductUpdate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductUpdate" ADD CONSTRAINT "ProductUpdate_barcode_fkey" FOREIGN KEY ("barcode") REFERENCES "Product"("barcode") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductContribution" ADD CONSTRAINT "ProductContribution_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

