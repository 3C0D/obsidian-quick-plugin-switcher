import { isValidPluginId } from './plugin_id.ts';
import { chooseKnownVault, getKnownVaultPaths } from './vault_chooser.ts';
import { FileSystemAdapter, Notice, Platform } from 'obsidian';
import type { CPModal } from './community-plugins_modal.ts';
import type { QPSModal } from './main_modal.ts';
import { installAllPluginsInGroup } from './groups.ts';
import {
	getInstalled,
	isCommunityPluginCatalogLoaded,
	isDevelopmentFolder
} from './modal_utils.ts';

async function ensureCatalogLoaded(modal: QPSModal | CPModal): Promise<boolean> {
	await modal.plugin.ensureCatalog();
	if (modal.plugin.isUnloading()) return false;
	if (!isCommunityPluginCatalogLoaded(modal.plugin.settings)) {
		new Notice('Community catalog not loaded, try again online', 3500);
		return false;
	}
	return true;
}

export async function installFromList(
	modal: QPSModal | CPModal,
	enable = false
): Promise<void> {
	if (!Platform.isDesktop) {
		new Notice('File import only available in desktop version', 3000);
		return;
	}
	if (!(await ensureCatalogLoaded(modal))) return;

	const pluginList = await getPluginListFromFile();
	if (!pluginList) return;

	const plugins = Object.keys(modal.plugin.settings.commPlugins).filter((id) =>
		pluginList.includes(id)
	);
	if (!plugins.length) {
		new Notice('Found no plugin to install', 2500);
		return;
	}
	await installAllPluginsInGroup(modal, plugins, enable);
}

async function getPluginListFromFile(): Promise<string[] | null> {
	if (!Platform.isDesktop) {
		new Notice('File import only available in desktop version', 3000);
		return null;
	}

	const properties = ['openFile'];
	const filePaths = (
		window as unknown as WindowWithElectron
	).electron!.remote.dialog.showOpenDialogSync({
		title: 'Pick json list file of plugins to install',
		properties,
		filters: [{ name: 'JsonList', extensions: ['json'] }]
	}) as string[] | undefined;

	if (filePaths && filePaths.length) {
		try {
			// Use Node.js fs for reading files outside the vault
			const fs = window.require('fs');
			const contenu = fs.readFileSync(filePaths[0], 'utf-8');
			const pluginList = JSON.parse(contenu);
			if (Array.isArray(pluginList)) {
				return pluginList;
			} else {
				console.error('this file is not a JSON list.');
				new Notice('Error: The selected file is not a valid JSON list.', 3000);
			}
		} catch (erreur) {
			const errorMsg = erreur instanceof Error ? erreur.message : String(erreur);
			console.error('Error reading JSON file: ', errorMsg);
			new Notice('Error: Could not read the selected JSON file.', 3000);
		}
	}
	return null;
}

export async function getPluginsList(
	modal: QPSModal | CPModal,
	_save = false
): Promise<void> {
	if (!Platform.isDesktop) {
		new Notice('File export only available in desktop version', 3000);
		return;
	}

	const installed = getInstalled(modal.app);
	// Desktop version: use file dialog
	const filePath = (
		window as unknown as WindowWithElectron
	).electron!.remote.dialog.showSaveDialogSync({
		title: 'Save installed plugins list as JSON',
		filters: [{ name: 'JSON Files', extensions: ['json'] }]
	}) as string | undefined;
	if (filePath && filePath.length) {
		try {
			const jsonContent = JSON.stringify(installed, null, 2);
			const fs = window.require('fs');
			fs.writeFileSync(filePath, jsonContent);
			new Notice(`${filePath} created`, 2500);
		} catch (error) {
			const errorMsg = error instanceof Error ? error.message : String(error);
			console.error('Error saving JSON file:', errorMsg);
			new Notice('Error: Could not save the JSON file.', 3000);
		}
	}
}

