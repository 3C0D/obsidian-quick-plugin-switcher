/**
 * Session-only runtime overrides, keyed by the QPS instance so a reload drops them.
 * PluginInstalled.enabled remains untouched and keeps the saved next-startup state.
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
