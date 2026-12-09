import { isPluginPlatformMismatch } from './platform_policy.ts';
import { ButtonComponent, DropdownComponent, Menu, Notice, Platform, setTooltip } from 'obsidian';
import type { CPModal } from './community-plugins_modal.ts';
import { formatManifestFetchFailure, getManifestResult } from './github_api.ts';
import type { QPSModal } from './main_modal.ts';
import {
	createInput,
	finishPluginBatch,
	getOfficialCommunityPluginIds,
	reOpenModal,
	capturePluginRuntimeState,
	runPluginBatchForModal,
	showPluginBatchNotice,
	conditionalEnable,
	installPluginFromRepository,
	isInstalled,
	isInstalledDevelopmentPlugin,
	restorePluginRuntimeState,
	SELF_PLUGIN_ID,
	uninstallPluginAndClearSource
} from './modal_utils.ts';
import { confirm, confirmDevelopmentPluginUninstall } from './secondary_modals.ts';
import { Filters, Groups, CommFilters, GroupsComm } from './types/variables.ts';
import { isEnabled, removeItem, withHint } from './utils.ts';
import { createClearGroupsMenuItem } from './context_menus.ts';
import { hideOnCLick, pushInlineEscapeScope } from './modal_components.ts';
import { withPluginBatchLock } from './plugin_batch.ts';
import type { PluginBatchResult } from './plugin_batch.ts';

const emptyPluginBatchResult = (): PluginBatchResult => ({
	succeeded: [],
	skipped: [],
	failed: []
});

/** Keeps each window's selection valid without touching the other window. */
export function normalizeGroupSelection(modal: QPSModal | CPModal): void {
	const { settings } = modal.plugin;
	const community = modal.modalKind === 'community';
	const key = community ? 'selectedGroupComm' : 'selectedGroup';
	const groups = community ? GroupsComm : Groups;
	const selected = settings[key];
	if (selected !== 'SelectGroup' &&
		(!Object.prototype.hasOwnProperty.call(groups, selected) ||
		 groupIsEmpty(getIndexFromSelectedGroup(selected), modal))) {
		settings[key] = 'SelectGroup';
	}
}

/** Renders the group filter dropdown, only showing non-empty groups. */
export const byGroupDropdowns = (
	modal: QPSModal | CPModal,
	contentEl: HTMLElement
): void => {
	const { plugin } = modal;
	const { settings } = plugin;

	if (modal.modalKind === 'installed' && settings.filters === Filters.byGroup) {
		getDropdownOptions(Groups, plugin.lengthAll);
	} else if (
		modal.modalKind === 'community' &&
		settings.filtersComm === CommFilters.byGroup
	) {
		// Same list as the modal itself: official catalog ids that this vault still knows.
		// Counting every key of commPlugins also counted plugins removed from the catalog.
		const officialIds = getOfficialCommunityPluginIds(settings);
		const communityCount = officialIds.filter((id) => settings.commPlugins[id]).length;
		getDropdownOptions(GroupsComm, communityCount);
	}

	function getDropdownOptions(groups: StringString, length: number): void {
		const dropdownOptions: StringString = {};
		for (const groupKey of Object.keys(groups)) {
			const groupIndex = getIndexFromSelectedGroup(groupKey);
			if (groupKey === 'SelectGroup') {
				dropdownOptions[groupKey] = groups[groupKey] + `(${length})`;
			} else if (!groupIsEmpty(groupIndex, modal)) {
				dropdownOptions[groupKey] =
					getEmojiForGroup(groupIndex).emoji + groups[groupKey];
			}
		}
		normalizeGroupSelection(modal);
		const selectionKey = modal.modalKind === 'community' ? 'selectedGroupComm' : 'selectedGroup';
		new DropdownComponent(contentEl)
			.addOptions(dropdownOptions)
			.setValue(settings[selectionKey])
			.onChange(async (value) => {
				settings[selectionKey] = value;
				await reOpenModal(modal);
			});
	}
};

