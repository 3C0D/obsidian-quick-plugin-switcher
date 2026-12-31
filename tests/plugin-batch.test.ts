import assert from 'node:assert/strict';
import {
  runPluginBatch,
  runPluginRestoreBatch,
  withPluginBatchLock,
  type PluginBatchOptions
} from '../src/plugin_batch.ts';

const originalConsoleError = console.error;
const errors: unknown[][] = [];
console.error = (...args: unknown[]): void => {
  errors.push(args);
};

try {
  const disableState: Record<string, boolean> = { broken: true, healthy: true };
  const storedDisableState: Record<string, boolean> = {};
  const disableOrder: string[] = [];
  const disableResult = await runPluginBatch({
    ids: ['broken', 'healthy'],
    desiredEnabled: false,
    disable: async (id) => {
      disableOrder.push(`start:${id}`);
      await Promise.resolve();
      if (id === 'broken') {
        disableOrder.push(`failed:${id}`);
        throw new Error('onunload failed');
      }
      disableState[id] = false;
      disableOrder.push(`done:${id}`);
    },
    enable: async (id) => {
      disableState[id] = true;
    },
    isEnabled: (id) => disableState[id],
    getName: (id) => (id === 'broken' ? 'Broken Plugin' : 'Healthy Plugin'),
    setEnabled: (id, enabled) => {
      storedDisableState[id] = enabled;
    }
  });
  assert.deepEqual(disableResult.succeeded, ['healthy']);
  assert.deepEqual(disableResult.failed, [
    { id: 'broken', name: 'Broken Plugin', message: 'onunload failed' }
  ]);
  assert.equal(disableState.healthy, false, 'a failure must not stop later disables');
  assert.deepEqual(storedDisableState, { broken: true, healthy: false });
  assert.deepEqual(disableOrder, [
    'start:broken',
    'failed:broken',
    'start:healthy',
    'done:healthy'
  ]);

  const enableState: Record<string, boolean> = { broken: false, healthy: false };
  const restoreIds = ['broken', 'healthy'];
  const restoreResult = await runPluginRestoreBatch(
    {
      ids: restoreIds,
      desiredEnabled: true,
      disable: async (id) => {
        enableState[id] = false;
      },
      enable: async (id) => {
        if (id === 'broken') throw new Error('onload failed');
        enableState[id] = true;
      },
      isEnabled: (id) => enableState[id],
      getName: (id) => (id === 'broken' ? 'Broken Plugin' : 'Healthy Plugin')
    },
    () => {
      restoreIds.length = 0;
    }
  );
  assert.deepEqual(restoreResult.succeeded, ['healthy']);
  assert.deepEqual(restoreResult.failed, [
    { id: 'broken', name: 'Broken Plugin', message: 'onload failed' }
  ]);
  assert.equal(enableState.healthy, true, 'a failure must not stop later enables');
  assert.deepEqual(restoreIds, [], 'restore state must clear even when a plugin fails');

  const unloadState: Record<string, boolean> = { plugin: true };
  const unloadResult = await runPluginBatch({
    ids: ['plugin'],
    desiredEnabled: false,
    disable: async (id) => {
      unloadState[id] = false;
      throw new Error('onunload reported an error after disabling');
    },
    enable: async (id) => {
      unloadState[id] = true;
    },
    isEnabled: (id) => unloadState[id]
  });
  assert.deepEqual(unloadResult.succeeded, ['plugin']);
  assert.deepEqual(unloadResult.failed, []);

  const successfulState: Record<string, boolean> = { first: true, second: true };
  const successfulResult = await runPluginBatch({
    ids: ['first', 'second'],
    desiredEnabled: false,
    disable: async (id) => {
      successfulState[id] = false;
    },
    enable: async (id) => {
      successfulState[id] = true;
    },
    isEnabled: (id) => successfulState[id]
  });
  assert.deepEqual(successfulResult.succeeded, ['first', 'second']);
  assert.deepEqual(successfulResult.failed, []);

  const alreadyEnabled: Record<string, boolean> = { plugin: true };
  let enableCalls = 0;
  const deduplicatedOptions: PluginBatchOptions = {
    ids: ['plugin', 'plugin'],
    desiredEnabled: true,
    disable: async () => undefined,
    enable: async () => {
      enableCalls++;
    },
    isEnabled: (id) => alreadyEnabled[id]
  };
  const deduplicatedResult = await runPluginBatch(deduplicatedOptions);
  assert.equal(enableCalls, 0, 'already-enabled plugins must not be enabled again');
  assert.deepEqual(deduplicatedResult.skipped, ['plugin']);
  assert.ok(errors.some((entry) => String(entry[0]).includes('broken')));
  const owner = {};
  let releaseFirstOperation!: () => void;
  const lockOrder: string[] = [];
  const firstLockResult = withPluginBatchLock(owner, async () => {
    lockOrder.push('first:start');
    await new Promise<void>((resolve) => {
      releaseFirstOperation = resolve;
    });
    lockOrder.push('first:end');
  });
  assert.deepEqual(lockOrder, ['first:start']);
  const secondLockResult = await withPluginBatchLock(owner, async () => {
    lockOrder.push('second');
  });
  assert.equal(secondLockResult, false, 'overlapping bulk operations must be ignored');
  releaseFirstOperation();
  assert.equal(await firstLockResult, true);
  assert.deepEqual(lockOrder, ['first:start', 'first:end']);

  let lockReleasedAfterFailure = false;
  await assert.rejects(
    withPluginBatchLock(owner, async () => {
      throw new Error('unexpected batch failure');
    })
  );
  assert.equal(
    await withPluginBatchLock(owner, async () => {
      lockReleasedAfterFailure = true;
    }),
    true
  );
  assert.equal(lockReleasedAfterFailure, true);
} finally {
  console.error = originalConsoleError;
}

console.log('Plugin batch tests passed.');
