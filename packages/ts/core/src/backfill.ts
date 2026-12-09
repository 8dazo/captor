import { type ExecutionContract, type ExecutionResult, type ExecutionRun, run } from './index.js';
import { runStored, type RunStore } from './store.js';

export type BackfillSource<T> = Iterable<T> | AsyncIterable<T>;

export interface BackfillBatchContext {
  run: ExecutionRun;
  batchIndex: number;
  itemOffset: number;
  dryRun: boolean;
}

type BatchHandler<T> = (items: readonly T[], context: BackfillBatchContext) => Promise<void> | void;

export interface BackfillOptions<T> {
  name: string;
  source: BackfillSource<T>;
  contract?: ExecutionContract;
  batchSize?: number;
  dryRun?: boolean;
  resource?: string;
  resourceAmount?: (items: readonly T[], context: BackfillBatchContext) => number;
  checkpointName?: string;
  /** Skip this many source items before resuming work. Takes precedence over `resume`. */
  startAt?: number;
  /** Restore a numeric source offset from the latest persisted checkpoint with the same run name. */
  resume?: boolean;
  /** Persist running checkpoints and the final receipt locally or in a custom store. */
  store?: RunStore;
  /** Preferred public name. */
  process?: BatchHandler<T>;
  /** Backward-compatible name from the first internal implementation. */
  processBatch?: BatchHandler<T>;
  previewBatch?: BatchHandler<T>;
  checkpoint?: (lastItem: T, absoluteIndex: number) => unknown;
}

export interface BackfillSummary {
  batchesProcessed: number;
  itemsProcessed: number;
  dryRun: boolean;
}

function assertPositiveInteger(value: number, label: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${label} must be a positive integer`);
  }
}

function assertNonNegativeInteger(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative integer`);
  }
}