export const addDelayToGroup = (
	modal: QPSModal,
	groupNumber: number,
	span: HTMLElement,
	inGroup: string[]
): void => {
	const { plugin } = modal;
	const { settings } = plugin;
	const currentValue = (settings.groups[groupNumber]?.time || 0).toString();
	const input = createInput(span, currentValue);
	if (!input) return;
	input.classList.add('qps-group-delay-input');
	input.inputMode = 'decimal';
	setTooltip(
		input,
		'Delay in seconds. 0 or empty cancels.',
		{ placement: 'top' }
	);

	let saved = false;
	let releaseEscape = (): void => {};
	const setDelay = async (): Promise<void> => {
		if (saved) return;
		const value = Number(input.value.trim());
		if (!Number.isFinite(value) || value < 0) {
			new Notice('Enter a positive delay in seconds, or 0 to cancel.', 4000);
			return;
		}
		saved = true;
		releaseEscape();
		input.onblur = null;
		input.onkeydown = null;
		settings.groups[groupNumber].time = value;
		span.textContent = `${value}`;
		try {
			await applyGroupDelay(inGroup, groupNumber, modal);
			await reOpenModal(modal);
		} catch (error: unknown) {
			console.warn('Quick Plugin Switcher could not save the group delay:', error);
			new Notice('Could not save or refresh the group delay.', 4000);
		}
	};
	const cancelEdit = (): void => {
		if (saved) return;
		saved = true;
		releaseEscape();
		input.onblur = null;
		input.onkeydown = null;
		input.replaceWith(span);
	};
	releaseEscape = pushInlineEscapeScope(modal, cancelEdit);
	input.onblur = setDelay;
	input.onkeydown = async (event): Promise<void> => {
		if (event.key === 'Enter') {
			event.preventDefault();
			await setDelay();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			cancelEdit();
		}
	};
};

/**
 * Applies the delay value to all plugins in the group:
 * disables then re-enables each enabled plugin so the delay takes effect immediately.
 */
const applyGroupDelay = async (
	inGroup: string[],
	groupNumber: number,
	modal: CPModal | QPSModal
): Promise<void> => {
	const { plugin } = modal;
	const { settings } = plugin;
	const { installed } = settings;
	const time = settings.groups[groupNumber].time;
	const delayed = time > 0;
	settings.groups[groupNumber].applied = delayed;
	const failed: string[] = [];
	for (const id of new Set(inGroup)) {
		const item = installed[id];
		if (!item) continue;
		item.time = time;
		item.delayed = delayed;
		if (!item.enabled || isPluginPlatformMismatch(item, Platform.isMobile)) continue;
		try {
			const runtimeSnapshot = capturePluginRuntimeState(
				modal.app,
				plugin,
				id,
				item.enabled
			);
			await modal.app.plugins.disablePluginAndSave(id);
			if (!delayed) await modal.app.plugins.enablePluginAndSave(id);
			item.enabled = true;
			await restorePluginRuntimeState(modal.app, plugin, id, runtimeSnapshot, {
				rethrow: true
			});
		} catch (error: unknown) {
			// A partial restart must not leave a false enabled indicator.
			item.enabled = isEnabled(modal, id);
			failed.push(item.name || id);
			console.warn(`Quick Plugin Switcher could not apply the group delay to ${id}:`, error);
		}
	}
	if (failed.length) {
		new Notice(`Could not apply the group delay to: ${failed.join(', ')}.`, 6000);
	}
};

/** Explicit touch access to group actions; never require a long press. */
export function addMobileGroupOptions(modal: QPSModal | CPModal, container: HTMLElement, groupNumber: number): void {
	if (!modal.app.isMobile) return;
	const holder = container.createSpan({ cls: 'qps-group-options' });
	new ButtonComponent(holder).setButtonText('⋮').setTooltip('Group options').onClick(async (event) => {
		event.stopPropagation();
		const circle = container.querySelector<HTMLSpanElement>('.qps-circle-title-group');
		await groupMenu(event, modal, groupNumber, circle ?? undefined);
	});
}

function addRenameGroupOption(menu: Menu, modal: QPSModal | CPModal, groupNumber: number): void {
	menu.addItem((item) => item.setTitle(modal.app.isMobile ? 'Rename group (dbl-tap name)' : 'Rename group (dbl-click name)').setIcon('pencil').onClick(() => {
		const container = modal.groups.querySelectorAll('.qps-group-span-container')[groupNumber - 1];
		const name = container?.querySelector<HTMLSpanElement>('.qps-groups-name');
		if (name) editGroupName(modal, name, groupNumber);
	}));
}

