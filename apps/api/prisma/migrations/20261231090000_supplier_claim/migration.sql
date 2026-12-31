-- T-49: a return or credit note claimed from a supplier after G3.
--
-- Additive: two enums and one new table, no change to an existing column.
--
-- "SupplierClaim_active_receipt_key" is written by hand, because the Prisma
-- schema cannot state its condition: one claim at a time per delivery, and a
-- claim that failed does not stand in the way of another.

-- CreateEnum
CREATE TYPE "SupplierClaimKind" AS ENUM ('CREDIT_NOTE', 'RETURN');

-- CreateEnum
CREATE TYPE "SupplierClaimStatus" AS ENUM ('QUEUED', 'SENT', 'FAILED');

-- CreateTable
CREATE TABLE "SupplierClaim" (
    "id" TEXT NOT NULL,
    "sppgId" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "goodsReceiptId" TEXT NOT NULL,
    "invoiceId" TEXT,
    "kind" "SupplierClaimKind" NOT NULL,
    "status" "SupplierClaimStatus" NOT NULL DEFAULT 'QUEUED',
    "lines" JSONB NOT NULL,
    "amountRupiah" BIGINT NOT NULL,
    "approvalId" TEXT NOT NULL,
    "agentRunId" TEXT,
    "sentAt" TIMESTAMP(3),
    "failureReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplierClaim_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SupplierClaim_approvalId_key" ON "SupplierClaim"("approvalId");

-- CreateIndex
CREATE INDEX "SupplierClaim_sppgId_status_idx" ON "SupplierClaim"("sppgId", "status");

-- CreateIndex
CREATE INDEX "SupplierClaim_goodsReceiptId_idx" ON "SupplierClaim"("goodsReceiptId");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierClaim_active_receipt_key" ON "SupplierClaim"("goodsReceiptId") WHERE "status" <> 'FAILED';

-- AddForeignKey
ALTER TABLE "SupplierClaim" ADD CONSTRAINT "SupplierClaim_sppgId_fkey" FOREIGN KEY ("sppgId") REFERENCES "Sppg"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierClaim" ADD CONSTRAINT "SupplierClaim_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierClaim" ADD CONSTRAINT "SupplierClaim_goodsReceiptId_fkey" FOREIGN KEY ("goodsReceiptId") REFERENCES "GoodsReceipt"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierClaim" ADD CONSTRAINT "SupplierClaim_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierClaim" ADD CONSTRAINT "SupplierClaim_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "Approval"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierClaim" ADD CONSTRAINT "SupplierClaim_agentRunId_fkey" FOREIGN KEY ("agentRunId") REFERENCES "AgentRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;
