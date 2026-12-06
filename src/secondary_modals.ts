import { isPluginManifest, normalizeGitHubRepository } from './plugin_repository.ts';
import { readmeFailureMessage } from './readme_loader.ts';
import type { App, TextComponent } from 'obsidian';
import {
	ButtonComponent,
	Component,
	MarkdownRenderer,
	Menu,
	Modal,
	Notice,
	Platform,
	Scope,
	Setting
} from 'obsidian';
import type QuickPluginSwitcher from './main.ts';
import { PluginSuggest, RepositorySuggest } from './suggester.ts';
import { normalizeRepositoryHistory, rememberRepository } from './repository_history.ts';
import type { CPModal } from './community-plugins_modal.ts';
import { handleNote } from './community_notes.ts';
import {
	fetchGitHubBinary,
	fetchGitHubJson,
	formatGitHubRequestFailure,
	formatPluginReleaseFailure,
	getLatestPluginReleaseForRepository,
	getPluginReleaseZipAsset,
	getReadMe,
	isGitHubReleaseAssetUrl,
	verifyGitHubRepositoryForPlugin
} from './github_api.ts';
import {
	getPluginFolderPath,
	isDevelopmentPluginFolderOnDisk,
	isInstalled,
	isInstalledDevelopmentPlugin,
	installPluginFromRepository,
	modifyGitHubLinks,
	openPluginSettings,
	reOpenModal,
	SELF_PLUGIN_ID,
	showHotkeysFor,
	uninstallPluginAndClearSource,
	type ZipModeSettings
} from './modal_utils.ts';
import { getSelectedContent, isEnabled } from './utils.ts';
import {
	extractPluginReleaseArchive,
	MAX_RELEASE_ZIP_SIZE,
	preparePluginReleaseArchive,
	removePluginFolderAfterFailedZipInstall
} from './plugin_zip.ts';
import {
	getCommandPaletteName,
	setPluginCommandifiedState
} from './plugin_commands.ts';
import {
	getHkeyCondition,
	installCommunityPlugin,
	openGitHubRepo
} from './modal_components.ts';
import { translation } from './translate.ts';
import { TargetPlatform } from './types/variables.ts';

/** Restores a previous optional value in a settings record, or removes the key if it was absent. */
function restoreRecordEntry<T>(
	record: Record<string, T> | undefined,
	key: string,
	previous: T | undefined
): void {
	if (!record) return;
	if (previous === undefined) {
		delete record[key];
		return;
	}
	record[key] = previous;
}

/** Modal showing a short description of an installed plugin (name, version, author, description). */
export class DescriptionModal extends Modal {
	constructor(
		app: App,
		public plugin: QuickPluginSwitcher,
		public pluginItem: PluginInstalled
	) {
		super(app);
		this.plugin = plugin;
		this.pluginItem = pluginItem;
	}

	onOpen(): void {
		if (!this.plugin.trackModal(this)) return;
		const { contentEl, pluginItem } = this;
		contentEl.empty();
		contentEl
			.createEl('p', {
				text: pluginItem.name + ' - v' + pluginItem.version
			})
			.createEl('p', {
				text:
					'author: ' +
					pluginItem.author +
					', url: ' +
					(pluginItem.authorUrl ? '' : 'null')
			})
			.createEl('a', {
				text: pluginItem.authorUrl,
				href: pluginItem.authorUrl
			});

		// fallback to manifest description if plugin not yet in commPlugins
		const desc =
			this.plugin.settings.commPlugins[pluginItem.id]?.description ??
			pluginItem.description;
		contentEl.createEl('p', { text: desc });
	}

	onClose(): void {
		this.plugin.untrackModal(this);
		const { contentEl } = this;
		contentEl.empty();
	}
}

/** Confirms a switch command was added and explains where to use or remove it. */
export class PluginCommandAddedModal extends Modal {
	constructor(
		app: App,
		public commandName: string,
		public plugin: QuickPluginSwitcher
	) {
		super(app);
	}

	onOpen(): void {
		if (!this.plugin.trackModal(this)) return;
		this.setTitle('Plugin switch command added');
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl('p', {
			text: 'This command enables or disables the plugin from Obsidian’s Command Palette.'
		});
		contentEl.createEl('p', {
			text: 'When used, the switch applies only for the current session: the plugin’s saved state is unchanged, the toggle in QPS turns red, and at the next restart the plugin returns to its normal saved state.'
		});
		contentEl.createEl('p', { text: 'Search for this command in the Command Palette:' });
		contentEl.createEl('p').createEl('code', { text: this.commandName });
		contentEl.createEl('p', {
			text: 'Remove it later from Quick Plugin Switcher → More actions (⋮) → Manage Command Palette switch commands, or directly from this plugin’s context menu.'
		});
		new Setting(contentEl).addButton((button) =>
			button
				.setButtonText('OK')
				.setCta()
				.onClick(() => this.close())
		);
	}

	onClose(): void {
		this.plugin.untrackModal(this);
		this.contentEl.empty();
	}
}

/** Adds or removes installed-plugin toggle commands from Obsidian's command palette. */
export class PluginCommandsModal extends Modal {
	private selectedPluginId = '';

	constructor(
		app: App,
		public plugin: QuickPluginSwitcher
	) {
		super(app);
	}

	onOpen(): void {
		if (!this.plugin.trackModal(this)) return;
		this.setTitle('Plugin switch commands');
		this.renderCommands();
	}