const groupMenuQPS = (
	evt: MouseEvent,
	modal: QPSModal,
	groupNumber: number,
	span?: HTMLSpanElement
): void => {
	const { plugin } = modal;
	const { settings } = plugin;
	const { installed } = settings;
	const inGroup = getPluginsInGroup(modal, groupNumber);
	const menu = new Menu();
	addRenameGroupOption(menu, modal, groupNumber);
	const delayTarget =
		span ??
		modal.groups
			?.querySelectorAll('.qps-group-span-container')
			[groupNumber - 1]?.querySelector<HTMLSpanElement>('.qps-circle-title-group') ??
		undefined;
	menu.addItem((item) =>
		item
			.setTitle(
				modal.app.isMobile
					? 'Set group delay (dbl-tap color circle)'
					: 'Set group delay (dbl-click color circle)'
			)
			.setDisabled(!delayTarget)
			.onClick(() => {
				if (delayTarget) addDelayToGroup(modal, groupNumber, delayTarget, inGroup);
			})
	);

	menu.addSeparator();
	menu.addItem((item) =>
		item
			.setTitle('Show/hide group content')
			.setDisabled(!inGroup.length && !settings.groups[groupNumber]?.hidden)
			.onClick(async () => {
				await hideOnCLick(modal, groupNumber, inGroup);
			})
	);
	menu.addSeparator();
	const hasDisabledPlugins = inGroup.some((id) => !isEnabled(modal, id));
	menu.addItem((item) =>
		item
			.setTitle('Enable all plugins in group')
			.setDisabled(!inGroup.length || !hasDisabledPlugins)
			.onClick(async () => {
				menu.hide();
				await withPluginBatchLock(plugin, async () => {
					let result = emptyPluginBatchResult();
					try {
						result = await runPluginBatchForModal(modal, inGroup, true, (id) =>
							conditionalEnable(modal, id)
						);
					} catch (error: unknown) {
						const message = error instanceof Error ? error.message : String(error);
						console.error(`Enable group ${groupNumber} failed unexpectedly:`, error);
						result.failed.push({
							id: 'batch',
							name: `Group ${groupNumber}`,
							message
						});
					} finally {
						for (const id of inGroup) {
							if (installed[id]) installed[id].groupInfo.groupWasEnabled = false;
						}
						await finishPluginBatch(modal, () => reOpenModal(modal, false, false));
					}
					showPluginBatchNotice(
						result,
						'Re-enabled',
						'All plugins enabled.',
						result.succeeded.length
					);
				});
			})
	);

	const hasEnabledPlugins = inGroup.some((id) => isEnabled(modal, id));
	menu.addItem((item) =>
		item
			.setTitle('Disable all plugins in group')
			.setDisabled(!inGroup.length || !hasEnabledPlugins)
			.onClick(async () => {
				menu.hide();
				await withPluginBatchLock(plugin, async () => {
					let result = emptyPluginBatchResult();
					try {
						result = await runPluginBatchForModal(modal, inGroup, false);
					} catch (error: unknown) {
						const message = error instanceof Error ? error.message : String(error);
						console.error(`Disable group ${groupNumber} failed unexpectedly:`, error);
						result.failed.push({
							id: 'batch',
							name: `Group ${groupNumber}`,
							message
						});
					} finally {
						for (const id of inGroup) {
							if (installed[id]) {
								installed[id].groupInfo.groupWasEnabled = result.succeeded.includes(id);
							}
						}
						await finishPluginBatch(modal, () => reOpenModal(modal, false, false));
					}
					showPluginBatchNotice(
						result,
						'Disabled',
						'All plugins disabled.',
						result.succeeded.length
					);
				});
			})
	);
	menu.addSeparator();
	createClearGroupsMenuItem(modal, menu, groupNumber);

	menu.showAtMouseEvent(evt);
};

