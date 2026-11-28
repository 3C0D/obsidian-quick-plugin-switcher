export interface PluginBatchFailure {
  id: string;
  name: string;
  message: string;
}

export interface PluginBatchResult {
  /** Plugins whose state reached the requested target after an attempted action. */
  succeeded: string[];
  /** Plugins that were already in the requested state and were not touched. */
  skipped: string[];
  failed: PluginBatchFailure[];
}

export interface PluginBatchOptions {
  ids: readonly string[];
  desiredEnabled: boolean;
  disable: (id: string) => Promise<void> | void;
  enable: (id: string) => Promise<void> | void;
  isEnabled: (id: string) => boolean;
  getName?: (id: string) => string | undefined;
  setEnabled?: (id: string, enabled: boolean) => void;
}

const activeBatchOwners = new WeakSet<object>();

/** Prevents overlapping bulk operations from competing over the same plugin state. */
export async function withPluginBatchLock(
  owner: object,
  operation: () => Promise<void>
): Promise<boolean> {
  if (activeBatchOwners.has(owner)) return false;
  activeBatchOwners.add(owner);
  try {
    await operation();
    return true;
  } finally {
    activeBatchOwners.delete(owner);
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

/** Runs plugin operations sequentially and classifies results by their live state. */
export async function runPluginBatch({
  ids,
  desiredEnabled,
  disable,
  enable,
  isEnabled,
  getName,
  setEnabled
}: PluginBatchOptions): Promise<PluginBatchResult> {
  const result: PluginBatchResult = { succeeded: [], skipped: [], failed: [] };
  const action = desiredEnabled ? enable : disable;
  const seen = new Set<string>();

  const getPluginName = (id: string): string => {
    try {
      return getName?.(id)?.trim() || id;
    } catch (error) {
      console.error(`Could not read the name for plugin ${id}:`, error);
      return id;
    }
  };
  const updateEnabledState = (id: string, enabled: boolean): void => {
    try {
      setEnabled?.(id, enabled);
    } catch (error) {
      console.error(`Could not update the stored enabled state for plugin ${id}:`, error);
    }
  };

  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const name = getPluginName(id);

    let enabledBefore: boolean;
    try {
      enabledBefore = isEnabled(id);
    } catch (error) {
      const message = `Could not read live state before the operation: ${errorMessage(error)}`;
      console.error(`Plugin batch could not inspect ${name} (${id}):`, error);
      result.failed.push({ id, name, message });
      continue;
    }
    updateEnabledState(id, enabledBefore);
    if (enabledBefore === desiredEnabled) {
      result.skipped.push(id);
      continue;
    }

    let actionThrew = false;
    let actionError: unknown;
    try {
      await action(id);
    } catch (error) {
      actionThrew = true;
      actionError = error;
      console.error(
        `Plugin batch ${desiredEnabled ? 'enable' : 'disable'} failed for ${name} (${id}):`,
        error
      );
    }

    let enabledAfter: boolean;
    try {
      enabledAfter = isEnabled(id);
    } catch (error) {
      const message = `Could not read live state after the operation: ${errorMessage(error)}`;
      console.error(`Plugin batch could not verify ${name} (${id}):`, error);
      result.failed.push({ id, name, message });
      continue;
    }
    updateEnabledState(id, enabledAfter);

    if (enabledAfter === desiredEnabled) {
      result.succeeded.push(id);
      continue;
    }

    const message = actionThrew
      ? errorMessage(actionError)
      : `Plugin remained ${enabledAfter ? 'enabled' : 'disabled'} after the operation.`;
    if (!actionThrew) {
      console.error(
        `Plugin batch did not reach its target state for ${name} (${id}): ${message}`
      );
    }
    result.failed.push({ id, name, message });
  }

  return result;
}

/** Clears a bulk-restore marker even if the batch itself encounters an unexpected error. */
export async function runPluginRestoreBatch(
  options: PluginBatchOptions,
  clearRestoreState: () => void
): Promise<PluginBatchResult> {
  try {
    return await runPluginBatch(options);
  } finally {
    clearRestoreState();
  }
}
