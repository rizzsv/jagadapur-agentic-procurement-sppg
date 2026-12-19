-- T-26 / ADR-008: rule parameters become versioned data.
--
-- `AgentRun.ruleConfigVersion` changes from a nullable TEXT placeholder to a
-- required INTEGER foreign key. The column is dropped and re-added rather than
-- cast: it has only ever held NULL (it was a placeholder while OD-4 was open),
-- a cast has nothing to preserve, and a re-add makes the NOT NULL constraint
-- explicit. Any AgentRun row that did exist would have no version to point at,
-- which is precisely what the new constraint is there to prevent.

-- CreateTable
CREATE TABLE "RuleConfig" (
    "id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "params" JSONB NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RuleConfig_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RuleConfig_version_key" ON "RuleConfig"("version");

-- CreateIndex
CREATE INDEX "RuleConfig_effectiveFrom_idx" ON "RuleConfig"("effectiveFrom");

-- AlterTable
ALTER TABLE "AgentRun" DROP COLUMN "ruleConfigVersion",
ADD COLUMN     "ruleConfigVersion" INTEGER NOT NULL;

-- CreateIndex
CREATE INDEX "AgentRun_ruleConfigVersion_idx" ON "AgentRun"("ruleConfigVersion");

-- AddForeignKey
ALTER TABLE "AgentRun" ADD CONSTRAINT "AgentRun_ruleConfigVersion_fkey" FOREIGN KEY ("ruleConfigVersion") REFERENCES "RuleConfig"("version") ON DELETE RESTRICT ON UPDATE CASCADE;
