-- T-28: the "1 RFQ per supplier per day" limit becomes a database constraint.
--
-- Additive: one new table, no column on an existing one, nothing dropped.
--
-- The limit cannot be expressed on "Quote". An RFQ covers several commodities
-- and so writes several Quote rows, and Quote's own unique key is per period
-- rather than per calendar day. A count-then-insert would let two concurrent
-- runs both pass the count, so the claim is the insert itself: the unique index
-- on ("supplierId", "dispatchDate") is the rate limit, and whoever loses the
-- race gets a unique violation that the tool reports as RATE_LIMITED.
--
-- "dispatchDate" is a DATE, the calendar day in Asia/Jakarta. WIB is UTC+7 all
-- year with no daylight saving, so the boundary is a fixed offset from UTC and
-- never moves.

-- CreateTable
CREATE TABLE "RfqDispatch" (
    "id" TEXT NOT NULL,
    "sppgId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "dispatchDate" DATE NOT NULL,
    "rfqId" TEXT NOT NULL,
    "agentRunId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RfqDispatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RfqDispatch_rfqId_key" ON "RfqDispatch"("rfqId");

-- CreateIndex
CREATE INDEX "RfqDispatch_sppgId_dispatchDate_idx" ON "RfqDispatch"("sppgId", "dispatchDate");

-- CreateIndex
CREATE UNIQUE INDEX "RfqDispatch_supplierId_dispatchDate_key" ON "RfqDispatch"("supplierId", "dispatchDate");

-- AddForeignKey
ALTER TABLE "RfqDispatch" ADD CONSTRAINT "RfqDispatch_sppgId_fkey" FOREIGN KEY ("sppgId") REFERENCES "Sppg"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RfqDispatch" ADD CONSTRAINT "RfqDispatch_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RfqDispatch" ADD CONSTRAINT "RfqDispatch_agentRunId_fkey" FOREIGN KEY ("agentRunId") REFERENCES "AgentRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

