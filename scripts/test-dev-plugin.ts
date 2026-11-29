import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

interface MockButtonRecord {
	icon?: string;
	tooltip?: string;
	isCta: boolean;
	isWarning: boolean;
	focused: boolean;
	click?: () => void;
}

interface MockModalState {
	openedCount: number;
	lastMessage: string;
	lastModal: { close: () => void } | null;
	buttons: MockButtonRecord[];
	extraButtons: MockButtonRecord[];
}

interface TestHarnessGlobals {
	__qpsTestPlatform: { isDesktop: boolean; isMobile: boolean };
	__qpsTestModalState: MockModalState;
	__qpsTestNotices: string[];
	window?: {
		require: (moduleName: string) => unknown;
	};
}

const testGlobals = globalThis as unknown as TestHarnessGlobals;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qps-dev-plugin-test-'));
const buildOutDir = path.join(tmpDir, 'bundle');
const vaultRoot = path.join(tmpDir, 'vault');
fs.mkdirSync(vaultRoot, { recursive: true });

try {
	await build({
		entryPoints: ['src/modal_utils.ts', 'src/plugin_zip.ts', 'src/secondary_modals.ts'],
		outdir: buildOutDir,
		bundle: true,
		format: 'esm',
		platform: 'node',
		splitting: true,
		plugins: [
			{
				name: 'mock-obsidian',
				setup(pluginBuild) {
					pluginBuild.onResolve({ filter: /^obsidian$/ }, () => ({
						path: 'obsidian',
						namespace: 'mock'
					}));
					pluginBuild.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
						contents: `
							export const Platform = globalThis.__qpsTestPlatform;
							export function normalizePath(p) {
								return p.replace(/\\\\/g, '/').replace(/\\/+/g, '/').replace(/^\\/|\\/$/g, '');
							}
							export class Notice {
								constructor(msg) {
									globalThis.__qpsTestNotices.push(msg);
								}
							}
							export class Modal {
								constructor(app) {
									this.app = app;
									this.modalEl = { style: {} };
									this.contentEl = {
										empty() {},
										createEl() {
											return {
												setText(text) {
													globalThis.__qpsTestModalState.lastMessage = text;
													return this;
												}
											};
										}
									};
								}
								open() {
									globalThis.__qpsTestModalState.openedCount++;
									globalThis.__qpsTestModalState.buttons = [];
									globalThis.__qpsTestModalState.extraButtons = [];
									globalThis.__qpsTestModalState.lastModal = this;
									this.onOpen();
								}
								close() {
									this.onClose();
								}
							}
							export class Setting {
								addButton(cb) {
									const record = { isCta: false, isWarning: false, focused: false };
									globalThis.__qpsTestModalState.buttons.push(record);
									const button = {
										buttonEl: {
											focus() {
												record.focused = true;
											}
										},
										setIcon(icon) { record.icon = icon; return button; },
										setTooltip(tooltip) { record.tooltip = tooltip; return button; },
										setCta() { record.isCta = true; return button; },
										setWarning() { record.isWarning = true; return button; },
										onClick(fn) { record.click = fn; return button; }
									};
									cb(button);
									return this;
								}
								addExtraButton(cb) {
									const record = { isCta: false, isWarning: false, focused: false };
									globalThis.__qpsTestModalState.extraButtons.push(record);
									const button = {
										setIcon(icon) { record.icon = icon; return button; },
										setTooltip(tooltip) { record.tooltip = tooltip; return button; },
										onClick(fn) { record.click = fn; return button; }
									};
									cb(button);
									return this;
								}
								setName() { return this; }
								setDesc() { return this; }
								addText() { return this; }
								addToggle() { return this; }
								addTextArea() { return this; }
							}
							export class Menu {}
							export class ButtonComponent {}
							export class TextComponent {}
							export class DropdownComponent {}
							export class ToggleComponent {}
							export class Component {}
							export class Scope {}
							export const MarkdownRenderer = {};
							export function setIcon() {}
							export function setTooltip() {}
							export function debounce(fn) { return fn; }
							export function prepareSimpleSearch() { return () => null; }
							export async function requestUrl() {
								return { status: 200, headers: {}, json: {}, text: '' };
							}
						`,
						loader: 'js'
					}));
				}
			}
		]
	});

	testGlobals.__qpsTestPlatform = { isDesktop: true, isMobile: false };
	testGlobals.__qpsTestNotices = [];
	testGlobals.__qpsTestModalState = {
		openedCount: 0,
		lastMessage: '',
		lastModal: null,
		buttons: [],
		extraButtons: []
	};

	const checkedPaths: string[] = [];
	testGlobals.window = {
		require(moduleName: string): unknown {
			if (moduleName === 'path') return path;
			if (moduleName === 'fs') {
				return {
					existsSync(targetPath: string): boolean {
						checkedPaths.push(targetPath);
						return fs.existsSync(targetPath);
					}
				};
			}
			throw new Error(`Unexpected window.require: ${moduleName}`);
		}
	};

	const modalUtils = await import(pathToFileURL(path.join(buildOutDir, 'modal_utils.js')).href);
	const pluginZip = await import(pathToFileURL(path.join(buildOutDir, 'plugin_zip.js')).href);
	const secondaryModals = await import(
		pathToFileURL(path.join(buildOutDir, 'secondary_modals.js')).href
	);

	// 1. Ordered dev-folder detection and short-circuiting (.git -> package.json -> node_modules)
	const dirGit = path.join(vaultRoot, 'p-git');
	fs.mkdirSync(path.join(dirGit, '.git'), { recursive: true });
	fs.writeFileSync(path.join(dirGit, 'package.json'), '{}');
	checkedPaths.length = 0;
	assert.equal(modalUtils.isDevelopmentFolder(dirGit), true);
	assert.deepEqual(
		checkedPaths,
		[path.join(dirGit, '.git')],
		'should short-circuit immediately on .git'
	);

	const dirPkg = path.join(vaultRoot, 'p-pkg');
	fs.mkdirSync(dirPkg, { recursive: true });
	fs.writeFileSync(path.join(dirPkg, 'package.json'), '{}');
	checkedPaths.length = 0;
	assert.equal(modalUtils.isDevelopmentFolder(dirPkg), true);
	assert.deepEqual(
		checkedPaths,
		[path.join(dirPkg, '.git'), path.join(dirPkg, 'package.json')],
		'should check .git then package.json and short-circuit'
	);

	const dirNodeModules = path.join(vaultRoot, 'p-nm');
	fs.mkdirSync(path.join(dirNodeModules, 'node_modules'), { recursive: true });
	checkedPaths.length = 0;
	assert.equal(modalUtils.isDevelopmentFolder(dirNodeModules), true);
	assert.deepEqual(
		checkedPaths,
		[
			path.join(dirNodeModules, '.git'),
			path.join(dirNodeModules, 'package.json'),
			path.join(dirNodeModules, 'node_modules')
		],
		'should check .git, package.json, then node_modules'
	);

	const dirNormal = path.join(vaultRoot, 'p-normal');
	fs.mkdirSync(dirNormal, { recursive: true });
	fs.writeFileSync(path.join(dirNormal, 'main.js'), '');
	assert.equal(modalUtils.isDevelopmentFolder(dirNormal), false);
	assert.equal(modalUtils.isDevelopmentFolder(''), false);

	// 2. Release-ZIP plugins with package.json or node_modules must not false-positive as dev
	assert.equal(
		modalUtils.isDevelopmentFolder(dirPkg, { installedViaReleaseZip: true }),
		false,
		'ZIP-installed plugin with package.json must not be flagged as dev'
	);
	assert.equal(
		modalUtils.isDevelopmentFolder(dirNodeModules, { installedViaReleaseZip: true }),
		false,
		'ZIP-installed plugin with node_modules must not be flagged as dev'
	);
	assert.equal(
		modalUtils.isDevelopmentFolder(dirGit, { installedViaReleaseZip: true }),
		true,
		'.git must remain a strong dev marker even for ZIP-installed plugins'
	);

	// Non-desktop platforms always return false
	testGlobals.__qpsTestPlatform.isDesktop = false;
	assert.equal(modalUtils.isDevelopmentFolder(dirGit), false);
	testGlobals.__qpsTestPlatform.isDesktop = true;

	// 3. Uninstall guard, ZIP-mode awareness, and destructive confirm dialog
	const uninstalledIds: string[] = [];
	const fakeApp = {
		vault: {
			adapter: {
				getFullPath(relPath: string): string {
					return path.join(vaultRoot, relPath);
				},
				async exists(relPath: string): Promise<boolean> {
					return fs.existsSync(path.join(vaultRoot, relPath));
				},
				async rmdir(relPath: string): Promise<void> {
					fs.rmSync(path.join(vaultRoot, relPath), { recursive: true, force: true });
				}
			}
		},
		plugins: {
			getPluginFolder(): string {
				return '.obsidian/plugins';
			},
			manifests: {
				'dev-git': {
					id: 'dev-git',
					name: 'Dev Git Plugin',
					dir: 'p-git',
					author: 'dev',
					version: '1.0.0',
					minAppVersion: '1.0.0',
					description: 'desc'
				},
				'dev-pkg': {
					id: 'dev-pkg',
					name: 'Dev Pkg Plugin',
					dir: 'p-pkg',
					author: 'dev',
					version: '1.0.0',
					minAppVersion: '1.0.0',
					description: 'desc'
				},
				'zip-with-nm': {
					id: 'zip-with-nm',
					name: 'Zip Plugin With Node Modules',
					dir: 'p-nm',
					author: 'author',
					version: '1.0.0',
					minAppVersion: '1.0.0',
					description: 'desc'
				},
				'normal-plugin': {
					id: 'normal-plugin',
					name: 'Normal Plugin',
					dir: 'p-normal',
					author: 'author',
					version: '1.0.0',
					minAppVersion: '1.0.0',
					description: 'desc'
				}
			},
			async uninstallPlugin(id: string): Promise<void> {
				uninstalledIds.push(id);
			},
			async installPlugin(): Promise<void> {
				throw new Error('installPlugin should not have been called');
			}
		}
	};

	const fakePlugin = {
		settings: {
			unofficialPluginRepos: {
				'dev-git': 'owner/dev-git',
				'zip-with-nm': 'owner/zip-with-nm'
			} as Record<string, string>,
			unofficialPluginZipMode: {
				'zip-with-nm': true
			} as Record<string, boolean>
		},
		async saveSettings(): Promise<void> {},
		async installedUpdate(): Promise<void> {}
	};

	// ZIP-installed plugin with node_modules is NOT flagged as dev when settings are provided
	assert.equal(
		modalUtils.isInstalledDevelopmentPlugin(fakeApp, 'zip-with-nm', fakePlugin.settings),
		false
	);

	// Guard blocks unconfirmed dev plugin uninstall
	assert.equal(
		await modalUtils.uninstallPluginAndClearSource({ app: fakeApp, plugin: fakePlugin }, 'dev-git'),
		false
	);
	assert.deepEqual(uninstalledIds, []);
	assert.equal(fakePlugin.settings.unofficialPluginRepos['dev-git'], 'owner/dev-git');

	// ZIP-installed plugin with node_modules can be uninstalled normally
	assert.equal(
		await modalUtils.uninstallPluginAndClearSource(
			{ app: fakeApp, plugin: fakePlugin },
			'zip-with-nm'
		),
		true
	);
	assert.deepEqual(uninstalledIds, ['zip-with-nm']);

	// Explicit allowDevelopment proceeds for dev plugin
	assert.equal(
		await modalUtils.uninstallPluginAndClearSource(
			{ app: fakeApp, plugin: fakePlugin },
			'dev-git',
			{ allowDevelopment: true }
		),
		true
	);
	assert.deepEqual(uninstalledIds, ['zip-with-nm', 'dev-git']);

	// confirmDevelopmentPluginUninstall skips modal for normal plugin
	testGlobals.__qpsTestModalState.openedCount = 0;
	assert.equal(
		await secondaryModals.confirmDevelopmentPluginUninstall(
			fakeApp,
			[{ id: 'normal-plugin', name: 'Normal Plugin' }],
			{ settings: fakePlugin.settings }
		),
		true
	);
	assert.equal(testGlobals.__qpsTestModalState.openedCount, 0);

	// confirmDevelopmentPluginUninstall opens destructive modal with Cancel focused first and Warning on Confirm
	const escapePromise = secondaryModals.confirmDevelopmentPluginUninstall(
		fakeApp,
		[{ id: 'dev-pkg', name: 'Dev Pkg Plugin' }],
		{ settings: fakePlugin.settings }
	);
	assert.equal(testGlobals.__qpsTestModalState.openedCount, 1);
	assert.equal(testGlobals.__qpsTestModalState.buttons.length, 2);
	assert.equal(testGlobals.__qpsTestModalState.buttons[0].icon, 'cross');
	assert.equal(testGlobals.__qpsTestModalState.buttons[0].focused, true);
	assert.equal(testGlobals.__qpsTestModalState.buttons[0].isWarning, false);
	assert.equal(testGlobals.__qpsTestModalState.buttons[1].icon, 'checkmark');
	assert.equal(testGlobals.__qpsTestModalState.buttons[1].isWarning, true);
	assert.equal(testGlobals.__qpsTestModalState.buttons[1].isCta, false);
	testGlobals.__qpsTestModalState.lastModal?.close();
	assert.equal(await escapePromise, false, 'closing modal via Escape must cancel');

	// Group confirmation opens one modal listing multiple dev plugins and confirms when clicking Warning button
	const groupConfirmPromise = secondaryModals.confirmDevelopmentPluginUninstall(
		fakeApp,
		[
			{ id: 'dev-git', name: 'Dev Git Plugin' },
			{ id: 'dev-pkg', name: 'Dev Pkg Plugin' }
		],
		{ hasOtherPluginsInGroup: true, settings: fakePlugin.settings }
	);
	assert.equal(testGlobals.__qpsTestModalState.openedCount, 2);
	assert.match(testGlobals.__qpsTestModalState.lastMessage, /Dev Git Plugin, Dev Pkg Plugin/);
	assert.match(testGlobals.__qpsTestModalState.lastMessage, /skip them and uninstall only the other plugins/);
	testGlobals.__qpsTestModalState.buttons[1].click?.();
	assert.equal(await groupConfirmPromise, true);

	// 4. Pre-install dev folder refusal and ZIP rollback behavior
	const unloadedDevDir = path.join(vaultRoot, '.obsidian/plugins/unloaded-dev');
	fs.mkdirSync(path.join(unloadedDevDir, '.git'), { recursive: true });
	const unloadedDevManifest = {
		id: 'unloaded-dev',
		name: 'Unloaded Dev',
		author: 'dev',
		version: '1.0.0',
		minAppVersion: '1.0.0',
		description: 'desc'
	};
	await assert.rejects(
		() =>
			modalUtils.installPluginFromRepository(
				{ app: fakeApp, plugin: fakePlugin },
				'owner/unloaded-dev',
				unloadedDevManifest,
				'community'
			),
		/local development folder already exists on disk/
	);

	// Pre-existing folder must never be deleted on failed ZIP rollback
	const preExistingDir = path.join(vaultRoot, '.obsidian/plugins/pre-existing');
	fs.mkdirSync(preExistingDir, { recursive: true });
	const preExistingManifest = {
		id: 'pre-existing',
		name: 'Pre Existing',
		author: 'a',
		version: '1.0.0',
		minAppVersion: '1.0.0',
		description: 'desc'
	};
	await pluginZip.removePluginFolderAfterFailedZipInstall(fakeApp, preExistingManifest, true);
	assert.equal(fs.existsSync(preExistingDir), true);

	// Freshly extracted ZIP folder containing package.json / node_modules MUST be cleaned up on failure
	const freshZipDir = path.join(vaultRoot, '.obsidian/plugins/fresh-zip-plugin');
	fs.mkdirSync(path.join(freshZipDir, 'node_modules'), { recursive: true });
	fs.writeFileSync(path.join(freshZipDir, 'package.json'), '{}');
	const freshZipManifest = {
		id: 'fresh-zip-plugin',
		name: 'Fresh Zip Plugin',
		author: 'a',
		version: '1.0.0',
		minAppVersion: '1.0.0',
		description: 'desc'
	};
	await pluginZip.removePluginFolderAfterFailedZipInstall(fakeApp, freshZipManifest, false);
	assert.equal(
		fs.existsSync(freshZipDir),
		false,
		'freshly extracted ZIP folder must be cleaned up even when it contains package.json/node_modules'
	);

	// 5. Dev plugin with matching official repo is still never classified as official
	assert.equal(
		modalUtils.isOfficialCommunityPlugin(
			fakeApp,
			fakeApp.plugins.manifests['dev-git'],
			{ id: 'dev-git', repo: 'owner/dev-git' },
			'owner/dev-git',
			fakePlugin.settings
		),
		false
	);

	console.log('Development plugin protection tests passed.');
} finally {
	fs.rmSync(tmpDir, { recursive: true, force: true });
}
