/**
 * Session-only runtime states, keyed by the QPS instance so an app/plugin reload drops them.
 * A temporary state is always the opposite of the persisted next-startup state.
 */
const temporaryStates = new WeakMap<object, Map<string, boolean>>();

export function getTemporarySwitchState(
	owner: object,
	pluginId: string
): boolean | undefined {
	return temporaryStates.get(owner)?.get(pluginId);
}

export function setTemporarySwitchState(
	owner: object,
	pluginId: string,
	enabled: boolean
): void {
	let ownerStates = temporaryStates.get(owner);
	if (!ownerStates) {
		ownerStates = new Map<string, boolean>();
		temporaryStates.set(owner, ownerStates);
	}
	ownerStates.set(pluginId, enabled);
}

export function clearTemporarySwitchState(owner: object, pluginId: string): void {
	const ownerStates = temporaryStates.get(owner);
	if (!ownerStates) return;
	ownerStates.delete(pluginId);
	if (ownerStates.size === 0) temporaryStates.delete(owner);
}

/** Returns the state to display and use for runtime-oriented filters and sorting. */
export function getEffectivePluginEnabled(
	owner: object,
	pluginItem: PluginInstalled
): boolean {
	return getTemporarySwitchState(owner, pluginItem.id) ?? pluginItem.enabled;
}

export interface TemporarySwitchOperations {
	enableAndSave: () => Promise<void> | void;
	disableAndSave: () => Promise<void> | void;
	enable: () => Promise<void> | void;
	disable: () => Promise<void> | void;
}

/**
 * Makes the requested runtime state temporary by saving the opposite startup state first.
 * There is deliberately no current-state shortcut: both commands force their full cycle.
 */
export async function runTemporarySwitch(
	desiredEnabled: boolean,
	operations: TemporarySwitchOperations
): Promise<void> {
	if (desiredEnabled) {
		await operations.disableAndSave();
		await operations.enable();
	} else {
		await operations.enableAndSave();
		await operations.disable();
	}
}
