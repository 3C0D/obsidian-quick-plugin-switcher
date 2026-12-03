import { Menu, type MenuItem, Notice, Platform } from 'obsidian';
import type { CPModal } from './community-plugins_modal.ts';
import { deletePluginNote, handleNote } from './community_notes.ts';
import {
	addRemoveGroupMenuItems,
	addRemoveItemGroupMenuItems,
	addToGroupSubMenu,
	groupMenu,
	groupNbFromGrpName,
	rmvAllGroupsFromPlugin
} from './groups.ts';
import type { QPSModal } from './main_modal.ts';
import {
	findMatchingItem,
	getHkeyCondition,
	installCommunityPlugin,
	openCommunityPage,
	openDelayEditor,
	openGitHubRepo
} from './modal_components.ts';
import {
	clearTemporarySwitch,
	delayedReEnable,
	getElementFromMousePosition,
	isCommunityPluginCatalogLoaded,
	isDevelopmentPlugin,
	isInstalled,
	isUnofficialPlugin,
	openDirectoryInFileManager,
	openPluginSettings,
	reOpenModal,
	SELF_PLUGIN_ID,
	showHotkeysFor,
	temporarySwitchPlugin,
	uninstallPluginAndClearSource
} from './modal_utils.ts';
import {
	addCommandToPlugin,
	getCommandPaletteName,
	removeCommandFromPlugin,
	setPluginCommandifiedState
} from './plugin_commands.ts';
import { updatePlugin, updateUnofficialPlugin } from './plugin_updates.ts';
import {
	confirm,
	confirmDevelopmentPluginUninstall,
	ConfigureGitHubRepoModal,
	DescriptionModal,
	PluginCommandAddedModal,
	ReadMeModal
} from './secondary_modals.ts';
import {
	getEffectivePluginEnabled,
	getTemporarySwitchState
} from './temporary_switch.ts';
import { translation } from './translate.ts';
import { TargetPlatform } from './types/variables.ts';
import { getSelectedContent, withHint } from './utils.ts';

/** Submenu items for info, github, settings and hotkeys — shared between desktop context menu and mobile. */
const pluginFeatureSubmenu = async (
	evt: MouseEvent | TouchEvent,
	submenu: Menu,
	pluginItem: PluginInstalled,
	modal: QPSModal
): Promise<void> => {
	// Community page / update entries depend on the catalog: no-op once it is in memory.
	await modal.plugin.ensureCatalog();
	const { settings } = modal.plugin;
	const { installed } = settings;
	const id = pluginItem.id;
	submenu.addItem((item) =>
		item
			.setTitle(withHint('Quick info', 'ctrl'))
			.setIcon('text')
			.onClick(() => {
				new DescriptionModal(
					modal.plugin.app,
					modal.plugin,
					installed[id]
				).open();
			})
	);

	submenu.addItem((item) =>
		item
			.setTitle(withHint('Community page', 'i'))
			.setIcon('globe')
			.setDisabled(!Object.hasOwn(settings.commPlugins, id))
			.onClick(() => openCommunityPage(id))
	);

	submenu.addItem((item) =>
		item
			.setTitle(withHint('Plugin GitHub', 'g'))
			.setIcon('github')
			.onClick(async () => {
				await openGitHubRepo(evt, modal, installed[id]);
			})
	);

	const hasSettingsTab = modal.app.setting.openTabById(id);
	submenu.addItem((item) =>
		item
			.setTitle(withHint('Plugin settings', 's'))
			.setIcon('settings')
			.setDisabled(!hasSettingsTab)
			.onClick(async () => {
				await openPluginSettings(modal, pluginItem);
			})
	);

	// helped by hotkey-helper code, even if it is extremly simplified
	const condition = await getHkeyCondition(modal, pluginItem);
	submenu.addItem((item) =>
		item
			.setTitle(withHint('Modify hotkeys', 'h'))
			.setIcon('plus-circle')
			.setDisabled(!condition)
			.onClick(async () => {
				await showHotkeysFor(modal, pluginItem);
			})
	);
};


