-- 2026-12-29 transport log. Additive only: one new enum value and one new table; no existing row is touched.

-- AlterEnum
ALTER TYPE "EventType" ADD VALUE 'TRANSPORT';

-- CreateTable
CREATE TABLE "Transport" (
    "id" TEXT NOT NULL,
    "vehicleId" TEXT,
    "itemId" TEXT,
    "date" TIMESTAMP(3) NOT NULL,
    "fromLocationId" TEXT,
    "toLocationId" TEXT NOT NULL,
    "contractor" TEXT,
    "cost" DECIMAL(12,2),
    "durationHours" DECIMAL(6,1),
    "distanceKm" INTEGER,
    "custom" JSONB,
    "notes" TEXT,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Transport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Transport_vehicleId_date_idx" ON "Transport"("vehicleId", "date");

-- CreateIndex
CREATE INDEX "Transport_itemId_date_idx" ON "Transport"("itemId", "date");

-- CreateIndex
CREATE INDEX "Transport_date_idx" ON "Transport"("date");

-- AddForeignKey
ALTER TABLE "Transport" ADD CONSTRAINT "Transport_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transport" ADD CONSTRAINT "Transport_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transport" ADD CONSTRAINT "Transport_fromLocationId_fkey" FOREIGN KEY ("fromLocationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transport" ADD CONSTRAINT "Transport_toLocationId_fkey" FOREIGN KEY ("toLocationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Each transport is of exactly one vehicle or one item.
ALTER TABLE "Transport" ADD CONSTRAINT "Transport_one_target" CHECK (("vehicleId" IS NULL) <> ("itemId" IS NULL));