export async function installPluginFromOtherVault(
	modal: QPSModal | CPModal,
	enable = false
): Promise<void> {
	if (!Platform.isDesktop) {
		new Notice('Import from other vault only available in desktop version', 3000);
		return;
	}
	if (!(await ensureCatalogLoaded(modal))) return;

	const knownPaths = getKnownVaultPaths(modal.app);
	const selected = knownPaths.length ? await chooseKnownVault(modal.app, knownPaths) : null;
	if (selected === undefined) return;
	const dirPath = selected !== null ? [selected] : (
		window as unknown as WindowWithElectron
	).electron!.remote.dialog.showOpenDialogSync({
		title: 'Select your vault directory, you want plugins list from',
		properties: ['openDirectory', 'showHiddenFiles']
	}) as string[] | undefined;
	if (dirPath && dirPath.length) {
		const vaultPath = dirPath[0];
		const fs = window.require('fs');
		const path = window.require('path');

		try {
			// Resolve symlinks and platform spelling before comparing identities.
			const canonicalPath = (value: string): string => {
				const resolved = fs.realpathSync(value);
				return Platform.isWin ? resolved.toLowerCase() : resolved;
			};
			const adapter = modal.app.vault.adapter;
			const currentVaultPath = adapter instanceof FileSystemAdapter ? adapter.getBasePath() : null;
			if (!currentVaultPath) throw new Error('Current vault filesystem path unavailable');
			if (canonicalPath(vaultPath) === canonicalPath(currentVaultPath)) {
				new Notice('You have selected the current vault!', 2500);
				return;
			}
		} catch (error) {
			console.warn('Could not identify source vault:', error);
			new Notice('Could not verify the selected vault folder.', 3000);
			return;
		}

		// configDir belongs to the OPEN vault, not the selected source vault.
		// Use it only as a suggested folder name; the user confirms the source.
		const suggestedConfig = path.join(vaultPath, modal.app.vault.configDir);
		const defaultConfig = path.join(vaultPath, '.obsidian');
		const configPaths = (
			window as unknown as WindowWithElectron
		).electron!.remote.dialog.showOpenDialogSync({
			title: 'Select the source vault configuration folder (usually .obsidian)',
			defaultPath: fs.existsSync(defaultConfig)
				? defaultConfig
				: fs.existsSync(suggestedConfig) ? suggestedConfig : vaultPath,
			properties: ['openDirectory', 'showHiddenFiles']
		});
		if (!configPaths?.length) return;
		const pluginsPath = path.join(configPaths[0], 'plugins');
		try {
			const sourceRoot = fs.realpathSync(vaultPath);
			const sourceConfig = fs.realpathSync(configPaths[0]);
			const relative = path.relative(sourceRoot, sourceConfig);
			if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
				new Notice('Select a configuration folder inside the source vault.', 3000);
				return;
			}
			if (!fs.statSync(pluginsPath).isDirectory()) throw new Error('Missing plugins directory');
		} catch (error) {
			console.warn('Could not read source plugins folder:', error);
			new Notice('This configuration folder has no accessible plugins directory.', 3000);
			return;
		}

		const installedPlugins: string[] = [];
		const skippedFolders: string[] = [];
		try {
			const pluginFolders = fs.readdirSync(pluginsPath);

			for (const pluginFolder of pluginFolders) {
				const pluginFolderPath = path.join(pluginsPath, pluginFolder);
				const manifestJsonPath = path.join(pluginFolderPath, 'manifest.json');
				const mainJsPath = path.join(pluginFolderPath, 'main.js');

				try {
					if (isDevelopmentFolder(pluginFolderPath)) {
						// Local development plugins are intentionally excluded, not errors.
						continue;
					}
					if (fs.existsSync(manifestJsonPath) && fs.existsSync(mainJsPath)) {
						const manifestData: unknown = JSON.parse(fs.readFileSync(manifestJsonPath, 'utf-8'));
						if (!manifestData || typeof manifestData !== 'object' ||
							!('id' in manifestData) || !isValidPluginId(manifestData.id)) {
							throw new Error('Invalid plugin manifest ID');
						}
						installedPlugins.push(manifestData.id);
					}
				} catch (error: unknown) {
					skippedFolders.push(pluginFolder);
					console.warn(`Quick Plugin Switcher skipped source plugin folder ${pluginFolder}:`, error);
				}
			}
		} catch (error) {
			const errorMsg = error instanceof Error ? error.message : String(error);
			console.error('Error reading plugins directory:', errorMsg);
			new Notice('Error reading plugins directory', 2500);
			return;
		}

		if (skippedFolders.length) {
			new Notice(`Skipped unreadable or invalid plugin folders: ${skippedFolders.join(', ')}.`, 6000);
		}

		if (!installedPlugins.length) {
			new Notice('Found no plugin to install', 2500);
			return;
		}

		const plugins = Object.keys(modal.plugin.settings.commPlugins).filter((id) => {
			return installedPlugins.includes(id);
		});
		if (!plugins.length) {
			new Notice('Found no plugin to install', 2500);
			return;
		}
		await installAllPluginsInGroup(modal, plugins, enable);
	}
}
