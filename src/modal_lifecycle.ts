import { Modal } from 'obsidian';
import type { App } from 'obsidian';

interface Owner {
	app: App;
	isUnloading(): boolean;
	register(cleanup: () => void): void;
}
const owners = new WeakMap<App, { owner: Owner; modals: Set<{ close(): void }> }>();

/** Register once per plugin load; secondary windows share its lifetime. */
export function registerSecondaryModals(owner: Owner): void {
	const state = { owner, modals: new Set<{ close(): void }>() };
	owners.set(owner.app, state);
	owner.register(() => {
		if (owners.get(owner.app) === state) owners.delete(owner.app);
		for (const modal of [...state.modals]) {
			try { modal.close(); } catch (error) { console.warn('Could not close QPS secondary window:', error); }
		}
		state.modals.clear();
	});
}

/** Keep the captured owner, so an old async continuation cannot attach to a new load. */
export class ManagedModal extends Modal {
	private readonly lifetime = owners.get(this.app);
	protected get ownerUnloaded(): boolean {
		return !!this.lifetime && (this.lifetime.owner.isUnloading() || owners.get(this.app) !== this.lifetime);
	}
	open(): void {
		if (this.ownerUnloaded) return;
		this.lifetime?.modals.add(this);
		super.open();
	}
	close(): void {
		try { super.close(); }
		finally { this.lifetime?.modals.delete(this); }
	}
}