	private renderCommands(): void {
		const { contentEl } = this;
		contentEl.empty();
		const installedPlugins = Object.values(this.plugin.settings.installed).sort(
			(a, b) => a.name.localeCompare(b.name)
		);
		this.selectedPluginId = '';

		contentEl.createEl('p', {
			text: 'A switch command lets you enable or disable an installed plugin directly from Obsidian’s Command Palette.'
		});
		contentEl.createEl('p', {
			text: 'It is a temporary switch for the current session only: the plugin’s saved state does not change, the toggle in QPS turns red, and at the next restart the plugin is back to its normal saved state.'
		});
		contentEl.createEl('p', {
			text: 'Choose any installed plugin below and press +. You can also add or remove its switch command from that plugin’s context menu in the main Quick Plugin Switcher window.'
		});

		const selectedPlugin = (): PluginInstalled | undefined =>
			installedPlugins.find((pluginItem) => pluginItem.id === this.selectedPluginId);
		const targetMismatch = (pluginItem: PluginInstalled | undefined): boolean =>
			Boolean(
				pluginItem &&
				((Platform.isDesktop && pluginItem.target === TargetPlatform.Mobile) ||
					(Platform.isMobile && pluginItem.target === TargetPlatform.Desktop))
			);
		const canAddSelectedPlugin = (): boolean => {
			const pluginItem = selectedPlugin();
			return Boolean(
				Platform.isDesktop &&
				pluginItem &&
				!pluginItem.commandified &&
				!targetMismatch(pluginItem)
			);
		};

		let addButton: ButtonComponent | undefined;
		const updateAddButton = (): void => {
			const currentPlugin = selectedPlugin();
			addButton?.setDisabled(!canAddSelectedPlugin());
			addButton?.setTooltip(
				!Platform.isDesktop
					? 'Adding switch commands is available on desktop.'
					: currentPlugin?.commandified
						? 'This plugin already has a switch command.'
						: targetMismatch(currentPlugin)
							? 'This plugin is targeted to a different platform.'
							: 'Add this plugin’s switch command to Obsidian’s Command Palette.'
			);
		};
		const formatPluginLabel = (pluginItem: PluginInstalled): string =>
			`${pluginItem.name} (${pluginItem.id})`;

		const addSetting = new Setting(contentEl)
			.setName('Add a switch command')
			.setDesc('The command appears in the palette as “Quick Plugin Switcher: ⇔ switch [plugin name]”. It only switches the plugin for the current session — the saved state is restored at the next restart.');
		addSetting.addButton((button) => {
			addButton = button
				.setIcon('plus')
				.setTooltip('Add this plugin’s switch command to Obsidian’s Command Palette')
				.setDisabled(true)
				.onClick(async () => {
					const pluginItem = selectedPlugin();
					if (!pluginItem || !canAddSelectedPlugin()) return;
					try {
						await setPluginCommandifiedState(this.plugin, pluginItem, true);
						new Notice(
							`${getCommandPaletteName(this.plugin, pluginItem)} added to Obsidian’s Command Palette.`,
							3500
						);
					} catch (error: unknown) {
						const message = error instanceof Error ? error.message : String(error);
						new Notice(`Failed to add plugin switch command: ${message}`, 5000);
					}
					this.renderCommands();
				});
		});
		addSetting.addText((text) => {
			text
				.setPlaceholder(
					installedPlugins.length
						? 'Search plugin by name or id...'
						: 'No installed plugins'
				)
				.setValue('')
				.setDisabled(installedPlugins.length === 0)
				.onChange((value) => {
					const needle = value.trim().toLocaleLowerCase();
					const exactMatch = installedPlugins.find(
						(pluginItem) =>
							formatPluginLabel(pluginItem).toLocaleLowerCase() === needle ||
							pluginItem.id.toLocaleLowerCase() === needle ||
							pluginItem.name.toLocaleLowerCase() === needle
					);
					this.selectedPluginId = exactMatch?.id ?? '';
					updateAddButton();
				});

			if (installedPlugins.length) {
				new PluginSuggest(
					this.app,
					text.inputEl,
					installedPlugins.filter((pluginItem) => !pluginItem.commandified),
					(pluginItem) => {
						this.selectedPluginId = pluginItem.id;
						updateAddButton();
					}
				);
			}

			// Enter adds the currently selected plugin's switch command.
			text.inputEl.addEventListener('keydown', (event: KeyboardEvent) => {
				if (event.key === 'Enter' && canAddSelectedPlugin()) {
					event.preventDefault();
					addButton?.buttonEl.click();
				}
			});
		});
		updateAddButton();

		if (!Platform.isDesktop) {
			contentEl.createEl('p', {
				text: 'Adding switch commands is available on desktop. Existing commands can still be removed here.'
			});
		}

		contentEl.createEl('h3', { text: 'Commands in the Command Palette' });
		const commandifiedPlugins = installedPlugins.filter(
			(pluginItem) => pluginItem.commandified
		);
		if (!commandifiedPlugins.length) {
			contentEl.createEl('p', {
				text: 'No switch commands have been added yet. Use + above or the plugin’s context menu in the main window.'
			});
			return;
		}

		for (const pluginItem of commandifiedPlugins) {
			const commandName = getCommandPaletteName(this.plugin, pluginItem);
			new Setting(contentEl)
				.setName(pluginItem.name)
				.setDesc(`${commandName} — enables or disables this plugin.`)
				.addExtraButton((button) =>
					button
						.setIcon('trash')
						.setTooltip('Remove switch command from Obsidian’s Command Palette')
						.onClick(async () => {
							try {
								await setPluginCommandifiedState(
									this.plugin,
									pluginItem,
									false
								);
							} catch (error: unknown) {
								const message =
									error instanceof Error ? error.message : String(error);
								new Notice(`Failed to remove plugin switch command: ${message}`, 5000);
							} finally {
								this.renderCommands();
							}
						})
				);
		}
	}

	onClose(): void {
		this.plugin.untrackModal(this);
		this.contentEl.empty();
	}
}

/** Installs a plugin from a public GitHub repository that is not in the community catalog. */
export class AddGitHubPluginModal extends Modal {
	private repositorySuggesters: RepositorySuggest[] = [];
	constructor(
		app: App,
		public plugin: QuickPluginSwitcher,
		public onInstalled?: () => Promise<void>
	) {
		super(app);
	}

