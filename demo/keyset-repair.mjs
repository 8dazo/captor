// Run against the packed SDK from a clean consumer directory.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { backfillByKey, ContractViolationError, SqliteRunStore } from 'captar';

const phase = process.argv[2];
assert.ok(['start', 'resume'].includes(phase), 'Expected start or resume');
const db = new DatabaseSync('example-rows.sqlite');
try {
  if (phase === 'start') {
    db.exec('CREATE TABLE jobs (id INTEGER PRIMARY KEY, done INTEGER DEFAULT 0)');
    db.exec('INSERT INTO jobs(id) VALUES (1), (2), (3), (4)');
  } else {
    db.prepare('INSERT OR IGNORE INTO jobs(id) VALUES (5)').run();
  }

  const execute = () =>
    backfillByKey({
      name: 'repair-v1',
      store: new SqliteRunStore({ path: 'receipts.sqlite' }),
      upperBound: () => db.prepare('SELECT max(id) AS id FROM jobs').get().id,
      source: function* ({ after, through }) {
        // Fetch pages separately so the handler can update the same connection.
        const page = db.prepare(
          'SELECT id FROM jobs WHERE done = 0 AND (? IS NULL OR id > ?) AND id <= ? ORDER BY id LIMIT 2'
        );
        let cursor = after;
        while (true) {
          const rows = page.all(cursor, cursor, through);
          if (!rows.length) return;
          yield* rows;
          cursor = rows.at(-1).id;
        }
      },
      key: (row) => row.id,
      batchSize: 2,
      resource: 'db.writes',
      contract: { limits: { resources: { 'db.writes': 2 } } },
      process: (rows) => {
        const mark = db.prepare('UPDATE jobs SET done = 1 WHERE id = ? AND done = 0');
        for (const { id } of rows) mark.run(id);
      },
    });

  if (phase === 'start') await assert.rejects(execute(), ContractViolationError);
  else {
    const { receipt } = await execute();
    assert.deepEqual(receipt.checkpoints['backfill.keyset.v1'], { after: 4, through: 4 });
    console.log(receipt.id);
  }
  const repaired = db
    .prepare('SELECT id FROM jobs WHERE done = 1 ORDER BY id')
    .all()
    .map((row) => row.id);
  assert.deepEqual(repaired, phase === 'start' ? [1, 2] : [1, 2, 3, 4]);
  if (phase === 'resume')
    assert.equal(db.prepare('SELECT done FROM jobs WHERE id = 5').get().done, 0);
} finally {
  db.close();
}