const groupMenuCPM = async (
	evt: MouseEvent,
	modal: CPModal,
	groupNumber: number
): Promise<void> => {
	const { settings } = modal.plugin;
	const inGroup = getPluginsInGroup(modal, groupNumber);
	const hasInstallablePlugins = inGroup.some(
		(id) => id !== SELF_PLUGIN_ID && !isInstalled(modal.app, id)
	);
	const hasUninstallablePlugins = inGroup.some(
		(id) => id !== SELF_PLUGIN_ID && isInstalled(modal.app, id)
	);
	const menu = new Menu();
	addRenameGroupOption(menu, modal, groupNumber);
	menu.addItem((item) => {
		item
			.setTitle('Install & enable in group')
			.setDisabled(!hasInstallablePlugins)
			.onClick(async () => {
				if (!hasInstallablePlugins) return;
				await installAllPluginsInGroup(modal, inGroup, true);
			});
	});
	menu.addItem((item) => {
		item
			.setTitle('Install plugins in group')
			.setDisabled(!hasInstallablePlugins)
			.onClick(async () => {
				if (!hasInstallablePlugins) return;
				await installAllPluginsInGroup(modal, inGroup);
			});
	});
	menu.addItem((item) => {
		item
			.setTitle('Uninstall plugins in group')
			.setDisabled(!hasUninstallablePlugins)
			.setWarning(true)
			.onClick(async () => {
				if (!hasUninstallablePlugins) return;
				await uninstallAllPluginsInGroup(modal, groupNumber);
			});
	});
	// Available on desktop too: the installed list already offers it everywhere.
	menu.addSeparator();
	menu.addItem((item) =>
		item
			.setTitle('Show/hide group content')
			.setDisabled(!inGroup.length && !settings.groupsComm[groupNumber]?.hidden)
			.onClick(async () => {
				await hideOnCLick(modal, groupNumber, inGroup);
			})
	);

	menu.addSeparator();
	createClearGroupsMenuItem(modal, menu, groupNumber);

	menu.showAtMouseEvent(evt);
};

export const groupMenu = async (
	evt: MouseEvent,
	modal: QPSModal | CPModal,
	groupNumber: number,
	span?: HTMLSpanElement
): Promise<void> => {
	if (modal.modalKind === 'installed') {
		groupMenuQPS(evt, modal as QPSModal, groupNumber, span);
	} else {
		await groupMenuCPM(evt, modal as CPModal, groupNumber);
	}
};

export async function uninstallAllPluginsInGroup(
	modal: CPModal,
	groupNumber: number
): Promise<void> {
	const inGroup = getPluginsInGroup(modal, groupNumber);

	if (!inGroup.length) return;
	const { plugin } = modal;
	const { settings } = plugin;
	const { commPlugins } = settings;
	const skippedSelf =
		inGroup.includes(SELF_PLUGIN_ID) && isInstalled(modal.app, SELF_PLUGIN_ID);
	const installedIds = inGroup.filter(
		(id) => id !== SELF_PLUGIN_ID && isInstalled(modal.app, id)
	);
	if (!installedIds.length) {
		if (skippedSelf) {
			new Notice('Quick Plugin Switcher cannot uninstall itself from a group.', 4000);
		}
		return;
	}

	const devPlugins = installedIds
		.filter((id) => isInstalledDevelopmentPlugin(modal.app, id, settings))
		.map((id) => ({ id, name: commPlugins[id]?.name ?? id }));
	const devPluginIds = new Set(devPlugins.map((item) => item.id));
	let allowDevUninstall = true;
	if (devPlugins.length > 0) {
		allowDevUninstall = await confirmDevelopmentPluginUninstall(
			modal.app,
			devPlugins,
			{
				hasOtherPluginsInGroup: installedIds.length > devPlugins.length,
				plugin,
				settings
			}
		);
		if (plugin.isUnloading()) return;
	} else {
		const groupLabel =
			settings.groupsComm?.[groupNumber]?.name || `Group ${groupNumber}`;
		const confirmed = await confirm(
			modal.app,
			`Uninstall ${installedIds.length} plugin${installedIds.length === 1 ? '' : 's'} from ${groupLabel}?`,
			360,
			undefined,
			{ destructive: true, plugin }
		);
		if (!confirmed || plugin.isUnloading()) return;
	}

	let uninstalledAny = false;
	for (const id of installedIds) {
		if (devPluginIds.has(id) && !allowDevUninstall) continue;
		const pluginName = commPlugins[id]?.name ?? id;
		try {
			const uninstalled = await uninstallPluginAndClearSource(modal, id, {
				allowDevelopment: allowDevUninstall
			});
			if (uninstalled) {
				uninstalledAny = true;
				new Notice(`${pluginName} uninstalled`, 5000);
			}
		} catch (error: unknown) {
			const message = error instanceof Error ? error.message : String(error);
			new Notice(`Failed to uninstall ${pluginName}: ${message}`, 5000);
		}
	}
	if (skippedSelf) {
		new Notice('Quick Plugin Switcher was skipped and cannot uninstall itself.', 4000);
	}
	if (devPlugins.length > 0 && !allowDevUninstall) {
		new Notice(
			`${devPlugins.length} development plugin${devPlugins.length === 1 ? '' : 's'} skipped.`,
			4000
		);
	}
	if (uninstalledAny) {
		await reOpenModal(modal, false, false);
	}
}