export async function handleContextMenu(
	evt: MouseEvent,
	modal: QPSModal | CPModal
): Promise<void> {
	const elementFromPoint = getElementFromMousePosition(modal);
	let targetBlock;

	const targetGroup = elementFromPoint?.closest('.qps-groups-name') as HTMLElement;

	const groupName = targetGroup?.textContent;
	const groupNumber = groupNbFromGrpName(groupName as string);

	if (targetGroup) {
		await groupMenu(evt, modal, groupNumber, targetGroup);
		return;
	}

	if (modal.modalKind === 'installed') {
		targetBlock = elementFromPoint?.closest('.qps-item-line') as HTMLElement;
	} else {
		targetBlock = elementFromPoint?.closest('.qps-comm-block') as HTMLElement;
	}

	if (targetBlock) {
		const matchingItem = findMatchingItem(modal, targetBlock);
		if (matchingItem) {
			if (modal.modalKind === 'installed') {
				if (!modal.app.isMobile) {
					await contextMenuQPS(evt, modal, matchingItem as PluginInstalled);
				}
			} else {
				contextMenuCPM(evt, modal, matchingItem as PluginCommInfo);
			}
		}
	}
}

export function contextMenuCPM(
	evt: MouseEvent | TouchEvent,
	modal: CPModal,
	matchingItem: PluginCommInfo
): void {
	evt.preventDefault();
	const menu = new Menu();
	const id = matchingItem.id;
	const selectedContent = getSelectedContent();
	if (selectedContent) {
		menu.addItem((item) =>
			item.setTitle('Copy').onClick(async () => {
				await navigator.clipboard.writeText(selectedContent);
			})
		);
		menu.addItem((item) =>
			item.setTitle(withHint('Translate', 't')).onClick(async () => {
				await translation(modal.app, selectedContent);
			})
		);
		menu.addSeparator();
	}

		menu.addItem((item) =>
			item
				.setTitle(withHint('Community page', 'i'))
				.setIcon('globe')
			.onClick(() => openCommunityPage(id))
	);
	menu.addItem((item) =>
		item
			.setTitle(withHint('Plugin GitHub', 'g'))
			.setIcon('github')
			.onClick(async () => {
				await openGitHubRepo(evt, modal, matchingItem);
			})
	);
	menu.addItem((item) =>
		item
			.setTitle(
				Platform.isDesktop
					? withHint('Readme', 'ctrl / dbl-click')
					: 'Readme (dbl touch)'
			)
			.setIcon('book-open')
			.onClick(() => {
				new ReadMeModal(modal.app, modal, matchingItem).open();
			})
	);
	menu.addItem((item) =>
		item
			.setTitle(withHint('Plugin notes', 'n'))
			.setIcon('sticky-note')
			.onClick(async () => {
				await handleNote(evt, modal, matchingItem);
			})
	);
	menu.addItem((item) =>
		item
			.setTitle('Delete note')
			.setIcon('trash-2')
			.setDisabled(!matchingItem.hasNote)
			.onClick(async () => {
				await deletePluginNote(modal, matchingItem);
			})
	);

	menu.addSeparator();
	for (const enable of [true, false]) {
		menu.addItem((item) => {
			item
				.setTitle(enable ? 'Install & enable plugin' : 'Install plugin')
				.setDisabled(isInstalled(modal.app, id) || id === 'quick-plugin-switcher')
				.setIcon(enable ? 'power' : 'log-in')
				.onClick(async () => {
					const installed = await installCommunityPlugin(
						modal,
						matchingItem,
						enable
					);
					if (installed) await reOpenModal(modal, false, false);
				});
		});
	}

	menu.addSeparator();
	if (modal.app.isMobile) {
		addToGroupSubMenu(menu, matchingItem, modal);
		menu.addSeparator();
		addRemoveItemGroupMenuItems(modal, menu, matchingItem);
		menu.addItem((item) =>
			item
				.setTitle('Remove all groups')
				.setIcon('user-minus')
				.setDisabled(matchingItem.groupCommInfo.groupIndices.length === 0)
				.onClick(async () => {
					await rmvAllGroupsFromPlugin(modal, matchingItem);
				})
		);
	} else {
		menu.addItem((item) => {
			item.setTitle(
				withHint(
					'Add to group',
					`1-${modal.plugin.settings.numberOfGroupsComm}`
				)
			).setIcon('user');
			const submenu = (item as MenuItem).setSubmenu() as Menu;
			addToGroupSubMenu(submenu, matchingItem, modal);
		});
		menu.addItem((item) => {
			item
				.setTitle(withHint('Remove from group', '0'))
				.setIcon('user-minus')
				.setDisabled(matchingItem.groupCommInfo.groupIndices.length === 0);
			const submenu = (item as MenuItem).setSubmenu() as Menu;
			submenu.addItem((subitem) =>
				subitem
					.setTitle('All groups')
					.setDisabled(matchingItem.groupCommInfo.groupIndices.length === 0)
					.onClick(async () => {
						await rmvAllGroupsFromPlugin(modal, matchingItem);
					})
			);
			submenu.addSeparator();
			addRemoveItemGroupMenuItems(modal, submenu, matchingItem);
		});
	}

	menu.addSeparator();
	menu.addItem((item) => {
		item
			.setTitle('Uninstall plugin')
			.setDisabled(!isInstalled(modal.app, id) || id === 'quick-plugin-switcher')
			.setIcon('log-out')
			.setWarning(true)
			.onClick(async () => {
				try {
					const confirmed = await confirmDevelopmentPluginUninstall(
						modal.app,
						[{ id, name: matchingItem.name }],
						{ settings: modal.plugin.settings }
					);
					if (!confirmed) return;
					const uninstalled = await uninstallPluginAndClearSource(modal, id, {
						allowDevelopment: true
					});
					if (!uninstalled) return;
					new Notice(`${matchingItem.name} uninstalled`, 2500);
					await reOpenModal(modal, false, false);
				} catch (error: unknown) {
					const message =
						error instanceof Error ? error.message : String(error);
					new Notice(
						`Failed to uninstall ${matchingItem.name}: ${message}`,
						3500
					);
				}
			});
	});

	if (evt instanceof MouseEvent) {
		menu.showAtMouseEvent(evt);
	} else {
		const touch = evt.changedTouches[0];
		menu.showAtPosition(
			touch
				? { x: touch.clientX, y: touch.clientY }
				: modal.mousePosition
		);
	}
}

