-- How long the model turn behind a step took, and how much of it was spent
-- waiting for a per-minute quota (KAN-43).
--
-- Additive and nullable: an existing row means "not measured", and a step no
-- model produced has neither.
ALTER TABLE "AgentStep" ADD COLUMN "modelDurationMs" INTEGER,
ADD COLUMN "quotaWaitMs" INTEGER;
