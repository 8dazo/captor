import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { backfillByKey, type KeysetWindow } from './backfill.js';
import { JsonlRunStore, SqliteRunStore } from './store.js';

const directories: string[] = [];
async function path() {
  const dir = await mkdtemp(join(tmpdir(), 'captar-keyset-'));
  directories.push(dir);
  return join(dir, 'runs');
}
afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

it.each([JsonlRunStore, SqliteRunStore])(
  'resumes the original window on a shrinking source',
  async (Store) => {
    const file = await path();
    const pending = new Set([1, 2, 3, 4]);
    const upperBound = vi.fn(() => Math.max(...pending));
    const source = ({ after, through }: Readonly<KeysetWindow>) =>
      [...pending].filter((id) => (after === null || id > after) && id <= through!);
    const options = {
      name: 'repair',
      store: new Store({ path: file }),
      upperBound,
      source,
      key: (id: number) => id,
      batchSize: 2,
    };
    await expect(
      backfillByKey({
        ...options,
        process: (batch) => {
          pending.delete(batch[0]!);
          if (batch[0] === 3) throw Error('partial batch');
          pending.delete(batch[1]!);
        },
      })
    ).rejects.toThrow('partial batch');
    expect((await options.store.list())[0]?.checkpoints['backfill.keyset.v1']).toEqual({
      after: 2,
      through: 4,
    });
    pending.add(5);
    const result = await backfillByKey({
      ...options,
      store: new Store({ path: file }),
      process: (batch) => batch.forEach((id) => pending.delete(id)),
    });
    expect(result.receipt.checkpoints['backfill.keyset.v1']).toEqual({ after: 4, through: 4 });
    expect([...pending]).toEqual([5]);
    expect(upperBound).toHaveBeenCalledTimes(1);
  }
);

it.each([
  [1, 1],
  [2, 1],
  [1, 4],
  [1, 1.5],
])('rejects invalid input before dispatching its batch (%j, %j)', async (a, b) => {
  const process = vi.fn();
  await expect(
    backfillByKey({
      name: 'invalid',
      store: new JsonlRunStore({ path: await path() }),
      upperBound: () => 3,
      source: () => [a, b],
      key: (id) => id,
      process,
    })
  ).rejects.toThrow('increasing');
  expect(process).not.toHaveBeenCalled();
});

it('a preview does not pin the upper bound, but a failed first batch does', async () => {
  const store = new JsonlRunStore({ path: await path() });
  const options = {
    store,
    name: 'preview',
    upperBound: vi.fn(() => 4),
    source: () => [1],
    key: (id: number) => id,
  };
  await backfillByKey({ ...options, dryRun: true });
  expect((await store.list())[0]?.checkpoints).toEqual({});
  await expect(
    backfillByKey({
      ...options,
      process: () => {
        throw Error('stop');
      },
    })
  ).rejects.toThrow('stop');
  expect((await store.list())[0]?.checkpoints['backfill.keyset.v1']).toEqual({
    after: null,
    through: 4,
  });
  await backfillByKey({ ...options, process: () => {} });
  expect(options.upperBound).toHaveBeenCalledTimes(2);
});