	onOpen(): void {
		if (!this.plugin.trackModal(this)) return;
		this.setTitle('Install unofficial plugin from GitHub');
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl('p', {
			text: 'Install a plugin from a public GitHub repository, even if it is not listed in Obsidian Community Plugins. QPS will keep the repository for update checks.'
		});
		contentEl.createEl('p', {
			text: 'Enter a repository URL, or provide the GitHub publisher and repository name.'
		});

		let repositoryAddress = '';
		let publisher = '';
		let pluginName = '';
		let useReleaseZip = false;
		let urlInput: TextComponent;
		let ownerInput: TextComponent;
		let nameInput: TextComponent;
		const fillRepository = (repository: string): void => {
			[publisher, pluginName] = repository.split('/');
			repositoryAddress = `https://github.com/${repository}`;
			urlInput.setValue(repositoryAddress);
			ownerInput.setValue(publisher);
			nameInput.setValue(pluginName);
		};
		const clearAddress = (): void => {
			repositoryAddress = '';
			urlInput.setValue('');
		};

		new Setting(contentEl)
			.setName('Repository URL')
			.setDesc('For example: https://github.com/publisher/plugin')
			.addText((text) => {
				urlInput = text;
				text.setPlaceholder('https://github.com/owner/repository or owner/repository');
				text.onChange((value) => {
					repositoryAddress = value;
					const repository = normalizeGitHubRepository(value);
					if (repository) fillRepository(repository);
				});
			});

		contentEl.createEl('p', { text: 'Or enter these separately:' });
		new Setting(contentEl)
			.setName('Publisher / GitHub owner')
			.addText((text) => {
				ownerInput = text;
				text.setPlaceholder('GitHub username or organization');
				text.onChange((value) => { publisher = value; clearAddress(); });
			});
		new Setting(contentEl)
			.setName('Plugin name / repository')
			.setDesc('Use the repository name from GitHub.')
			.addText((text) => {
				nameInput = text;
				text.setPlaceholder('repository-name');
				text.onChange((value) => { pluginName = value; clearAddress(); });
			});

		const history = (): ReturnType<typeof normalizeRepositoryHistory> => normalizeRepositoryHistory(this.plugin.settings.repositoryHistory);
		this.repositorySuggesters.push(
			new RepositorySuggest(this.app, urlInput!.inputEl, history,
				(entry) => fillRepository(entry.repository)),
			new RepositorySuggest(this.app, ownerInput!.inputEl, history, (entry) => {
				publisher = entry.repository.split('/')[0];
				ownerInput.setValue(publisher);
				clearAddress();
			}, 'owner'),
			new RepositorySuggest(this.app, nameInput!.inputEl, history, (entry) => {
				pluginName = entry.repository.split('/')[1];
				nameInput.setValue(pluginName);
				clearAddress();
			}, 'name')
		);
		new Setting(contentEl).setName('Recent repositories')
			.setDesc('Successful installs and linked repositories are remembered on this vault.')
			.addButton((button) => button.setButtonText('Clear history').onClick(async () => {
				const previous = this.plugin.settings.repositoryHistory;
				this.plugin.settings.repositoryHistory = [];
				try {
					await this.plugin.saveSettings();
					new Notice('Repository history cleared.', 2500);
				} catch (error: unknown) {
					this.plugin.settings.repositoryHistory = previous;
					console.warn('Could not clear repository history:', error);
					new Notice('Could not clear repository history. Please try again.', 5000);
				}
			}));

		contentEl.createEl('p', {
			text: 'Only install plugins from sources you trust.'
		});
		new Setting(contentEl)
			.setName('Advanced mode: install the release ZIP')
			.setDesc(
				'Downloads the latest release ZIP, checks for the matching plugin manifest, and extracts the files into the plugin folder. Future updates will also use the ZIP; the separate release manifest remains the version source.'
			)
			.addToggle((toggle) =>
				toggle.setValue(false).onChange((value) => (useReleaseZip = value))
			);
		contentEl.createEl('p', {
				text: 'This mode is reserved for users who know what they are doing. It can execute additional code and overwrite plugin files; use it only with releases you trust.',
				cls: 'qps-advanced-install-warning'
			});
		new Setting(contentEl).addButton((button) => {
			button
				.setButtonText('Install plugin')
				.setCta()
				.onClick(async () => {
					button.setDisabled(true).setButtonText('Installing…');
					try {
						await this.installFromRepository(
							repositoryAddress,
							publisher,
							pluginName,
							useReleaseZip
						);
					} catch (error: unknown) {
						console.warn('Unexpected error while installing the plugin:', error);
						new Notice('Installation failed. Please try again.', 5000);
					} finally {
						button.setDisabled(false).setButtonText('Install plugin');
					}
				});
		});
	}