function assertFiniteNonNegative(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be a finite non-negative number`);
  }
}

async function* toAsyncIterable<T>(source: BackfillSource<T>): AsyncGenerator<T> {
  if (Symbol.asyncIterator in source) {
    for await (const item of source as AsyncIterable<T>) {
      yield item;
    }
    return;
  }

  for (const item of source as Iterable<T>) {
    yield item;
  }
}

async function resolveStartAt<T>(
  options: BackfillOptions<T>,
  checkpointName: string
): Promise<number> {
  if (options.startAt !== undefined) {
    assertNonNegativeInteger(options.startAt, 'startAt');
    return options.startAt;
  }

  if (!options.resume) {
    return 0;
  }

  if (!options.store) {
    throw new Error('backfill resume requires a RunStore');
  }

  const previous = (await options.store.list()).find(
    (receipt) => receipt.name === options.name && receipt.checkpoints[checkpointName] !== undefined
  );

  if (!previous) {
    return 0;
  }

  const checkpoint = previous.checkpoints[checkpointName];
  if (typeof checkpoint !== 'number') {
    throw new Error(
      `backfill resume requires numeric checkpoint ${checkpointName}; received ${typeof checkpoint}`
    );
  }

  assertNonNegativeInteger(checkpoint, `checkpoint ${checkpointName}`);
  return checkpoint;
}

export async function runBackfill<T>(
  options: BackfillOptions<T>
): Promise<ExecutionResult<BackfillSummary>> {
  return executeBackfill(options);
}

async function executeBackfill<T>(
  options: BackfillOptions<T>,
  keyset?: {
    initialize: (execution: ExecutionRun) => Promise<void>;
    checkpoint: () => KeysetWindow;
  }
): Promise<ExecutionResult<BackfillSummary>> {
  const batchSize = options.batchSize ?? 100;
  assertPositiveInteger(batchSize, 'batchSize');

  const dryRun = options.dryRun ?? false;
  const resource = options.resource ?? 'backfill.items';
  const checkpointName = options.checkpointName ?? 'backfill.cursor';
  const startAt = await resolveStartAt(options, checkpointName);
  const process = options.process ?? options.processBatch;

  if (!dryRun && !process) {
    throw new Error('backfill requires process or processBatch unless dryRun is true');
  }

  const execute = async (execution: ExecutionRun): Promise<BackfillSummary> => {
    if (keyset) await keyset.initialize(execution);
    let batchesProcessed = 0;
    let itemsProcessed = 0;
    let absoluteIndex = 0;
    let batch: T[] = [];

    const flush = async (): Promise<void> => {
      if (batch.length === 0) {
        return;
      }

      const current = batch;
      batch = [];
      const itemOffset = absoluteIndex - current.length;
      const context: BackfillBatchContext = {
        run: execution,
        batchIndex: batchesProcessed,
        itemOffset,
        dryRun,
      };

      if (dryRun) {
        if (options.previewBatch) {
          await options.previewBatch(current, context);
        }
        batchesProcessed += 1;
        itemsProcessed += current.length;
        execution.metric('backfill.batches.processed', batchesProcessed);
        execution.metric('backfill.items.processed', itemsProcessed);
        return;
      }

      const resourceAmount = options.resourceAmount
        ? options.resourceAmount(current, context)
        : current.length;
      assertFiniteNonNegative(resourceAmount, 'resourceAmount');

      const reservation = resourceAmount > 0 ? execution.reserve(resource, resourceAmount) : null;
      try {
        await process?.(current, context);
      } catch (error) {
        if (reservation && execution.receipt().status === 'running') {
          execution.release(reservation);
        }
        throw error;
      }
      if (reservation) {
        execution.commit(reservation);
      }

      batchesProcessed += 1;
      itemsProcessed += current.length;
      execution.metric('backfill.batches.processed', batchesProcessed);
      execution.metric('backfill.items.processed', itemsProcessed);

      const lastItem = current[current.length - 1];
      const checkpointValue = keyset
        ? keyset.checkpoint()
        : options.checkpoint && lastItem !== undefined
          ? options.checkpoint(lastItem, absoluteIndex - 1)
          : absoluteIndex;
      execution.checkpoint(checkpointName, checkpointValue);

      if (options.store) {
        await options.store.save(execution.receipt());
      }
    };

    for await (const item of toAsyncIterable(options.source)) {
      if (absoluteIndex < startAt) {
        absoluteIndex += 1;
        continue;
      }

      batch.push(item);
      absoluteIndex += 1;
      if (batch.length >= batchSize) {
        await flush();
      }
    }

    await flush();

    return {
      batchesProcessed,
      itemsProcessed,
      dryRun,
    };
  };
  return options.store
    ? runStored(options.name, options.contract ?? {}, execute, options.store)
    : run(options.name, options.contract ?? {}, execute);
}

/** Public shorthand. `runBackfill` remains available for compatibility. */
export const backfill = runBackfill;

/** The exclusive lower key and inclusive upper key for this invocation. */
export interface KeysetWindow {
  after: number | null;
  through: number | null;
}

export interface KeysetBackfillOptions<T> extends Omit<
  BackfillOptions<T>,
  'source' | 'resume' | 'startAt' | 'checkpoint' | 'checkpointName' | 'store'
> {
  store: RunStore;
  /** Called only when there is no saved window. Null denotes an empty source. */
  upperBound: () => number | null | Promise<number | null>;
  source: (window: Readonly<KeysetWindow>) => BackfillSource<T>;
  key: (item: T) => number;
}

function isKey(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

const keysetCheckpoint = 'backfill.keyset.v1';

async function loadWindow<T>(options: KeysetBackfillOptions<T>): Promise<KeysetWindow> {
  const previous = (await options.store.list()).find(
    (receipt) => receipt.name === options.name && keysetCheckpoint in receipt.checkpoints
  );
  if (!previous) {
    const through = await options.upperBound();
    if (through !== null && !isKey(through)) throw new RangeError('Invalid keyset upper bound');
    return { after: null, through };
  }
  const saved = previous.checkpoints[keysetCheckpoint];
  if (typeof saved === 'object' && saved !== null && 'after' in saved && 'through' in saved) {
    const { after, through } = saved;
    if (
      (through === null || isKey(through)) &&
      (after === null || (isKey(after) && through !== null && after <= through))
    ) {
      return { after, through };
    }
  }
  throw new Error('Invalid stored keyset checkpoint');
}

/** Resume a single logical job by immutable, strictly increasing safe-integer keys. */
export async function backfillByKey<T>(
  options: KeysetBackfillOptions<T>
): Promise<ExecutionResult<BackfillSummary>> {
  const window = await loadWindow(options);
  let lastKey = window.after;

  async function* rows(): AsyncGenerator<T> {
    if (window.through === null || window.after === window.through) return;
    for await (const item of options.source({ ...window })) {
      const key = options.key(item);
      if (!isKey(key) || (lastKey !== null && key <= lastKey) || key > window.through) {
        throw new RangeError(
          'Keyset source must yield increasing safe-integer keys inside the saved window'
        );
      }
      lastKey = key;
      yield item;
    }
  }

  return executeBackfill(
    {
      ...options,
      resume: false,
      startAt: 0,
      source: rows(),
      checkpointName: keysetCheckpoint,
    },
    {
      checkpoint: () => ({ through: window.through, after: lastKey }),
      initialize: async (execution) => {
        if (options.dryRun) return;
        execution.checkpoint(keysetCheckpoint, { ...window });
        await options.store.save(execution.receipt());
      },
    }
  );
}