export async function contextMenuQPS(
	evt: MouseEvent | TouchEvent,
	modal: QPSModal,
	matchingItem: PluginInstalled
): Promise<void> {
	const { plugin } = modal;
	// Official / unofficial detection and the community entries need the catalog.
	await plugin.ensureCatalog();
	const menu = new Menu();

	if (!modal.app.isMobile) {
		menu.addItem(async (item) => {
			item.setTitle('Plugin features').setIcon('package-plus');
			const submenu = (item as MenuItem).setSubmenu() as Menu;
			await pluginFeatureSubmenu(evt, submenu, matchingItem, modal);
		});
	} else {
		await pluginFeatureSubmenu(evt, menu, matchingItem, modal);
	}
	if (!modal.app.isMobile) {
		menu.addItem((item) =>
			item
				.setTitle(withHint('Plugin folder', 'f'))
				.setIcon('folder-open')
				.onClick(async () => {
					await openDirectoryInFileManager(modal, matchingItem);
				})
		);
	}

	menu.addSeparator();
	menu.addItem((item) => {
		if (Platform.isDesktop) {
			const text =
				matchingItem.target !== undefined
					? `Run on ${TargetPlatform[matchingItem.target as unknown as keyof typeof TargetPlatform]}`
					: 'Run on Both';
			item.setTitle(text);
		}
		const submenu = Platform.isMobile
			? menu
			: ((item as MenuItem).setSubmenu() as Menu);
		// Get only the string keys
		Object.keys(TargetPlatform)
			.filter((key) => isNaN(Number(key)))
			.forEach((key) => {
				let text = key;
				if (Platform.isMobile) {
					text = `Run on ${key}`;
				}
				submenu.addItem((sub) => {
					sub.setTitle(text).onClick(async () => {
						const target = TargetPlatform[key as keyof typeof TargetPlatform];
						if (
							matchingItem.isDesktopOnly &&
							target === TargetPlatform.Mobile
						) {
							new Notice('Plugin is only for desktop', 2500);
							return;
						}
						// set target
						matchingItem.target = target;
						if (matchingItem.commandified) {
							await removeCommandFromPlugin(modal, matchingItem);
							await addCommandToPlugin(modal, matchingItem);
						}
						if (matchingItem.enabled) {
							if (
								(target === TargetPlatform.Mobile &&
									Platform.isDesktop) ||
								(target === TargetPlatform.Desktop && Platform.isMobile)
							) {
								await modal.app.plugins.disablePluginAndSave(
									matchingItem.id
								);
							} else if (
								((target === TargetPlatform.Mobile &&
									Platform.isMobile) ||
									(target === TargetPlatform.Desktop &&
										Platform.isDesktop)) &&
								!matchingItem.delayed
							) {
								await delayedReEnable(modal, matchingItem.id);
							} else if (
								target === TargetPlatform.Both &&
								!matchingItem.delayed
							) {
								await modal.app.plugins.enablePluginAndSave(
									matchingItem.id
								);
							}
						}
						await reOpenModal(modal);
					});
				});
			});
	});

	if (isInstalled(modal.app, matchingItem.id)) {
		menu.addSeparator();
		const temporaryState = getTemporarySwitchState(plugin, matchingItem.id);
		const temporaryDisabled =
			matchingItem.id === SELF_PLUGIN_ID ||
			plugin.isPlatformMismatch(matchingItem) ||
			(matchingItem.isDesktopOnly === true && Platform.isMobile);
		const addTemporarySwitchItems = (targetMenu: Menu): void => {
			const desiredEnabled = !getEffectivePluginEnabled(plugin, matchingItem);
			targetMenu.addItem((item) => {
				item
					.setTitle(desiredEnabled ? 'Enable temporarily' : 'Disable temporarily')
					.setIcon(desiredEnabled ? 'power' : 'power-off')
					.setDisabled(temporaryDisabled)
					.onClick(async () => {
						await temporarySwitchPlugin(modal, matchingItem, desiredEnabled);
					});
			});
			if (temporaryState !== undefined) {
				targetMenu.addItem((item) => {
					item
						.setTitle('Clear temporary state')
						.setIcon('reset')
						.onClick(async () => {
							await clearTemporarySwitch(modal, matchingItem);
						});
				});
			}
		};

		if (modal.app.isMobile) {
			menu.addItem((item) => {
				item.setTitle('Temporary Switch').setIcon('clock').setDisabled(true);
			});
			addTemporarySwitchItems(menu);
		} else {
			menu.addItem((item) => {
				item
					.setTitle('Temporary Switch')
					.setIcon('clock')
					.setDisabled(temporaryDisabled);
				const submenu = (item as MenuItem).setSubmenu() as Menu;
				addTemporarySwitchItems(submenu);
			});
		}

		const delayTitle = matchingItem.delayed ? 'Edit delay' : 'Set delay';
		const delayDisabled = matchingItem.id === 'quick-plugin-switcher';
		menu.addItem((item) =>
			item
				.setTitle(withHint(delayTitle, 'dbl-click'))
				.setIcon('timer')
				.setDisabled(delayDisabled)
				.onClick(() => {
					const pluginNameInput = Array.from(
						modal.items.querySelectorAll<HTMLInputElement>(
							'.qps-item-line input[readonly]'
						)
					).find(
						(input) =>
							input.closest('.qps-item-line')?.getAttribute('data-plugin-id') ===
							matchingItem.id
					);
					if (pluginNameInput) {
						window.setTimeout(
							() => openDelayEditor(modal, pluginNameInput, matchingItem),
							0
						);
					}
				})
		);
		if (matchingItem.delayed) {
			menu.addItem((item) =>
				item
					.setTitle('Remove delay')
					.setDisabled(delayDisabled)
					.onClick(async () => {
						await modal.removeDelay(matchingItem.id);
					})
			);
		}

		const isDevPlugin = isDevelopmentPlugin(modal.app, matchingItem, plugin.settings);
		const catalogLoaded = isCommunityPluginCatalogLoaded(plugin.settings);
		const isUnofficial =
			catalogLoaded && isUnofficialPlugin(modal.app, matchingItem, plugin.settings);

		menu.addItem((item) => {
			const disabled = isDevPlugin || !catalogLoaded;
			const { commPlugins } = plugin.settings;
			item.setTitle('Update plugin')
				.setDisabled(disabled)
				.setIcon('rocket')
				.onClick(async () => {
					if (isUnofficial) {
						await updateUnofficialPlugin(modal, matchingItem, true);
					} else {
						await updatePlugin(modal, matchingItem, commPlugins);
					}
				});
		});

		if (matchingItem.toUpdate && catalogLoaded) {
			menu.addItem((item) => {
				item.setTitle('Cancel pending update')
					.setIcon('cross')
					.onClick(async () => {
						const currentItem = plugin.settings.installed[matchingItem.id];
						if (currentItem) currentItem.toUpdate = false;
						matchingItem.toUpdate = false;
						await reOpenModal(modal);
						new Notice(`Pending update canceled for ${matchingItem.name}.`, 2500);
					});
			});
		}

		if (isUnofficial && !isDevPlugin) {
			const hasConfiguredRepo = Boolean(
				plugin.settings.unofficialPluginRepos[matchingItem.id]
			);
			menu.addItem((item) => {
				item.setTitle(
					hasConfiguredRepo ? 'Edit GitHub repository' : 'Set GitHub repository'
				)
					.setIcon('github')
					.onClick(() => {
						new ConfigureGitHubRepoModal(
							modal.app,
							plugin,
							matchingItem,
							async () => {
								await reOpenModal(modal);
							}
						).open();
					});
			});
		}

		if (Platform.isDesktop) {
			const text = matchingItem.commandified
				? 'Remove switch command from Command Palette'
				: 'Add switch command to Command Palette';
			const disabled =
				(Platform.isDesktop && matchingItem.target === TargetPlatform.Mobile) ||
				(Platform.isMobile && matchingItem.target === TargetPlatform.Desktop);
			menu.addItem((item) => {
				item.setTitle(text)
					.setIcon('arrow-right-left')
					.setDisabled(disabled)
					.onClick(async () => {
						const addingCommand = !matchingItem.commandified;
						try {
							await setPluginCommandifiedState(
								plugin,
								matchingItem,
								addingCommand
							);
						} catch (error: unknown) {
							const message =
								error instanceof Error ? error.message : String(error);
							new Notice(`Failed to update plugin command: ${message}`, 5000);
							return;
						}
						if (addingCommand) {
							new PluginCommandAddedModal(
								modal.app,
								getCommandPaletteName(plugin, matchingItem)
							).open();
						}
					});
			});
		}
	}

	if (matchingItem.id !== 'quick-plugin-switcher') {
		menu.addSeparator();
		if (!modal.app.isMobile) {
			menu.addItem((item) => {
				item
					.setTitle(
						withHint('Add to group', `1-${plugin.settings.numberOfGroups}`)
					)
					.setIcon('user');
				const submenu = (item as MenuItem).setSubmenu() as Menu;
				addToGroupSubMenu(submenu, matchingItem, modal);
			});
		} else {
			addToGroupSubMenu(menu, matchingItem, modal);
		}

		if (!modal.app.isMobile) {
			menu.addItem((item) => {
				item
					.setTitle(withHint('Remove from group', '0'))
					.setIcon('user-minus')
					.setDisabled(matchingItem.groupInfo.groupIndices.length === 0);
				const submenu = (item as MenuItem).setSubmenu() as Menu;
				submenu.addItem((subitem) => {
					subitem
						.setTitle('All groups')
						.setDisabled(matchingItem.groupInfo.groupIndices.length === 0)
						.onClick(async () => {
							// matchingItem.groupInfo.groupIndices;
							await rmvAllGroupsFromPlugin(modal, matchingItem);
						});
				});
				addRemoveItemGroupMenuItems(modal, submenu, matchingItem);
			});
		} else {
			menu.addSeparator();
			addRemoveItemGroupMenuItems(modal, menu, matchingItem);
			menu.addItem((item) => {
				item
					.setTitle('Remove all groups')
					.setDisabled(matchingItem.groupInfo.groupIndices.length === 0)
					.onClick(async () => {
						// matchingItem.groupInfo.groupIndices;
						await rmvAllGroupsFromPlugin(modal, matchingItem);
					});
			});
		}
	}

	if (isInstalled(modal.app, matchingItem.id)) {
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle('Uninstall plugin')
				.setDisabled(matchingItem.id === 'quick-plugin-switcher')
				.setIcon('log-out')
				.setWarning(true)
				.onClick(async () => {
					try {
						const confirmed = await confirmDevelopmentPluginUninstall(
							modal.app,
							[{ id: matchingItem.id, name: matchingItem.name }],
							{ settings: plugin.settings }
						);
						if (!confirmed) return;
						const uninstalled = await uninstallPluginAndClearSource(
							modal,
							matchingItem.id,
							{ allowDevelopment: true }
						);
						if (!uninstalled) return;
						new Notice(`${matchingItem.name} uninstalled`, 2500);
						await reOpenModal(modal);
					} catch (error: unknown) {
						const message =
							error instanceof Error ? error.message : String(error);
						new Notice(
							`Failed to uninstall ${matchingItem.name}: ${message}`,
							3500
						);
					}
				})
		);
	}

	if (evt instanceof MouseEvent) {
		menu.showAtMouseEvent(evt);
	} else {
		menu.showAtPosition(modal.mousePosition);
	}
}