	private async installFromRepository(
		repositoryAddress: string,
		publisher: string,
		pluginName: string,
		useReleaseZip: boolean
	): Promise<void> {
		const repository = normalizeGitHubRepository(
			repositoryAddress.trim() || `${publisher.trim()}/${pluginName.trim()}`
		);
		if (!repository) {
			new Notice('Enter a GitHub repository URL, or both a publisher and repository name.', 4000);
			return;
		}

		const manifestResult = await fetchGitHubJson(
			`https://raw.githubusercontent.com/${repository}/HEAD/manifest.json`
		);
		if (this.plugin.isUnloading()) return;
		if (manifestResult.kind !== 'success') {
			new Notice(
				formatGitHubRequestFailure(
					manifestResult,
					`Could not fetch the manifest from ${repository}.`
				),
				5000
			);
			return;
		}

		const branchManifest = manifestResult.data;
		if (!isPluginManifest(branchManifest)) {
			new Notice(`No valid Obsidian manifest.json found in ${repository}.`, 5000);
			return;
		}

		// If the plugin is already installed, link its unofficial GitHub repository for updates.
		let replacingInstalled = false;
		const installedManifest = this.app.plugins.manifests[branchManifest.id];
		if (installedManifest) {
			if (
				isInstalledDevelopmentPlugin(
					this.app,
					branchManifest.id,
					this.plugin.settings
				)
			) {
				new Notice(
					`${branchManifest.name} is a local development plugin; GitHub repository and release ZIP settings were not saved.`,
					5000
				);
				return;
			}
			const officialRepo = this.plugin.settings.commPlugins[branchManifest.id]?.repo;
			const normalizedOfficialRepo = officialRepo
				? normalizeGitHubRepository(officialRepo)
				: null;
			if (normalizedOfficialRepo === repository) {
				new Notice(`${branchManifest.name} is already installed.`, 3500);
				return;
			}
			const installedAuthor = (installedManifest.author ?? '').trim().toLowerCase();
			const incomingAuthor = (branchManifest.author ?? '').trim().toLowerCase();
			if (installedAuthor !== incomingAuthor) {
				const replace = await confirm(
					this.app,
					`Already installed with a different author (${installedManifest.author || 'unknown'} → ${branchManifest.author || 'unknown'}). Overwrite it?`,
					380,
					undefined,
					{ destructive: true, plugin: this.plugin }
				);
				if (this.plugin.isUnloading()) return;
				if (!replace) {
					new Notice(
						`Installation cancelled. Change the plugin ID in manifest.json since "${branchManifest.id}" is already used by another author.`,
						5500
					);
					return;
				}
				// User confirmed replacement: fall through to download and install the new repository.
				replacingInstalled = true;
			} else {
				const id = branchManifest.id;
				const previousRepo = this.plugin.settings.unofficialPluginRepos[id];
				const previousZipMode = this.plugin.settings.unofficialPluginZipMode?.[id];
				this.plugin.settings.unofficialPluginRepos[id] = repository;
				this.plugin.settings.unofficialPluginZipMode ??= {};
				if (useReleaseZip) {
					this.plugin.settings.unofficialPluginZipMode[id] = true;
				} else {
					delete this.plugin.settings.unofficialPluginZipMode[id];
				}
				try {
					await this.plugin.saveSettings();
				} catch (error: unknown) {
					restoreRecordEntry(this.plugin.settings.unofficialPluginRepos, id, previousRepo);
					restoreRecordEntry(this.plugin.settings.unofficialPluginZipMode, id, previousZipMode);
					console.warn('Could not link the GitHub repository:', error);
					new Notice('Could not save the repository settings. Please try again.', 5000);
					return;
				}
				await this.rememberSuccessfulRepository(repository, branchManifest);
				this.close();
				try {
					if (!this.plugin.isUnloading()) await this.onInstalled?.();
				} catch (error: unknown) {
					console.error('Failed to refresh the installed-plugins window:', error);
				}
				new Notice(
					`${branchManifest.name} is already installed. Linked GitHub repository ${repository} for updates.`,
					4500
				);
				return;
			}
		}

		// Prevent duplicate display names with another already-installed plugin (different ID).
		const incomingName = branchManifest.name.trim().toLowerCase();
		const nameCollision = Object.values(this.app.plugins.manifests).find(
			(other) =>
				other.id !== branchManifest.id &&
				other.name.trim().toLowerCase() === incomingName
		);
		if (nameCollision) {
			const otherAuthor = nameCollision.author || 'unknown';
			console.warn(
				`Quick Plugin Switcher: existing plugin with same name "${nameCollision.name}" (id: "${nameCollision.id}", author: "${otherAuthor}"). Change the unofficial plugin's name in manifest.json.`
			);
			new Notice(
				`Name already used by another plugin (${otherAuthor}). Change the plugin name in manifest.json (see console).`,
				5000
			);
			return;
		}

		if (isDevelopmentPluginFolderOnDisk(this.app, branchManifest.id)) {
			new Notice(
				`Cannot install ${branchManifest.name}: a local development folder already exists on disk for ${branchManifest.id}.`,
				5000
			);
			return;
		}

		let manifest = branchManifest;
		let releaseTag: string | undefined;
		let archiveFiles: ReturnType<typeof preparePluginReleaseArchive> | undefined;
		if (useReleaseZip) {
			const releaseResult = await getLatestPluginReleaseForRepository(
				repository,
				branchManifest.id
			);
			if (releaseResult.kind !== 'success') {
				new Notice(formatPluginReleaseFailure(releaseResult, branchManifest.id), 5000);
				return;
			}

			const release = releaseResult.data;
			const zipAsset = getPluginReleaseZipAsset(release);
			if (!zipAsset) {
				new Notice(
					`No unambiguous .zip asset was found in the latest release of ${repository}.`,
					5000
				);
				return;
			}
			if (!isGitHubReleaseAssetUrl(zipAsset.browserDownloadUrl)) {
				new Notice('The release ZIP URL is not a trusted GitHub download URL.', 5000);
				return;
			}
			if (zipAsset.size !== undefined && zipAsset.size > MAX_RELEASE_ZIP_SIZE) {
				new Notice('The release ZIP exceeds the 100 MB safety limit.', 5000);
				return;
			}

			const zipResult = await fetchGitHubBinary(zipAsset.browserDownloadUrl);
			if (zipResult.kind !== 'success') {
				new Notice(
					formatGitHubRequestFailure(zipResult, `Could not download ${zipAsset.name}.`),
					5000
				);
				return;
			}
			try {
				archiveFiles = preparePluginReleaseArchive(zipResult.data, release.manifest);
			} catch (error: unknown) {
				const message = error instanceof Error ? error.message : String(error);
				new Notice(`Could not use ${zipAsset.name}: ${message}`, 5000);
				return;
			}
			manifest = release.manifest;
			releaseTag = release.tagName;
		}

		if (this.plugin.isUnloading()) return;
		const targetPluginFolder = getPluginFolderPath(this.app, manifest.id);
		const pluginFolderExistedBeforeInstall = targetPluginFolder
			? await this.app.vault.adapter.exists(targetPluginFolder)
			: true;

		const archiveFilesToInstall = archiveFiles;
		const installer = archiveFilesToInstall
			? async () => {
					await extractPluginReleaseArchive(this.app, manifest, archiveFilesToInstall);
					await this.app.plugins.loadManifests();
				}
			: undefined;

		try {
			if (this.plugin.isUnloading()) return;
			const installed = await installPluginFromRepository(
				{ app: this.app, plugin: this.plugin },
				repository,
				manifest,
				'unofficial',
				{ releaseTag, useReleaseZip, installer, allowReplace: replacingInstalled }
			);
			if (!installed) {
				new Notice(`${manifest.name} is already installed.`, 3500);
				return;
			}
		} catch (error: unknown) {
			if (useReleaseZip) {
				try {
					if (this.app.plugins.manifests[manifest.id]) {
						if (!pluginFolderExistedBeforeInstall) {
							await uninstallPluginAndClearSource(
								{ app: this.app, plugin: this.plugin },
								manifest.id,
								{ allowDevelopment: true }
							);
						}
					} else {
						await removePluginFolderAfterFailedZipInstall(
							this.app,
							manifest,
							pluginFolderExistedBeforeInstall
						);
					}
				} catch (rollbackError: unknown) {
					console.error('Could not roll back the failed ZIP installation:', rollbackError);
				}
			}
			const message = error instanceof Error ? error.message : String(error);
			new Notice(`Failed to install ${manifest.name}: ${message}`, 5000);
			return;
		}

		if (this.plugin.isUnloading()) return;
		await this.rememberSuccessfulRepository(repository, manifest);
		this.close();
		try {
			if (!this.plugin.isUnloading()) await this.onInstalled?.();
		} catch (error: unknown) {
			console.error('Failed to refresh the installed-plugins window:', error);
		}
		new Notice(
			useReleaseZip
				? `${manifest.name} installed from the GitHub release ZIP.`
				: `${manifest.name} installed from GitHub.`,
			3500
		);
	}

