-- T-38 (KAN-26): the approval gate.
--
-- `ApprovalGate`, `ApprovalStatus` and the three AgentRun statuses
-- (WAITING_APPROVAL, RESUMABLE, EXPIRED) already exist: the init migration
-- created them with the rest of the models. What is new here is
-- `ApprovalDecisionType`, the `ApprovalDecision` table, and the reshaping of
-- `Approval` into the model T-38 decided on.
--
-- The reshape adds NOT NULL columns with no default on purpose. Postgres
-- refuses that on a table that holds rows, and that refusal is the check this
-- migration wants: nothing has ever written an `Approval` — no writer existed
-- before this task — so a loud failure here is better than silently deleting
-- approvals, which is the one row in this schema nobody may lose.

-- CreateEnum
CREATE TYPE "ApprovalDecisionType" AS ENUM ('APPROVE', 'REJECT');

-- AlterTable: the days a run was asked about, so a resumed run can rebuild the
-- same system instruction it was given before it paused (decision 6).
ALTER TABLE "AgentRun" ADD COLUMN     "serviceDates" JSONB;

-- DropForeignKey
ALTER TABLE "Approval" DROP CONSTRAINT "Approval_agentRunId_fkey";

-- DropIndex
DROP INDEX "Approval_agentRunId_idx";

-- AlterTable: Approval reshaped (decision 2).
--
-- `decisions` and `requiredApprovals` go because `ApprovalDecision` and
-- `requiredRoles` replace them, and keeping both would be two answers to "who
-- has approved this". `entityType`/`entityId` go because the payload names its
-- own targets and `PurchaseOrder.approvalId` / `Payment.approvalId` already
-- carry the link in the direction anybody queries it.
ALTER TABLE "Approval" RENAME COLUMN "agentRunId" TO "runId";
ALTER TABLE "Approval" RENAME COLUMN "requestReason" TO "agentReason";
ALTER TABLE "Approval" DROP COLUMN "decisions",
    DROP COLUMN "entityId",
    DROP COLUMN "entityType",
    DROP COLUMN "requiredApprovals",
    ADD COLUMN     "consumedByTool" TEXT,
    ADD COLUMN     "requiredRoles" "UserRole"[],
    ADD COLUMN     "sppgId" TEXT NOT NULL,
    ADD COLUMN     "summary" TEXT NOT NULL,
    ALTER COLUMN "runId" SET NOT NULL,
    ALTER COLUMN "agentReason" SET NOT NULL;

-- CreateTable
CREATE TABLE "ApprovalDecision" (
    "id" TEXT NOT NULL,
    "approvalId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "UserRole" NOT NULL,
    "decision" "ApprovalDecisionType" NOT NULL,
    "reason" TEXT,
    "payloadHashSeen" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApprovalDecision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Approval_sppgId_status_idx" ON "Approval"("sppgId", "status");

-- CreateIndex
CREATE INDEX "Approval_runId_idx" ON "Approval"("runId");

-- CreateIndex
CREATE INDEX "ApprovalDecision_approvalId_idx" ON "ApprovalDecision"("approvalId");

-- CreateIndex: one decision per person per approval. This *is* the rule that a
-- single human cannot satisfy both of G4's required roles (decision 2); a count
-- checked in the service would be a read-then-write two requests can slip past.
CREATE UNIQUE INDEX "ApprovalDecision_approvalId_userId_key" ON "ApprovalDecision"("approvalId", "userId");

-- AddForeignKey
ALTER TABLE "Approval" ADD CONSTRAINT "Approval_sppgId_fkey" FOREIGN KEY ("sppgId") REFERENCES "Sppg"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Approval" ADD CONSTRAINT "Approval_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AgentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalDecision" ADD CONSTRAINT "ApprovalDecision_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "Approval"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalDecision" ADD CONSTRAINT "ApprovalDecision_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
