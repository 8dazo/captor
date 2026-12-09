import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { withTimeout } from '../src/index.js';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it('clears the deadline when work succeeds', async () => {
  await expect(withTimeout(Promise.resolve(42), 60000)).resolves.toBe(42);
  expect(vi.getTimerCount()).toBe(0);
});

it('clears the deadline and preserves the original error when work fails', async () => {
  const error = new Error('work failed');
  await expect(withTimeout(Promise.reject(error), 60000)).rejects.toBe(error);
  expect(vi.getTimerCount()).toBe(0);
});

it('rejects when the deadline expires', async () => {
  const pending = new Promise<void>(() => {});
  const assertion = expect(withTimeout(pending, 50)).rejects.toThrow(
    'Operation timed out after 50ms'
  );
  await vi.advanceTimersByTimeAsync(50);
  await assertion;
  expect(vi.getTimerCount()).toBe(0);
});