	private async rememberSuccessfulRepository(repository: string, manifest: { id: string; name: string }): Promise<void> {
		if (this.plugin.isUnloading()) return;
		const previousHistory = this.plugin.settings.repositoryHistory;
		this.plugin.settings.repositoryHistory = rememberRepository(this.plugin.settings.repositoryHistory,
			{ repository, id: manifest.id, name: manifest.name });
		try {
			await this.plugin.saveSettings();
		} catch (error: unknown) {
			this.plugin.settings.repositoryHistory = previousHistory;
			console.warn('Could not save repository history:', error);
			new Notice('Plugin operation succeeded, but repository history could not be saved.', 5000);
		}
	}

	onClose(): void {
		this.plugin.untrackModal(this);
		for (const suggester of this.repositorySuggesters) suggester.close();
		this.repositorySuggesters = [];
		this.contentEl.empty();
	}
}

/** Configures or clears the GitHub repository used for an installed unofficial plugin. */
export class ConfigureGitHubRepoModal extends Modal {
	constructor(
		app: App,
		public plugin: QuickPluginSwitcher,
		public pluginItem: PluginInstalled,
		public onUpdated?: () => Promise<void>
	) {
		super(app);
	}

	onOpen(): void {
		if (!this.plugin.trackModal(this)) return;
		this.setTitle('Configure GitHub repository');
		const { contentEl } = this;
		contentEl.empty();

		const { pluginItem } = this;
		const existingRepo = this.plugin.settings.unofficialPluginRepos[pluginItem.id] ?? '';
		let repositoryInput = existingRepo;
		let useReleaseZip =
			this.plugin.settings.unofficialPluginZipMode?.[pluginItem.id] === true;

		contentEl.createEl('p', {
			text: `Configure the public GitHub repository used to check and install updates for ${pluginItem.name} (${pluginItem.id}).`
		});

		const manifest = this.app.plugins.manifests[pluginItem.id] ?? pluginItem;
		const repoDesc = manifest.authorUrl
			? `Example: https://github.com/owner/repository (manifest authorUrl: ${manifest.authorUrl})`
			: 'Example: https://github.com/owner/repository or owner/repository';

		new Setting(contentEl)
			.setName('Repository URL')
			.setDesc(repoDesc)
			.addText((text) => {
				text.setPlaceholder('https://github.com/owner/repository')
					.setValue(existingRepo)
					.onChange((value) => {
						repositoryInput = value;
					});
			});

		new Setting(contentEl)
			.setName('Advanced mode: update via release ZIP')
			.setDesc(
				'Downloads and extracts the latest release ZIP archive instead of standard release files. Only enable for releases you trust.'
			)
			.addToggle((toggle) => {
				toggle.setValue(useReleaseZip).onChange((value) => {
					useReleaseZip = value;
				});
			});

		const actionSetting = new Setting(contentEl);
		if (existingRepo) {
			actionSetting.addButton((button) => {
				button
					.setButtonText('Clear')
					.setWarning()
					.onClick(async () => {
						const id = pluginItem.id;
						const previousRepo = this.plugin.settings.unofficialPluginRepos[id];
						const previousZipMode = this.plugin.settings.unofficialPluginZipMode?.[id];
						const previousToUpdate = pluginItem.toUpdate;
						delete this.plugin.settings.unofficialPluginRepos[id];
						if (this.plugin.settings.unofficialPluginZipMode) {
							delete this.plugin.settings.unofficialPluginZipMode[id];
						}
						pluginItem.toUpdate = false;
						try {
							await this.plugin.saveSettings();
						} catch (error: unknown) {
							restoreRecordEntry(this.plugin.settings.unofficialPluginRepos, id, previousRepo);
							restoreRecordEntry(this.plugin.settings.unofficialPluginZipMode, id, previousZipMode);
							pluginItem.toUpdate = previousToUpdate;
							console.warn('Could not clear the GitHub repository:', error);
							new Notice('Could not clear the GitHub repository. Please try again.', 5000);
							return;
						}
						this.close();
						try {
							if (!this.plugin.isUnloading()) await this.onUpdated?.();
						} catch (error: unknown) {
							console.error('Failed to refresh the installed-plugins window:', error);
						}
						new Notice(
							`Removed configured GitHub repository for ${pluginItem.name}.`,
							3500
						);
					});
			});
		}

		actionSetting.addButton((button) => {
			button
				.setButtonText('Save & verify')
				.setCta()
				.onClick(async () => {
					button.setDisabled(true).setButtonText('Verifying…');
					try {
						const verification = await verifyGitHubRepositoryForPlugin(
							repositoryInput,
							pluginItem.id
						);
						if (this.plugin.isUnloading()) return;
						if (verification.kind === 'wrong-plugin') {
							new Notice(
								`That repository belongs to ${verification.foundName} (${verification.foundId}), not ${pluginItem.id}.`,
								5000
							);
							return;
						}
						if (verification.kind !== 'success') {
							new Notice(verification.message, 5000);
							return;
						}

						const id = pluginItem.id;
						const previousRepo = this.plugin.settings.unofficialPluginRepos[id];
						const previousZipMode = this.plugin.settings.unofficialPluginZipMode?.[id];
						this.plugin.settings.unofficialPluginRepos[id] =
							verification.repository;
						this.plugin.settings.unofficialPluginZipMode ??= {};
						if (useReleaseZip) {
							this.plugin.settings.unofficialPluginZipMode[id] = true;
						} else {
							delete this.plugin.settings.unofficialPluginZipMode[id];
						}
						try {
							await this.plugin.saveSettings();
						} catch (error: unknown) {
							restoreRecordEntry(this.plugin.settings.unofficialPluginRepos, id, previousRepo);
							restoreRecordEntry(this.plugin.settings.unofficialPluginZipMode, id, previousZipMode);
							console.warn('Could not save the GitHub repository:', error);
							new Notice('Could not save the repository settings. Please try again.', 5000);
							return;
						}
						this.close();
						try {
							if (!this.plugin.isUnloading()) await this.onUpdated?.();
						} catch (error: unknown) {
							console.error('Failed to refresh the installed-plugins window:', error);
						}
						new Notice(
							`Saved GitHub repository ${verification.repository} for ${pluginItem.name}.`,
							3500
						);
					} finally {
						button.setDisabled(false).setButtonText('Save & verify');
					}
				});
		});
	}

