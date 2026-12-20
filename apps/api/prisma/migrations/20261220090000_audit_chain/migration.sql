-- T-34: the audit trail becomes a hash chain, and append-only becomes a rule
-- the database enforces rather than a convention the code follows.
--
-- Additive to the table that already existed: columns are added, one is
-- renamed ("metadata" -> "data", so the hashed field has the name DATA.md §1
-- uses), and nothing is dropped. The chain columns are NOT NULL because an
-- event without a sequence number or a hash is not an audit event; the guard
-- below refuses to run rather than invent values for rows that predate them.
--
-- Why a trigger as well as a repository without update/delete methods: the
-- repository protects the application, and the trigger protects the database.
-- SECURITY.md's threat is "audit deleted or altered", and someone with a psql
-- prompt does not go through the repository.
--
-- TRUNCATE is deliberately not blocked. It fires no row-level trigger, it
-- requires table ownership, and the integration tests reset a throwaway
-- database with it. The application role is not the table owner in production,
-- which is where that distinction does the work.

-- Guard: the chain columns cannot be backfilled, because the hash of a row
-- depends on a predecessor that was never recorded. The table is empty in
-- every environment (nothing but T-31 wrote it, and only into throwaway
-- databases), so this should never fire — and if it does, failing loudly beats
-- writing a chain that verification would immediately call broken.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "AuditEvent") THEN
    RAISE EXCEPTION 'AuditEvent berisi baris lama yang tidak punya seq/hash; rantai T-34 tidak bisa di-backfill. Kosongkan tabel lebih dulu.';
  END IF;
END
$$;

-- CreateEnum
CREATE TYPE "AuditActorType" AS ENUM ('AGENT', 'USER', 'SYSTEM');

-- AlterTable: the hashed payload's own name.
ALTER TABLE "AuditEvent" RENAME COLUMN "metadata" TO "data";

-- AlterTable: the chain, the clock and the run it came from.
ALTER TABLE "AuditEvent"
  ADD COLUMN "sppgId" TEXT NOT NULL,
  ADD COLUMN "seq" INTEGER NOT NULL,
  ADD COLUMN "prevHash" TEXT NOT NULL,
  ADD COLUMN "hash" TEXT NOT NULL,
  ADD COLUMN "occurredAt" TIMESTAMP(3) NOT NULL,
  ADD COLUMN "actorType" "AuditActorType" NOT NULL,
  ADD COLUMN "runId" TEXT,
  ADD COLUMN "stepId" TEXT;

-- CreateIndex: the gap check. Two events may not share a number in one
-- kitchen, which is what makes "1..N with no gaps" provable by counting.
CREATE UNIQUE INDEX "AuditEvent_sppgId_seq_key" ON "AuditEvent"("sppgId", "seq");

-- CreateIndex
CREATE INDEX "AuditEvent_runId_idx" ON "AuditEvent"("runId");

-- AddForeignKey
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_sppgId_fkey"
  FOREIGN KEY ("sppgId") REFERENCES "Sppg"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AlterTable: what AgentStep was missing to explain one turn (decision 8).
ALTER TABLE "AgentStep"
  ADD COLUMN "startedAt" TIMESTAMP(3),
  ADD COLUMN "model" TEXT,
  ADD COLUMN "promptTokens" INTEGER,
  ADD COLUMN "responseTokens" INTEGER;

-- Append-only, enforced by Postgres.
CREATE OR REPLACE FUNCTION "dapurjaga_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION
    'Tabel % bersifat append-only: % ditolak. Jejak audit tidak boleh diubah atau dihapus (SECURITY.md).',
    TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "AuditEvent_append_only"
  BEFORE UPDATE OR DELETE ON "AuditEvent"
  FOR EACH ROW EXECUTE FUNCTION "dapurjaga_append_only"();

-- AgentStep is written once per turn and never revised: `recordStep` only ever
-- inserts (T-32), so UPDATE is refused here as well as DELETE. If a later task
-- needs a step to move from started to completed, it writes a second row.
CREATE TRIGGER "AgentStep_append_only"
  BEFORE UPDATE OR DELETE ON "AgentStep"
  FOR EACH ROW EXECUTE FUNCTION "dapurjaga_append_only"();