export async function installAllPluginsInGroup(
	modal: QPSModal | CPModal,
	inGroup: string[],
	enable = false
): Promise<void> {
	const { plugin } = modal;
	const { settings } = plugin;
	const { commPlugins } = settings;
	let installedCount = 0;
	let enabledCount = 0;
	const installFailures: string[] = [];
	const activationFailures: string[] = [];
	for (const id of inGroup) {
		const name = commPlugins[id]?.name || id;
		let installed = false;
		try {
			if (id === SELF_PLUGIN_ID || isInstalled(modal.app, id)) continue;
			const manifestResult = await getManifestResult(modal, id);
			if (manifestResult.kind !== 'success') {
				throw new Error(formatManifestFetchFailure(manifestResult, id));
			}
			installed = await installPluginFromRepository(modal, commPlugins[id].repo, manifestResult.data, 'community');
			if (!installed) continue;
			installedCount++;
			if (enable) {
				await modal.app.plugins.enablePluginAndSave(id);
				if (!modal.app.plugins.getPlugin(id)) throw new Error('The plugin was not activated.');
				enabledCount++;
			}
		} catch (error: unknown) {
			console.warn(`Quick Plugin Switcher group ${installed ? 'activation' : 'installation'} failed for ${id}:`, error);
			(installed ? activationFailures : installFailures).push(name);
		}
	}
	const details = [
		`Installed ${installedCount} plugin(s)${enable ? `; enabled ${enabledCount}` : ''}.`,
		installFailures.length ? `Installation failed: ${installFailures.join(', ')}.` : '',
		activationFailures.length ? `Installed but could not enable: ${activationFailures.join(', ')}.` : ''
	].filter(Boolean).join(' ');
	new Notice(details, installFailures.length || activationFailures.length ? 10000 : 5000);
	await reOpenModal(modal, false, false);
}

export const getPluginsInGroup = (
	modal: QPSModal | CPModal,
	groupNumber: number
): string[] => {
	const { plugin } = modal;
	const { settings } = plugin;
	const { installed, commPlugins } = settings;
	if (modal.modalKind === 'installed')
		return Object.keys(installed).filter(
			(id) => installed[id].groupInfo.groupIndices.indexOf(groupNumber) !== -1
		);
	else {
		return Object.keys(commPlugins).filter(
			(id) => commPlugins[id].groupCommInfo.groupIndices.indexOf(groupNumber) !== -1
		);
	}
};

/**
 * Rebuilds the Groups/GroupsComm object to match the current numberOfGroups setting.
 * Clears keys above the new count, then re-populates using saved custom names or defaults.
 */
export const setGroupTitle = (
	modal: QPSModal | CPModal,
	Groups: StringString,
	numberOfGroups: number
): void => {
	const { plugin } = modal;
	const { settings } = plugin;
	const currentGroupKeys = Object.keys(Groups);

	// delete groups if new value < previous value (when moving slider in prefs)
	for (let i = 1; i < currentGroupKeys.length; i++) {
		const key = currentGroupKeys[i];
		delete Groups[key];
	}

	for (let i = 1; i <= numberOfGroups; i++) {
		if (modal.modalKind === 'community') {
			if (!settings.groupsComm[i]) {
				settings.groupsComm[i] = {
					name: '',
					hidden: false
				};
			}
			const groupKey = settings.groupsComm[i]?.name
				? settings.groupsComm[i]?.name
				: `Group${i}`;
			Groups[`Group${i}`] = `${groupKey}`;
		} else {
			if (!settings.groups[i]) {
				settings.groups[i] = {
					name: '',
					delayed: false,
					time: 0,
					applied: false,
					hidden: false
				};
			}
			const groupKey = settings.groups[i]?.name
				? settings.groups[i]?.name
				: `Group${i}`;
			Groups[`Group${i}`] = `${groupKey}`;
		}
	}
	normalizeGroupSelection(modal);
};

