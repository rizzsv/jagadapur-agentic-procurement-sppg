-- Tokens spent thinking, per turn (KAN-21).
--
-- Additive and nullable: every existing row keeps its meaning, which is "we
-- did not measure this", and nothing reads the column without handling null.
ALTER TABLE "AgentStep" ADD COLUMN "thoughtTokens" INTEGER;