	onClose(): void {
		this.plugin.untrackModal(this);
		this.contentEl.empty();
	}
}

type ConfirmCallback = (confirmed: boolean) => void;

export interface ConfirmModalOptions {
	destructive?: boolean;
	plugin: QuickPluginSwitcher;
}

/** Generic confirmation modal with a checkmark/cross button pair. */
class ConfirmModal extends Modal {
	private resolved = false;
	private focusTimer?: ReturnType<typeof setTimeout>;

	constructor(
		app: App,
		public message: string,
		public callback: ConfirmCallback,
		public width: number | undefined,
		public height: number | undefined,
		public options: ConfirmModalOptions
	) {
		super(app);
	}

	private resolveChoice(confirmed: boolean): void {
		if (this.resolved) return;
		this.resolved = true;
		this.callback(confirmed);
	}

	onOpen(): void {
		if (!this.options.plugin.trackModal(this)) return;
		const { contentEl } = this;
		contentEl.empty();
		if (this.width) {
			this.modalEl.style.width = `${this.width}px`;
		}

		if (this.height) {
			this.modalEl.style.height = `${this.height}px`;
		}

		contentEl.createEl('p').setText(this.message);

		if (this.options.destructive) {
			let cancelButtonEl: HTMLButtonElement | undefined;
			new Setting(this.contentEl)
				.addButton((b) => {
					b.setIcon('cross')
						.setTooltip('Cancel')
						.onClick(() => {
							this.resolveChoice(false);
							this.close();
						});
					cancelButtonEl = b.buttonEl;
				})
				.addButton((b) => {
					b.setIcon('checkmark')
						.setTooltip('Confirm')
						.setWarning()
						.onClick(() => {
							this.resolveChoice(true);
							this.close();
						});
				});
			// Keep focus on Cancel so pressing Enter never triggers a destructive action by default.
			cancelButtonEl?.focus();
			this.focusTimer = setTimeout(() => {
				cancelButtonEl?.focus();
			}, 0);
		} else {
			new Setting(this.contentEl)
				.addButton((b) => {
					b.setIcon('checkmark')
						.setCta()
						.onClick(() => {
							this.resolveChoice(true);
							this.close();
						});
				})
				.addExtraButton((b) =>
					b.setIcon('cross').onClick(() => {
						this.resolveChoice(false);
						this.close();
					})
				);
		}
	}

	onClose(): void {
		this.options.plugin.untrackModal(this);
		if (this.focusTimer !== undefined) {
			clearTimeout(this.focusTimer);
			this.focusTimer = undefined;
		}
		const { contentEl } = this;
		contentEl.empty();
		this.resolveChoice(false);
	}
}

/** Wraps ConfirmModal in a Promise so callers can await the user's choice. */
async function openConfirmModal(
	app: App,
	message: string,
	width: number | undefined,
	height: number | undefined,
	options: ConfirmModalOptions
): Promise<boolean> {
	return await new Promise((resolve) => {
		new ConfirmModal(
			app,
			message,
			(confirmed: boolean) => {
				resolve(confirmed);
			},
			width ?? undefined,
			height ?? undefined,
			options
		).open();
	});
}

/** Public entry point for confirm dialogs. */
export async function confirm(
	app: App,
	message: string,
	width: number | undefined,
	height: number | undefined,
	options: ConfirmModalOptions
): Promise<boolean> {
	return await openConfirmModal(
		app,
		message,
		width ?? undefined,
		height ?? undefined,
		options
	);
}

export interface DevelopmentPluginSummary {
	id: string;
	name: string;
}

/**
 * Prompts for explicit confirmation before uninstalling one or more local development plugins.
 * Returns true immediately when none of the target plugins are development plugins.
 */
export async function confirmDevelopmentPluginUninstall(
	app: App,
	plugins: readonly DevelopmentPluginSummary[],
	options: {
		hasOtherPluginsInGroup?: boolean;
		settings: ZipModeSettings;
		plugin: QuickPluginSwitcher;
	}
): Promise<boolean> {
	const devPlugins = plugins.filter((plugin) =>
		isInstalledDevelopmentPlugin(app, plugin.id, options.settings)
	);
	if (devPlugins.length === 0) return true;

	const isSingle = devPlugins.length === 1;
	const isGroup = !isSingle || Boolean(options.hasOtherPluginsInGroup);
	const message =
		isSingle && !isGroup
			? `Warning: "${devPlugins[0].name}" is a local development plugin (its folder contains .git, package.json, or node_modules). Uninstalling it will permanently delete the entire plugin folder and any unpushed work will be lost. Continue?`
			: `Warning: The following ${isSingle ? 'plugin' : 'plugins'} in this group ${isSingle ? 'is a local development plugin' : 'are local development plugins'} (folder contains .git, package.json, or node_modules): ${devPlugins.map((plugin) => plugin.name).join(', ')}. Uninstalling ${isSingle ? 'it' : 'them'} will permanently delete ${isSingle ? 'its folder' : 'their folders'} and any unpushed work will be lost. ${options.hasOtherPluginsInGroup ? `Confirm to uninstall ${isSingle ? 'it' : 'them'} too, or cancel to skip ${isSingle ? 'it' : 'them'} and uninstall only the other plugins.` : 'Continue?'}`;

	return confirm(app, message, 480, undefined, { destructive: true, plugin: options.plugin });
}

/**
 * Modal that fetches and renders the README of a community plugin from GitHub.
 * Also provides installation, settings, hotkeys, notes, and uninstall actions.
 */