export function addRemoveItemGroupMenuItems(
	modal: QPSModal | CPModal,
	submenu: Menu,
	pluginItem: PluginInstalled | PluginCommInfo
): void {
	const menuGroups = modal.modalKind === 'installed' ? Groups : GroupsComm;
	Object.keys(menuGroups).forEach((groupKey) => {
		const { lengthGroup, groupIndex, groupValue } = getGroupIndexLength(
			modal,
			groupKey
		);
		const isQPS = modal.modalKind === 'installed';
		const getGroup = isQPS
			? (pluginItem as PluginInstalled).groupInfo?.groupIndices.indexOf(
					groupIndex
				) !== -1
			: (pluginItem as PluginCommInfo).groupCommInfo?.groupIndices.indexOf(
					groupIndex
				) !== -1;
		if (groupKey !== 'SelectGroup' && lengthGroup && getGroup) {
			const value = `Remove from ${groupValue}`;
			submenu.addItem((subitem) => {
				subitem.setTitle(value).onClick(async () => {
					await rmvGroupFromPlugin(modal, pluginItem, groupIndex);
				});
			});
		}
	});
}

const getGroupIndexLength = (
	modal: QPSModal | CPModal,
	groupKey: string
): { groupIndex: number; lengthGroup: number; groupValue: string } => {
	const groupIndex = getIndexFromSelectedGroup(groupKey);
	const { settings } = modal.plugin;
	const { installed, commPlugins } = settings;
	const { lengthGroup, groupValue } =
		modal.modalKind === 'installed'
			? {
					lengthGroup: Object.keys(installed).filter(
						(id) =>
							installed[id].groupInfo.groupIndices.indexOf(groupIndex) !==
							-1
					).length,
					groupValue: Groups[groupKey as keyof typeof Groups]
				}
			: {
					lengthGroup: Object.keys(commPlugins).filter(
						(id) =>
							commPlugins[id].groupCommInfo.groupIndices.indexOf(
								groupIndex
							) !== -1
					).length,
					groupValue: GroupsComm[groupKey as keyof typeof GroupsComm]
				};

	return { groupIndex, lengthGroup, groupValue };
};

export function addRemoveGroupMenuItems(
	modal: QPSModal | CPModal,
	submenu: Menu,
	groupNumber: number
): void {
	const { plugin } = modal;
	const { settings } = plugin;
	const { installed, commPlugins, groups, groupsComm } = settings;

	let groupName;
	if (modal.modalKind === 'installed') {
		groupName = groupNameFromIndex(Groups, groupNumber);
	} else {
		groupName = groupNameFromIndex(GroupsComm, groupNumber);
	}

	const { lengthGroup, groupValue } = getGroupIndexLength(modal, groupName!);
	if (groupName !== 'SelectGroup' && lengthGroup) {
		submenu.addItem((subitem) => {
			subitem.setTitle(`${groupValue}`).onClick(async () => {
				let pluginsRemoved = false;
				const isInstalled = modal.modalKind === 'installed';
				const groupSettings = isInstalled ? groups : groupsComm;
				const memberships = isInstalled
					? Object.values(installed).map((item) => item.groupInfo)
					: Object.values(commPlugins).map((item) => item.groupCommInfo);
				for (const info of memberships) {
					if (!info.groupIndices.includes(groupNumber)) continue;
					info.groupIndices = info.groupIndices.filter((index) => index !== groupNumber);
					info.hidden = info.groupIndices.some((index) => groupSettings[index]?.hidden === true);
					pluginsRemoved = true;
				}
				// Reset the empty group's flag only after all members have been processed.
				if (groupSettings[groupNumber]) groupSettings[groupNumber].hidden = false;
				normalizeGroupSelection(modal);
				await reOpenModal(modal);
				if (pluginsRemoved) {
					new Notice(`All plugins removed from ${groupValue}`, 2500);
				} else {
					new Notice(`No plugins found in ${groupValue} group`, 2500);
				}
			});
		});
	}
}

