-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "EventType" ADD VALUE 'USAGE_UPDATED';
ALTER TYPE "EventType" ADD VALUE 'VEHICLE_DOC';

-- AlterTable
ALTER TABLE "FluidAddition" ADD COLUMN     "engineHours" INTEGER,
ADD COLUMN     "odometerKm" INTEGER,
ADD COLUMN     "performedBy" TEXT;

-- AlterTable
ALTER TABLE "Item" ADD COLUMN     "condition" TEXT,
ADD COLUMN     "locationId" TEXT,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "purchaseDate" TIMESTAMP(3),
ADD COLUMN     "purchasePrice" DECIMAL(12,2),
ADD COLUMN     "vendor" TEXT;

-- CreateTable
CREATE TABLE "ItemRepair" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "description" TEXT NOT NULL,
    "doneBy" TEXT,
    "cost" DECIMAL(12,2),
    "notes" TEXT,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ItemRepair_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VehicleDoc" (
    "id" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT,
    "number" TEXT,
    "issuedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdById" TEXT,
    "custom" JSONB,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "VehicleDoc_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UsageReading" (
    "id" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "odometerKm" INTEGER,
    "engineHours" INTEGER,
    "previous" INTEGER,
    "source" TEXT NOT NULL,
    "userId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UsageReading_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ItemRepair_itemId_date_idx" ON "ItemRepair"("itemId", "date");

-- CreateIndex
CREATE INDEX "VehicleDoc_vehicleId_createdAt_idx" ON "VehicleDoc"("vehicleId", "createdAt");

-- CreateIndex
CREATE INDEX "UsageReading_vehicleId_at_idx" ON "UsageReading"("vehicleId", "at");

-- CreateIndex
CREATE INDEX "Item_locationId_idx" ON "Item"("locationId");

-- AddForeignKey
ALTER TABLE "Item" ADD CONSTRAINT "Item_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemRepair" ADD CONSTRAINT "ItemRepair_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VehicleDoc" ADD CONSTRAINT "VehicleDoc_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UsageReading" ADD CONSTRAINT "UsageReading_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