export class ReadMeModal extends Modal {
	private readmeGeneration = 0;
	private readmeIsOpen = false;
	private readmeRenderer?: Component;
	comp: Component;
	mousePosition: { x: number; y: number };
	// custom scope to register shortcuts without conflicting with Obsidian's global ones
	scope: Scope = new Scope(this.app.scope);
	constructor(
		app: App,
		public modal: CPModal,
		public pluginItem: PluginCommInfo
	) {
		super(app);
		this.modal = modal;
		this.pluginItem = pluginItem;
		this.modalEl.addClass('read-me-modal');
		this.mousePosition = { x: 0, y: 0 };
		// Component needed to properly manage the lifecycle of MarkdownRenderer
		this.comp = new Component();
		this.comp.onload = () => {
			// Register once: onOpen can be called multiple times after install/enable/disable actions.
			this.comp.registerDomEvent(this.modalEl, 'mousemove', (event) => {
				this.mousePosition = { x: event.clientX, y: event.clientY };
			});
			this.comp.registerDomEvent(this.modalEl, 'contextmenu', (event) => {
				event.preventDefault();
				const selectedContent = getSelectedContent();
				if (selectedContent) {
					const menu = new Menu();
					menu.addItem((item) =>
						item.setTitle('Copy (Ctrl+C)').onClick(async () => {
							await navigator.clipboard.writeText(selectedContent);
						})
					);
					menu.addItem((item) =>
						item.setTitle('translate (t)').onClick(async () => {
							await translation(this.app, selectedContent);
						})
					);

					menu.showAtPosition(this.mousePosition);
				}
			});
		};
		this.comp.load();
		// Register once per modal instance to avoid duplicate handlers after onOpen refreshes.
		this.scope.register([], 't', async () => {
			const selectedContent = getSelectedContent();
			if (!selectedContent) {
				new Notice('no selection', 4000);
				return;
			}
			await translation(this.app, selectedContent);
		});
		this.scope.register(
			[],
			'n',
			async (e) => await handleNote(e, this.modal, this.pluginItem)
		);
		this.scope.register(
			[],
			'g',
			async (e) => await openGitHubRepo(e, this.modal, this.pluginItem)
		);
		this.scope.register([], 'escape', async () => this.close());
	}

	/** Refresh actions must not revive a README that the user has already closed. */
	async refresh(): Promise<void> {
		if (this.readmeIsOpen && !this.modal.plugin.isUnloading()) await this.onOpen();
	}

	async onOpen(): Promise<void> {
		if (!this.modal.plugin.trackModal(this)) return;
		const { contentEl, pluginItem } = this;
		this.readmeIsOpen = true;
		this.comp.load();
		const generation = ++this.readmeGeneration;
		const isCurrent = (): boolean => this.readmeIsOpen && generation === this.readmeGeneration;
		if (this.readmeRenderer) {
			this.comp.removeChild(this.readmeRenderer);
			this.readmeRenderer = undefined;
		}
		contentEl.empty();
		const id = pluginItem.id;

		contentEl
			.createEl('p', {
				text: pluginItem.name,
				cls: 'readme-title'
			})
			.createEl('p', {
				text: 'By: ' + pluginItem.author
			});

		const openRepo = contentEl.createDiv();
		new ButtonComponent(openRepo).setButtonText('GitHub Repo').onClick(async (e) => {
			await openGitHubRepo(e, this.modal, pluginItem);
		});

		const isQPS = id === SELF_PLUGIN_ID;

		// Community plugins are installed here; switching is handled in the installed-plugins window.
		const divButtons = contentEl.createDiv({ cls: 'read-me-buttons' });
		if (!isInstalled(this.app, id)) {
			for (const enable of [true, false]) {
				const button = new ButtonComponent(divButtons).setButtonText(
					enable ? 'Install & enable' : 'Install'
				);
				if (enable) button.setCta();
				button.onClick(async () => {
					const installed = await installCommunityPlugin(
						this.modal,
						pluginItem,
						enable
					);
					if (!installed) return;
					await this.refresh();
					// Refresh the modal buttons to reflect the new state.
					await reOpenModal(this.modal);
				});
			}
		} else {
			if (isEnabled(this.modal, pluginItem.id)) {
				// Installed and enabled: show Options if it has a settings tab.
				const pluginSettings = this.modal.app.setting.openTabById(pluginItem.id);
				if (pluginSettings) {
					new ButtonComponent(divButtons)
						.setButtonText('Options')
						.onClick(async () => {
							await openPluginSettings(this.modal, pluginItem);
						});
				}

				// Show Hotkeys only if the plugin has registered commands.
				const condition = getHkeyCondition(this.modal, pluginItem);
				if (this.modal.plugin.isUnloading() || !isCurrent()) return;
				if (condition) {
					new ButtonComponent(divButtons)
						.setButtonText('Hotkeys')
						.onClick(async () => {
							await showHotkeysFor(this.modal, pluginItem);
						});
				}
			}
			// Uninstall always available for installed plugins (except QPS itself)
			new ButtonComponent(divButtons)
				.setButtonText('Uninstall')
				.setDisabled(isQPS)
				.onClick(async () => {
					try {
						const confirmed = await confirmDevelopmentPluginUninstall(
							this.app,
							[{ id: pluginItem.id, name: pluginItem.name }],
							{ settings: this.modal.plugin.settings, plugin: this.modal.plugin }
						);
						if (!confirmed) return;
						const uninstalled = await uninstallPluginAndClearSource(
							this.modal,
							pluginItem.id,
							{ allowDevelopment: true }
						);
						if (!uninstalled) return;
						await this.refresh();
						new Notice(`${pluginItem.name} uninstalled`, 2500);
						await reOpenModal(this.modal);
					} catch (error: unknown) {
						const message =
							error instanceof Error ? error.message : String(error);
						new Notice(
							`Failed to uninstall ${pluginItem.name}: ${message}`,
							5000
						);
					}
				});
		}

		const shortcuts = contentEl.createDiv({
			cls: 'read-me-shortcuts'
		});

		const notesButtonContainer = shortcuts.createDiv({
			cls: 'notes-button-container'
		});

		new ButtonComponent(notesButtonContainer)
			.setButtonText('📝')
			.onClick(async (e) => {
				await handleNote(e, this.modal, pluginItem, this);
			});

		// color background
		if (pluginItem.hasNote) {
			notesButtonContainer.addClass('notes-button-background');
		}

		if (Platform.isDesktop) {
			shortcuts.createSpan({
				text: ' (t) translate  (n) add note  (g) gitHub repo'
			});
		}

		const div = contentEl.createDiv({ cls: 'qps-read-me' });

		div.setText('Loading README…');
		try {
			const result = await getReadMe(pluginItem, isCurrent);
			if (!isCurrent() || result.kind === 'cancelled') return;
			if (result.kind !== 'success') {
				div.empty();
				div.createEl('p', { text: readmeFailureMessage(result) });
				new ButtonComponent(div).setButtonText('Retry').onClick(() => {
					if (isCurrent()) void this.refresh();
				});
				return;
			}
			if (result.format === 'text') {
				div.empty();
				div.createEl('p', { text: 'This README format is shown as plain text.' });
				div.createEl('pre').createEl('code', { text: result.content });
				return;
			}
			const updatedContent = modifyGitHubLinks(result.content, pluginItem, result.path);
			const renderer = this.comp.addChild(new Component());
			this.readmeRenderer = renderer;
			// Render off-DOM: an obsolete render cannot overwrite the current view.
			const rendered = document.createElement('div');
			await MarkdownRenderer.render(this.app, updatedContent, rendered, '/', renderer);
			if (this.modal.plugin.isUnloading() || !isCurrent()) return;
			div.empty();
			div.appendChild(rendered);
		} catch (error: unknown) {
			if (this.modal.plugin.isUnloading() || !isCurrent()) return;
			if (this.readmeRenderer) {
				this.comp.removeChild(this.readmeRenderer);
				this.readmeRenderer = undefined;
			}
			console.warn('Quick Plugin Switcher could not render the README:', error);
			div.setText('Could not display the README. You can open the GitHub repository above.');
		}
	}