export const addToGroupSubMenu = (
	submenu: Menu,
	pluginItem: PluginInstalled | PluginCommInfo,
	modal: QPSModal | CPModal
): void => {
	const menuGroups = modal.modalKind === 'installed' ? Groups : GroupsComm;
	Object.entries(menuGroups).forEach(([key, value]) => {
		const groupIndices =
			modal.modalKind === 'installed'
				? (pluginItem as PluginInstalled).groupInfo.groupIndices
				: (pluginItem as PluginCommInfo).groupCommInfo.groupIndices;
		const groupIndex = getIndexFromSelectedGroup(key);
		if (key !== 'SelectGroup') {
			const title = withHint(`Add to ${value}`, `${groupIndex}`);
			if (
				Platform.isDesktop ||
				(Platform.isMobile && groupIndices.indexOf(groupIndex) === -1)
			) {
				submenu.addItem((item) =>
					item
						.setTitle(title)
						.setDisabled(groupIndices.indexOf(groupIndex) !== -1)
						.onClick(async () => {
							if (groupIndices.length === 6) return;
							groupIndices?.push(groupIndex);
							const { settings } = modal.plugin;
							const groupIsHidden =
								modal.modalKind === 'installed'
									? settings.groups[groupIndex]?.hidden
									: settings.groupsComm[groupIndex]?.hidden;
							if (groupIsHidden) {
								if (modal.modalKind === 'installed') {
									(pluginItem as PluginInstalled).groupInfo.hidden = true;
								} else {
								(pluginItem as PluginCommInfo).groupCommInfo.hidden = true;
								}
							}
							await reOpenModal(modal);
						})
				);
			}
		}
	});
};

export const editGroupName = (
	modal: CPModal | QPSModal,
	span: HTMLSpanElement,
	groupNumber: number
): void => {
	const { plugin } = modal;
	const { settings } = plugin;
	const currentValue =
		(modal.modalKind === 'community'
			? settings.groupsComm[groupNumber]?.name || ''
			: settings.groups[groupNumber]?.name) || '';

	const updateGroupName = (value: string): void => {
		if (modal.modalKind === 'community') {
			settings.groupsComm[groupNumber].name = value || `Group${groupNumber}`;
			span.textContent = settings.groupsComm[groupNumber].name;
		} else {
			settings.groups[groupNumber].name = value || `Group${groupNumber}`;
			span.textContent = settings.groups[groupNumber]?.name;
		}
	};

	const input = createInput(span, currentValue);
	if (!input) return;
	let finished = false;
	let releaseEscape = (): void => {};
	const handleBlurOrEnter = (): void => {
		setTimeout(async () => {
			if (finished || modal.isDblClick) return;
			finished = true;
			releaseEscape();
			const value = input.value || `Group${groupNumber}`;
			if (value === (currentValue || `Group${groupNumber}`)) {
				// Restore the original node without rebuilding the list or moving its scroll.
				input.replaceWith(span);
				return;
			}
			updateGroupName(value);
			await reOpenModal(modal, false, true, true);
		}, 100);
	};

	const cancelEdit = (): void => {
		if (finished) return;
		finished = true;
		releaseEscape();
		input.onblur = null;
		input.onkeydown = null;
		input.replaceWith(span);
	};
	releaseEscape = pushInlineEscapeScope(modal, cancelEdit);
	input.onblur = handleBlurOrEnter;
	input.onkeydown = (event): void => {
		if (event.key === 'Enter') {
			event.preventDefault();
			handleBlurOrEnter();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			cancelEdit();
		}
	};
};

export const getEmojiForGroup = (
	groupNumber: number
): { emoji: string; color: string } => {
	const emojis = ['🟡', '🔵', '🔴', '⚪️', '🟣', '🟢'];
	const colors = ['#FFD700', '#0000FF', '#FF0000', '#FFFFFF', '#800080', '#00FF00'];
	return { emoji: emojis[groupNumber - 1], color: colors[groupNumber - 1] };
};

export const createCircleItem = (indices: number[]): HTMLDivElement => {
	//move this to modal utilities
	const el = document.createElement('div');
	el.className = 'qps-item-line-group';
	el.textContent = '\u00A0';
	const len = indices.length;
	if (len === 1) {
		const { color } = getEmojiForGroup(indices[len - 1]);
		el.style.background = color;
	} else if (len === 2) {
		const { color: color1 } = getEmojiForGroup(indices[len - 2]);
		const { color: color2 } = getEmojiForGroup(indices[len - 1]);
		el.style.background = `linear-gradient(270deg, ${color1} 50%, ${color2} 50%)`;
	}
	return el;
};

export function groupIsEmpty(groupIndex: number, modal: QPSModal | CPModal): boolean {
	const { plugin } = modal;
	const { settings } = plugin;
	const { installed, commPlugins } = settings;
	if (modal.modalKind === 'installed') {
		return !Object.keys(installed).some(
			(id) => installed[id].groupInfo.groupIndices.indexOf(groupIndex) !== -1
		);
	} else {
		return !Object.keys(commPlugins).some(
			(id) => commPlugins[id].groupCommInfo.groupIndices.indexOf(groupIndex) !== -1
		);
	}
}