export const createClearGroupsMenuItem = (
	modal: QPSModal | CPModal,
	menu: Menu,
	groupNumber: number
): void => {
	if (!modal.app.isMobile) {
		menu.addItem((item) => {
			item.setTitle('Clear group(s)').setIcon('user-minus');

			const submenu = (item as MenuItem).setSubmenu() as Menu;
			addRemoveGroupMenuItems(modal, submenu, groupNumber);
			submenu.addSeparator();
			clearAllGroups(submenu, modal);
		});
	} else {
		menu.addItem((item) => {
			item.setTitle('Clear group(s)').setIcon('user-minus');
		});
		addRemoveGroupMenuItems(modal, menu, groupNumber);
		clearAllGroups(menu, modal);
	}
};

export function clearAllGroups(submenu: Menu, modal: CPModal | QPSModal): void {
	const { plugin } = modal;
	const { settings } = plugin;
	const { installed, commPlugins, groups, groupsComm } = settings;
	submenu.addItem((subitem) => {
		subitem.setTitle('All groups').onClick(async () => {
			const confirmReset = await confirm(
				modal.app,
				'Detach all groups from all plugins?',
				300
			);
			if (confirmReset) {
				if (modal.modalKind === 'installed') {
					// Object.keys() ensures we only iterate over the object's own properties, not inherited ones
					for (const id of Object.keys(installed)) {
						installed[id].groupInfo.hidden = false;
						installed[id].groupInfo.groupIndices = [];
					}
					for (const group of Object.keys(groups))
						groups[group as unknown as number].hidden = false;
					await reOpenModal(modal);
					new Notice(`All groups empty`, 2500);
				} else {
					for (const group of Object.keys(groupsComm))
						groupsComm[group as unknown as number].hidden = false;
					for (const id of Object.keys(commPlugins)) {
						commPlugins[id].groupCommInfo.hidden = false;
						commPlugins[id].groupCommInfo.groupIndices = [];
					}
					await reOpenModal(modal);
					new Notice(`All groups empty`, 2500);
				}
			} else {
				new Notice('Operation cancelled', 2500);
			}
		});
	});
}