	onClose(): void {
		this.modal.plugin.untrackModal(this);
		this.readmeIsOpen = false;
		++this.readmeGeneration;
		if (this.readmeRenderer) {
			this.comp.removeChild(this.readmeRenderer);
			this.readmeRenderer = undefined;
		}
		const { contentEl } = this;
		contentEl.empty();
		// Release renderer-owned resources to avoid leaks between modal instances.
		this.comp.unload();
	}
}

/**
 * Modal to create or edit a markdown note attached to a community plugin.
 * H1 titles outside closed fenced code blocks are reserved for plugin sections.
 */
export class SeeNoteModal extends Modal {
	private focusTimer?: ReturnType<typeof setTimeout>;
	constructor(
		app: App,
		public modal: CPModal,
		public pluginItem: PluginCommInfo,
		public sectionContent: string | null,
		public cb: (result: string | null, deleteNote?: boolean) => Promise<void>,
		public _this?: ReadMeModal
	) {
		super(app);
	}

	private hasH1OutsideCode(draft: string): boolean {
		let fence: { char: string; length: number } | undefined;
		for (const line of draft.split(/\r?\n/)) {
			const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
			if (fence) {
				if (marker && marker[1][0] === fence.char && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
			} else if (marker) {
				fence = { char: marker[1][0], length: marker[1].length };
			} else if (/^ {0,3}#(?:[ \t]|$)/.test(line)) {
				return true;
			}
		}
		// An unclosed fence could hide the next plugin heading in the shared file.
		return fence !== undefined;
	}

	onOpen(): void {
		if (!this.modal.plugin.trackModal(this)) return;
		const { contentEl } = this;
		this.modalEl.addClass('qps-note-modal');
		contentEl.empty();
		contentEl.addClass('qps-note-content');
		const title = contentEl.createEl('h3', {
			text: this.pluginItem.name + ' by ' + this.pluginItem.author
		});
		title.id = `qps-note-title-${this.pluginItem.id}`;
		const info = contentEl.createDiv({ cls: 'qps-note-info' });
		info.createEl('p', {
			text: 'Stored in “Community plugins notes.md”. Do not use H1 headings.',
			cls: 'setting-item-description'
		});
		const editor = contentEl.createEl('textarea', { cls: 'qps-note-editor' });
		editor.value = this.sectionContent ?? '';
		editor.setAttribute('aria-labelledby', title.id);
		const actions = contentEl.createDiv({ cls: 'qps-note-actions' });
		let saving = false;
		const remove = new ButtonComponent(info).setButtonText('Delete note').onClick(async () => {
			if (saving) return;
			saving = true;
			remove.setDisabled(true);
			save.setDisabled(true);
			try {
				await this.cb('', true);
				this.close();
			} catch (error: unknown) {
				console.warn('Quick Plugin Switcher could not delete the note:', error);
				new Notice('Could not delete the note. Please try again.', 5000);
			} finally {
				saving = false;
				remove.setDisabled(false);
				save.setDisabled(false);
			}
		});
		new ButtonComponent(actions).setButtonText('Cancel').onClick(() => this.close());
		const save = new ButtonComponent(actions).setButtonText('Save').setCta().onClick(async () => {
			if (saving) return;
			const draft = editor.value;
			if (this.hasH1OutsideCode(draft)) {
				new Notice('H1 headings are only allowed inside closed code blocks. Check your headings and code fences.', 5000);
				editor.focus();
				return;
			}
			saving = true;
			save.setDisabled(true);
			remove.setDisabled(true);
			try {
				await this.cb(draft && !draft.endsWith('\n') ? draft + '\n' : draft);
				this.close();
			} catch (error: unknown) {
				console.warn('Quick Plugin Switcher could not save the note:', error);
				new Notice('Could not save the note. Your draft is still available; please try again.', 5000);
			} finally {
				saving = false;
				save.setDisabled(false);
				remove.setDisabled(false);
			}
		});
		// Obsidian applies its default modal focus after onOpen returns.
		if (this.focusTimer !== undefined) clearTimeout(this.focusTimer);
		this.focusTimer = setTimeout(() => {
			this.focusTimer = undefined;
			if (!editor.isConnected || this.modal.plugin.isUnloading()) return;
			editor.focus();
		}, 0);
	}

	onClose(): void {
		if (this.focusTimer !== undefined) {
			clearTimeout(this.focusTimer);
			this.focusTimer = undefined;
		}
		this.modal.plugin.untrackModal(this);
		this.contentEl.empty();
	}
}
