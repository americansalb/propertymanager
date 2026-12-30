-- CreateEnum
CREATE TYPE "FeePayer" AS ENUM ('OWNER', 'TENANT');

-- DropIndex
DROP INDEX "Payment_orgId_idx";

-- AlterTable
ALTER TABLE "ConnectAccount" ADD COLUMN     "bankPaymentsEnabled" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "bankFeePaidBy" "FeePayer" NOT NULL DEFAULT 'OWNER',
ADD COLUMN     "checkDeliverTo" TEXT,
ADD COLUMN     "checkPayableTo" TEXT,
ADD COLUMN     "otherPayDetails" TEXT,
ADD COLUMN     "otherPayLabel" TEXT,
ADD COLUMN     "zelleContact" TEXT,
ADD COLUMN     "zelleName" TEXT;

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "feeCents" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "reportedByUserId" TEXT;

-- CreateIndex
CREATE INDEX "Payment_orgId_status_idx" ON "Payment"("orgId", "status");
