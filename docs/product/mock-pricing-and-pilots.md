# Mock pricing and pilot scenarios

Development fixtures for issues #72 and #228. All hosted prices and entitlements below are assumptions for evaluation. Customer names, adoption counts and repeat-use results have not been supplied.

## Pricing fixture (USD)

| Scenario | Mock billing unit | Example included limits |
| --- | --- | --- |
| Local SDK | $0 | Local runs and receipts on the developer's infrastructure; storage is limited by their disk |
| Hosted team | $25 per workspace per month | 5 members, 10,000 imported receipts per billing month, 30-day retention |
| Hosted scale | $99 per workspace per month | 20 members, 100,000 imported receipts per billing month, 90-day retention |

In the mock, a receipt is counted on its first successful import. A duplicate import of the same run ID in a workspace does not count twice. At the monthly ceiling, the next new import is declined. Local SDK executions can continue. These fixtures do not activate billing, retention jobs, seat enforcement or hosted entitlements.

## Pilot fixture

| Simulated workload | Interruption | Check performed on local fixtures | Commercial repeat use |
| --- | --- | --- | --- |
| SQLite repair on a shrinking query | Stop after updating the first two records; add a fifth record before restarting | The packed-consumer test restarts in a new process and checks that the original four records are repaired while the fifth remains pending | Unmeasured |
| Partial batch with JSONL history | Throw after the first application write in the second batch | The keyset regression checks the durable cursor and the final pending set after the retry | Unmeasured |
| Fixed-input reconciliation | Stop at the write ceiling after four records | The existing SQLite resume smoke restarts in a fresh process, verifies the six IDs, and inspects the receipt with the CLI | Unmeasured |

Run the SDK package smoke and SQLite resume smoke from the repository to reproduce the local checks. Actual user outcomes belong in the [pilot evidence log](pilot-checklist.md).
