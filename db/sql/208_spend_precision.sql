-- Existing numeric(12,6) values are exactly representable at this wider precision.
BEGIN;
ALTER TABLE "LLMSession"
  ALTER COLUMN "totalReservedUsd" TYPE numeric(20,12),
  ALTER COLUMN "totalCommittedUsd" TYPE numeric(20,12),
  ALTER COLUMN "totalReleasedUsd" TYPE numeric(20,12);
ALTER TABLE "Trace"
  ALTER COLUMN "estimatedCostUsd" TYPE numeric(20,12),
  ALTER COLUMN "actualCostUsd" TYPE numeric(20,12);
ALTER TABLE "SpendLedger" ALTER COLUMN "amountUsd" TYPE numeric(20,12);
COMMIT;