/** Returns the group name key (e.g. "Group1") for a given numeric index, or null if not found. */
export function groupNameFromIndex(groups: StringString, index: number): string | null {
	for (const key of Object.keys(groups)) {
		if (key.endsWith(index.toString())) {
			return key;
		}
	}
	return null;
}

/** Extracts the numeric group index from a key like "Group3" → 3, or 0 for "SelectGroup". */
export function getIndexFromSelectedGroup(str: string): number {
	if (str === 'SelectGroup') return 0;
	else return parseInt(str.slice(-1));
}

// removing groups ---------------
/** Removes one group from a plugin, recomputes its hidden flag, and refreshes the modal. */
export async function rmvGroupFromPlugin(
	modal: QPSModal | CPModal,
	pluginItem: PluginInstalled | PluginCommInfo,
	groupIndex: number
): Promise<void> {
	const isInstalled = modal.modalKind === 'installed';
	const info = isInstalled
		? (pluginItem as PluginInstalled).groupInfo
		: (pluginItem as PluginCommInfo).groupCommInfo;
	if (info) {
		removeItem(info.groupIndices, groupIndex);
		const groupSettings = isInstalled
			? modal.plugin.settings.groups
			: modal.plugin.settings.groupsComm;
		info.hidden = info.groupIndices.some(
			(index) => groupSettings[index]?.hidden === true
		);
	}
	normalizeGroupSelection(modal);
	await reOpenModal(modal);
}

/** Detects which plugin (installed or community) by checking for 'repo' field. */
export async function rmvAllGroupsFromPlugin(
	modal: QPSModal | CPModal,
	pluginItem: PluginInstalled | PluginCommInfo
): Promise<void> {
	if ('repo' in pluginItem) {
		pluginItem.groupCommInfo.groupIndices = [];
		pluginItem.groupCommInfo.hidden = false;
	} else {
		pluginItem.groupInfo.groupIndices = [];
		pluginItem.groupInfo.hidden = false;
	}
	normalizeGroupSelection(modal);
	await reOpenModal(modal);
}

/** Reads the group number from the span next to the circle icon (used on dblclick of icon). */
export function groupNbFromEmoticon(el: HTMLElement): number {
	const groupNameEl = el.nextElementSibling;
	return parseInt(groupNameEl?.querySelector('span')?.textContent ?? '');
}

/** Reads the group number from the first character of the group name span text. */
export function groupNbFromGrpName(groupName: string | undefined): number {
	return parseInt(groupName?.slice(0, 1) ?? '0');
}

/**
 * Handles numeric group-assignment hotkeys (1..numberOfGroups).
 * Returns true if the key press was consumed as a group shortcut.
 */
export async function tryAddGroupHotkey(
	keyPressed: string,
	groupIndices: number[],
	numberOfGroups: number,
	isSelfPlugin: boolean,
	addToGroup: (groupIndex: number) => Promise<void>
): Promise<boolean> {
	const key = parseInt(keyPressed);
	if (key > 0 && key <= numberOfGroups && !isSelfPlugin) {
		// UI renders up to 6 group circles; keep keyboard assignment aligned.
		if (groupIndices.length === 6) return true;
		if (groupIndices.indexOf(key) === -1) {
			groupIndices.push(key);
			await addToGroup(key);
		}
		return true;
	}
	return false;
}

/** Shows a context menu to remove all or a single group from a plugin item. */
export function showRemoveGroupsMenu(
	modal: QPSModal | CPModal,
	groupIndices: number[],
	removeAll: () => Promise<void>,
	removeOne: (groupIndex: number) => Promise<void>
): void {
	const menu = new Menu();
	menu.addItem((item) => item.setTitle('Remove item group(s)').setDisabled(true));
	menu.addSeparator();
	menu.addItem((item) => item.setTitle('All').onClick(removeAll));
	for (const groupIndex of groupIndices) {
		const { emoji } = getEmojiForGroup(groupIndex);
		menu.addItem((item) =>
			item
				.setTitle(`${emoji} group ${groupIndex}`)
				.onClick(() => removeOne(groupIndex))
		);
	}
	menu.showAtPosition(modal.mousePosition);
}
