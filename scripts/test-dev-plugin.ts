import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { zipSync, strToU8 } from 'fflate';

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
	autoAction?: (state: MockModalState) => void;
}

interface MockRequestUrlResponse {
	status: number;
	headers?: Record<string, string>;
	json?: unknown;
	text?: string;
	arrayBuffer?: ArrayBuffer;
}

interface TestHarnessGlobals {
	__qpsTestPlatform: { isDesktop: boolean; isMobile: boolean };
	__qpsTestModalState: MockModalState;
	__qpsTestNotices: string[];
	__qpsTestRequestUrl: (opts: { url: string }) => Promise<MockRequestUrlResponse>;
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
		entryPoints: [
			'src/modal_utils.ts',
			'src/plugin_zip.ts',
			'src/secondary_modals.ts',
			'src/groups.ts',
			'src/temporary_switch.ts',
			'src/plugin_updates.ts'
		],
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
									if (globalThis.__qpsTestModalState.autoAction) {
										const action = globalThis.__qpsTestModalState.autoAction;
										globalThis.__qpsTestModalState.autoAction = undefined;
										action(globalThis.__qpsTestModalState);
									}
								}
								close() {
									this.onClose();
								}
							}
							export class FileSystemAdapter {}
export class SuggestModal extends Modal {}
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
							export class AbstractInputSuggest {}
							export class TFolder {}
							export const MarkdownRenderer = {};
							export function setIcon() {}
							export function setTooltip() {}
							export function debounce(fn) { return fn; }
							export function prepareSimpleSearch() { return () => null; }
							export function prepareFuzzySearch() { return () => null; }
							export async function requestUrl(opts) {
								return globalThis.__qpsTestRequestUrl(typeof opts === 'string' ? { url: opts } : opts);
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
	testGlobals.__qpsTestRequestUrl = async () => ({
		status: 404,
		headers: {},
		json: {},
		text: ''
	});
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
	const groups = await import(pathToFileURL(path.join(buildOutDir, 'groups.js')).href);
	const temporarySwitch = await import(
		pathToFileURL(path.join(buildOutDir, 'temporary_switch.js')).href
	);
	const pluginUpdates = await import(
		pathToFileURL(path.join(buildOutDir, 'plugin_updates.js')).href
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

	// Helper to build a realistic vault adapter backed by tmpDir/vault
	const createAdapter = () => ({
		getFullPath(relPath: string): string {
			return path.join(vaultRoot, relPath);
		},
		async exists(relPath: string): Promise<boolean> {
			return fs.existsSync(path.join(vaultRoot, relPath));
		},
		async mkdir(relPath: string): Promise<void> {
			fs.mkdirSync(path.join(vaultRoot, relPath), { recursive: true });
		},
		async write(relPath: string, data: string): Promise<void> {
			const full = path.join(vaultRoot, relPath);
			fs.mkdirSync(path.dirname(full), { recursive: true });
			fs.writeFileSync(full, data, 'utf8');
		},
		async writeBinary(relPath: string, data: ArrayBuffer): Promise<void> {
			const full = path.join(vaultRoot, relPath);
			fs.mkdirSync(path.dirname(full), { recursive: true });
			fs.writeFileSync(full, Buffer.from(data));
		},
		async readBinary(relPath: string): Promise<ArrayBuffer> {
			const buf = fs.readFileSync(path.join(vaultRoot, relPath));
			return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
		},
		async remove(relPath: string): Promise<void> {
			fs.rmSync(path.join(vaultRoot, relPath), { force: true });
		},
		async rmdir(relPath: string): Promise<void> {
			fs.rmSync(path.join(vaultRoot, relPath), { recursive: true, force: true });
		}
	});

	// 3. Uninstall guard, ZIP-mode cleanup, and destructive confirm dialog
	const uninstalledIds: string[] = [];
	const fakeApp = {
		vault: { adapter: createAdapter() },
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
			} as Record<string, Record<string, unknown>>,
			async uninstallPlugin(id: string): Promise<void> {
				uninstalledIds.push(id);
			},
			async installPlugin(): Promise<void> {
				throw new Error('installPlugin should not have been called');
			},
			async loadManifests(): Promise<void> {}
		}
	};

	let readdZipDuringRefresh = true;
	const fakePlugin = {
		trackModal: () => true,
		untrackModal: () => {},
		settings: {
			unofficialPluginRepos: {
				'dev-git': 'owner/dev-git',
				'zip-with-nm': 'owner/zip-with-nm'
			} as Record<string, string>,
			unofficialPluginZipMode: {
				'zip-with-nm': true
			} as Record<string, boolean>,
			commPlugins: {} as Record<string, unknown>,
			installed: {
				'dev-git': { id: 'dev-git' },
				'zip-with-nm': { id: 'zip-with-nm' }
			} as Record<string, unknown>
		},
		lengthAll: 2,
		getLength(): void {
			this.lengthAll = Object.keys(this.settings.installed).length;
		},
		isUnloading(): boolean {
			return false;
		},
		async saveSettings(): Promise<void> {},
		async installedUpdate(): Promise<void> {
			// Simulate Obsidian briefly retaining the manifest after uninstall.
			if (readdZipDuringRefresh) {
				this.settings.installed['zip-with-nm'] = { id: 'zip-with-nm' };
			}
		}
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

	// ZIP-installed plugin with node_modules uninstalls normally AND clears both repo & ZIP flag
	assert.equal(
		await modalUtils.uninstallPluginAndClearSource(
			{ app: fakeApp, plugin: fakePlugin },
			'zip-with-nm'
		),
		true
	);
	assert.deepEqual(uninstalledIds, ['zip-with-nm']);
	assert.equal(fakePlugin.settings.unofficialPluginRepos['zip-with-nm'], undefined);
	assert.equal(
		fakePlugin.settings.unofficialPluginZipMode['zip-with-nm'],
		undefined,
		'uninstallPluginAndClearSource must clear unofficialPluginZipMode flag'
	);
	assert.equal(
		fakePlugin.settings.installed['zip-with-nm'],
		undefined,
		'a stale Obsidian manifest must not recreate the uninstalled QPS entry'
	);
	assert.equal(fakePlugin.lengthAll, 1, 'uninstall must refresh the installed-plugin count');
	readdZipDuringRefresh = false;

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
	assert.equal(fakePlugin.settings.installed['dev-git'], undefined);
	assert.equal(fakePlugin.lengthAll, 0);

	// confirmDevelopmentPluginUninstall skips modal for normal plugin
	testGlobals.__qpsTestModalState.openedCount = 0;
	assert.equal(
		await secondaryModals.confirmDevelopmentPluginUninstall(
			fakeApp,
			[{ id: 'normal-plugin', name: 'Normal Plugin' }],
			{ settings: fakePlugin.settings, plugin: fakePlugin }
		),
		true
	);
	assert.equal(testGlobals.__qpsTestModalState.openedCount, 0);

	// confirmDevelopmentPluginUninstall opens destructive modal with Cancel focused first and Warning on Confirm
	const escapePromise = secondaryModals.confirmDevelopmentPluginUninstall(
		fakeApp,
		[{ id: 'dev-pkg', name: 'Dev Pkg Plugin' }],
		{ settings: fakePlugin.settings, plugin: fakePlugin }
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

	// 4. Group uninstall: cancel skips dev plugins with Notice while still uninstalling others; confirm uninstalls all
	{
		const groupUninstalled: string[] = [];
		let reopenCount = 0;
		const groupApp = {
			vault: { adapter: createAdapter() },
			plugins: {
				getPluginFolder: () => '.obsidian/plugins',
				manifests: {
					'dev-git': { ...fakeApp.plugins.manifests['dev-git'] },
					'dev-pkg': { ...fakeApp.plugins.manifests['dev-pkg'] },
					'normal-plugin': { ...fakeApp.plugins.manifests['normal-plugin'] },
					'failing-missing-meta': {
						id: 'failing-missing-meta',
						name: 'Missing Meta',
						dir: 'p-normal',
						author: 'a',
						version: '1.0.0',
						minAppVersion: '1.0.0',
						description: 'd'
					}
				} as Record<string, Record<string, unknown>>,
				async uninstallPlugin(id: string): Promise<void> {
					if (id === 'failing-missing-meta') {
						throw new Error('simulated uninstall failure');
					}
					groupUninstalled.push(id);
				}
			}
		};
		const groupModal = {
			modalKind: 'community' as const,
			app: groupApp,
			searchInit: false,
			cancelPendingCommunityWork(): void {},
			async onOpen(): Promise<void> {
				reopenCount++;
			},
			plugin: {
				isUnloading: () => false,
				trackModal: () => true,
				untrackModal: () => {},
				saveSettings: async () => {},
				installedUpdate: async () => {},
				getLength: () => {},
				settings: {
					unofficialPluginRepos: {} as Record<string, string>,
					unofficialPluginZipMode: {} as Record<string, boolean>,
					installed: {},
					commPlugins: {
						'dev-git': {
							id: 'dev-git',
							name: 'Dev Git Plugin',
							groupCommInfo: { groupIndices: [1] }
						},
						'dev-pkg': {
							id: 'dev-pkg',
							name: 'Dev Pkg Plugin',
							groupCommInfo: { groupIndices: [1] }
						},
						'normal-plugin': {
							id: 'normal-plugin',
							name: 'Normal Plugin',
							groupCommInfo: { groupIndices: [1] }
						},
						// Entry present in group but with missing name (tests commPlugins[id]?.name ?? id fallback)
						'failing-missing-meta': {
							id: 'failing-missing-meta',
							name: undefined,
							groupCommInfo: { groupIndices: [1] }
						}
					}
				}
			}
		};

		// 4a. User cancels dev-plugin confirmation: dev plugins skipped, normal uninstalled, missing-name error safe
		testGlobals.__qpsTestNotices = [];
		testGlobals.__qpsTestModalState.openedCount = 0;
		testGlobals.__qpsTestModalState.autoAction = (state) => {
			state.buttons[0].click?.(); // Click Cancel
		};
		await groups.uninstallAllPluginsInGroup(groupModal, 1);
		assert.equal(
			testGlobals.__qpsTestModalState.openedCount,
			1,
			'group uninstall must prompt only once for all dev plugins'
		);
		assert.match(testGlobals.__qpsTestModalState.lastMessage, /Dev Git Plugin, Dev Pkg Plugin/);
		assert.deepEqual(
			groupUninstalled,
			['normal-plugin'],
			'canceling must skip dev plugins and still uninstall non-dev plugins'
		);
		assert.ok(testGlobals.__qpsTestNotices.includes('Normal Plugin uninstalled'));
		assert.ok(testGlobals.__qpsTestNotices.includes('2 development plugins skipped.'));
		assert.ok(
			testGlobals.__qpsTestNotices.includes(
				'Failed to uninstall failing-missing-meta: simulated uninstall failure'
			),
			'missing commPlugins name must safely fall back to plugin id'
		);
		assert.ok(!testGlobals.__qpsTestNotices.some((n) => n.includes('Dev Git Plugin uninstalled')));
		assert.equal(reopenCount, 1);

		// 4b. User confirms dev-plugin confirmation: all plugins (including dev) uninstalled, no skipped notice
		groupUninstalled.length = 0;
		testGlobals.__qpsTestNotices = [];
		testGlobals.__qpsTestModalState.openedCount = 0;
		testGlobals.__qpsTestModalState.autoAction = (state) => {
			state.buttons[1].click?.(); // Click Confirm (Warning)
		};
		await groups.uninstallAllPluginsInGroup(groupModal, 1);
		assert.equal(testGlobals.__qpsTestModalState.openedCount, 1);
		assert.deepEqual(groupUninstalled, ['dev-git', 'dev-pkg', 'normal-plugin']);
		assert.ok(!testGlobals.__qpsTestNotices.some((n) => n.includes('skipped')));

		// 4c. Normal-only group (no dev plugins) must prompt destructive confirmation before uninstalling
		const normalOnlyModal = {
			...groupModal,
			app: {
				...groupApp,
				plugins: {
					...groupApp.plugins,
					manifests: {
						'normal-plugin': groupApp.plugins.manifests['normal-plugin'],
						'quick-plugin-switcher': {
							id: 'quick-plugin-switcher',
							name: 'Quick Plugin Switcher',
							dir: '.obsidian/plugins/quick-plugin-switcher',
							author: '3C0D',
							version: '9.5.0',
							minAppVersion: '1.5.7',
							description: 'd'
						}
					}
				}
			},
			plugin: {
				...groupModal.plugin,
				settings: {
					...groupModal.plugin.settings,
					groupsComm: { 1: { name: 'Tools' }, 2: { name: 'Self only' } },
					commPlugins: {
						'normal-plugin': {
							id: 'normal-plugin',
							name: 'Normal Plugin',
							groupCommInfo: { groupIndices: [1] }
						},
						'quick-plugin-switcher': {
							id: 'quick-plugin-switcher',
							name: 'Quick Plugin Switcher',
							groupCommInfo: { groupIndices: [1, 2] }
						}
					}
				}
			}
		};
		groupUninstalled.length = 0;
		testGlobals.__qpsTestNotices = [];
		testGlobals.__qpsTestModalState.openedCount = 0;
		testGlobals.__qpsTestModalState.autoAction = (state) => {
			state.buttons[0].click?.(); // Cancel
		};
		await groups.uninstallAllPluginsInGroup(normalOnlyModal, 1);
		assert.equal(testGlobals.__qpsTestModalState.openedCount, 1);
		assert.match(testGlobals.__qpsTestModalState.lastMessage, /Uninstall 1 plugin from Tools\?/);
		assert.deepEqual(groupUninstalled, [], 'canceling normal group uninstall must abort');

		// Confirm uninstalls normal-plugin while skipping quick-plugin-switcher
		testGlobals.__qpsTestModalState.openedCount = 0;
		testGlobals.__qpsTestModalState.autoAction = (state) => {
			state.buttons[1].click?.(); // Confirm
		};
		await groups.uninstallAllPluginsInGroup(normalOnlyModal, 1);
		assert.equal(testGlobals.__qpsTestModalState.openedCount, 1);
		assert.deepEqual(groupUninstalled, ['normal-plugin']);
		assert.ok(
			testGlobals.__qpsTestNotices.some((n) => n.includes('Quick Plugin Switcher was skipped'))
		);

		// 4d. Group containing only QPS itself refuses without prompting
		groupUninstalled.length = 0;
		testGlobals.__qpsTestNotices = [];
		testGlobals.__qpsTestModalState.openedCount = 0;
		await groups.uninstallAllPluginsInGroup(normalOnlyModal, 2);
		assert.equal(testGlobals.__qpsTestModalState.openedCount, 0);
		assert.deepEqual(groupUninstalled, []);
		assert.ok(
			testGlobals.__qpsTestNotices.some((n) => n.includes('cannot uninstall itself'))
		);
	}

	// 5. Pre-install dev folder refusal, ZIP rollback unit check, and AddGitHubPluginModal rollback flows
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

	// Helper to create a valid plugin release ZIP containing package.json & node_modules
	const createZipBuffer = (manifestObj: Record<string, unknown>): ArrayBuffer => {
		const zipped = zipSync({
			'manifest.json': strToU8(JSON.stringify(manifestObj)),
			'main.js': strToU8('module.exports = {};'),
			'package.json': strToU8('{"name":"bundled-zip-plugin"}'),
			'node_modules/helper/index.js': strToU8('module.exports = 1;')
		});
		return zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength);
	};

	const setupGitHubMocks = (repo: string, manifestObj: Record<string, unknown>): void => {
		const zipBuf = createZipBuffer(manifestObj);
		const tag = String(manifestObj.version);
		const downloadUrl = `https://github.com/${repo}/releases/download/${tag}/plugin.zip`;
		testGlobals.__qpsTestRequestUrl = async ({ url }) => {
			if (url === `https://raw.githubusercontent.com/${repo}/HEAD/manifest.json`) {
				return { status: 200, json: manifestObj };
			}
			if (url === `https://api.github.com/repos/${repo}/releases/latest`) {
				return {
					status: 200,
					json: {
						tag_name: tag,
						draft: false,
						prerelease: false,
						assets: [
							{ name: 'plugin.zip', browser_download_url: downloadUrl, size: zipBuf.byteLength }
						]
					}
				};
			}
			if (url === `https://raw.githubusercontent.com/${repo}/${encodeURIComponent(tag)}/manifest.json`) {
				return { status: 200, json: manifestObj };
			}
			if (url === downloadUrl) {
				return { status: 200, arrayBuffer: zipBuf };
			}
			return { status: 404, json: {} };
		};
	};

	// 5a. AddGitHubPluginModal refuses to link repo/ZIP for an already-installed dev plugin
	{
		const modalPlugin = {
			isUnloading: () => false,
			trackModal: () => true,
			untrackModal: () => {},
			settings: {
				unofficialPluginRepos: {} as Record<string, string>,
				unofficialPluginZipMode: {} as Record<string, boolean>,
				commPlugins: {} as Record<string, unknown>,
				installed: {} as Record<string, unknown>
			},
			saveSettings: async () => {},
			installedUpdate: async () => {}
		};
		const devManifest = fakeApp.plugins.manifests['dev-git'];
		setupGitHubMocks('owner/dev-git', devManifest);
		testGlobals.__qpsTestNotices = [];
		const addModal = new secondaryModals.AddGitHubPluginModal(fakeApp, modalPlugin);
		await addModal.installFromRepository('owner/dev-git', '', '', true);
		assert.equal(modalPlugin.settings.unofficialPluginRepos['dev-git'], undefined);
		assert.equal(modalPlugin.settings.unofficialPluginZipMode['dev-git'], undefined);
		assert.ok(
			testGlobals.__qpsTestNotices.some((n) =>
				n.includes('is a local development plugin; GitHub repository and release ZIP settings were not saved')
			)
		);
	}

	// 5b. AddGitHubPluginModal fresh ZIP failure BEFORE manifest is loaded cleans up extracted folder (even with package.json/node_modules)
	{
		const manifestObj = {
			id: 'zip-fail-before-load',
			name: 'Zip Fail Before Load',
			author: 'a',
			version: '1.0.0',
			minAppVersion: '1.0.0',
			description: 'desc'
		};
		setupGitHubMocks('owner/zip-fail-before-load', manifestObj);
		const modalApp = {
			vault: { adapter: createAdapter() },
			plugins: {
				getPluginFolder: () => '.obsidian/plugins',
				manifests: {} as Record<string, Record<string, unknown>>,
				async loadManifests(): Promise<void> {
					throw new Error('loadManifests failed');
				},
				async uninstallPlugin(): Promise<void> {
					throw new Error('uninstallPlugin should not be called when manifest was not loaded');
				}
			}
		};
		const modalPlugin = {
			isUnloading: () => false,
			trackModal: () => true,
			untrackModal: () => {},
			settings: {
				unofficialPluginRepos: {} as Record<string, string>,
				unofficialPluginZipMode: {} as Record<string, boolean>,
				commPlugins: {} as Record<string, unknown>,
				installed: {} as Record<string, unknown>
			},
			saveSettings: async () => {},
			installedUpdate: async () => {}
		};
		const addModal = new secondaryModals.AddGitHubPluginModal(modalApp, modalPlugin);
		await addModal.installFromRepository('owner/zip-fail-before-load', '', '', true);
		const targetDir = path.join(vaultRoot, '.obsidian/plugins/zip-fail-before-load');
		assert.equal(
			fs.existsSync(targetDir),
			false,
			'freshly extracted ZIP folder containing package.json/node_modules must be removed on failure'
		);
		assert.equal(modalPlugin.settings.unofficialPluginRepos['zip-fail-before-load'], undefined);
		assert.equal(modalPlugin.settings.unofficialPluginZipMode['zip-fail-before-load'], undefined);
	}

	// 5c. AddGitHubPluginModal fresh ZIP failure AFTER manifest is loaded rolls back via uninstallPluginAndClearSource(allowDevelopment: true)
	{
		const manifestObj = {
			id: 'zip-fail-after-load',
			name: 'Zip Fail After Load',
			author: 'a',
			version: '1.0.0',
			minAppVersion: '1.0.0',
			description: 'desc'
		};
		setupGitHubMocks('owner/zip-fail-after-load', manifestObj);
		const rolledBackIds: string[] = [];
		const targetRel = '.obsidian/plugins/zip-fail-after-load';
		const modalApp = {
			vault: { adapter: createAdapter() },
			plugins: {
				getPluginFolder: () => '.obsidian/plugins',
				manifests: {} as Record<string, Record<string, unknown>>,
				async loadManifests(): Promise<void> {
					this.manifests['zip-fail-after-load'] = { ...manifestObj, dir: targetRel };
					throw new Error('post-load failure');
				},
				async uninstallPlugin(id: string): Promise<void> {
					rolledBackIds.push(id);
					delete this.manifests[id];
					fs.rmSync(path.join(vaultRoot, targetRel), { recursive: true, force: true });
				}
			}
		};
		const modalPlugin = {
			isUnloading: () => false,
			trackModal: () => true,
			untrackModal: () => {},
			settings: {
				unofficialPluginRepos: {} as Record<string, string>,
				unofficialPluginZipMode: {} as Record<string, boolean>,
				commPlugins: {} as Record<string, unknown>,
				installed: {} as Record<string, unknown>
			},
			saveSettings: async () => {},
			installedUpdate: async () => {},
			getLength: () => {}
		};
		const addModal = new secondaryModals.AddGitHubPluginModal(modalApp, modalPlugin);
		await addModal.installFromRepository('owner/zip-fail-after-load', '', '', true);
		assert.deepEqual(rolledBackIds, ['zip-fail-after-load']);
		assert.equal(fs.existsSync(path.join(vaultRoot, targetRel)), false);
		assert.equal(modalPlugin.settings.unofficialPluginRepos['zip-fail-after-load'], undefined);
		assert.equal(modalPlugin.settings.unofficialPluginZipMode['zip-fail-after-load'], undefined);
	}

	// 5d. AddGitHubPluginModal ZIP failure with a PRE-EXISTING folder never deletes or uninstalls it
	{
		const manifestObj = {
			id: 'zip-fail-preexisting',
			name: 'Zip Fail Preexisting',
			author: 'a',
			version: '1.0.0',
			minAppVersion: '1.0.0',
			description: 'desc'
		};
		const targetRel = '.obsidian/plugins/zip-fail-preexisting';
		const targetFull = path.join(vaultRoot, targetRel);
		fs.mkdirSync(targetFull, { recursive: true });
		fs.writeFileSync(path.join(targetFull, 'custom-user-file.txt'), 'keep me');
		setupGitHubMocks('owner/zip-fail-preexisting', manifestObj);
		let uninstallCalled = false;
		const modalApp = {
			vault: { adapter: createAdapter() },
			plugins: {
				getPluginFolder: () => '.obsidian/plugins',
				manifests: {} as Record<string, Record<string, unknown>>,
				async loadManifests(): Promise<void> {
					this.manifests['zip-fail-preexisting'] = { ...manifestObj, dir: targetRel };
					throw new Error('loadManifests failed on pre-existing folder');
				},
				async uninstallPlugin(): Promise<void> {
					uninstallCalled = true;
				}
			}
		};
		const modalPlugin = {
			isUnloading: () => false,
			trackModal: () => true,
			untrackModal: () => {},
			settings: {
				unofficialPluginRepos: {} as Record<string, string>,
				unofficialPluginZipMode: {} as Record<string, boolean>,
				commPlugins: {} as Record<string, unknown>,
				installed: {} as Record<string, unknown>
			},
			saveSettings: async () => {},
			installedUpdate: async () => {}
		};
		const addModal = new secondaryModals.AddGitHubPluginModal(modalApp, modalPlugin);
		await addModal.installFromRepository('owner/zip-fail-preexisting', '', '', true);
		assert.equal(uninstallCalled, false, 'pre-existing folder must never be uninstalled on rollback');
		assert.equal(
			fs.existsSync(path.join(targetFull, 'custom-user-file.txt')),
			true,
			'pre-existing folder and user files must remain intact on rollback'
		);
	}

	// Direct removePluginFolderAfterFailedZipInstall guard check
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

	// 6. Dev plugin with matching official repo is still never classified as official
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

	// 7. togglePlugin records Obsidian's real state, also when the operation fails
	{
		const loaded = new Set<string>();
		const failures = { enable: false, disable: false };
		const toggleApp = {
			plugins: {
				getPlugin(id: string): unknown {
					return loaded.has(id) ? { id } : null;
				},
				async enablePluginAndSave(id: string): Promise<void> {
					if (failures.enable) throw new Error('simulated enable failure');
					loaded.add(id);
				},
				async enablePlugin(id: string): Promise<void> {
					if (failures.enable) throw new Error('simulated enable failure');
					loaded.add(id);
				},
				async disablePluginAndSave(id: string): Promise<void> {
					if (failures.disable) throw new Error('simulated disable failure');
					loaded.delete(id);
				}
			}
		};
		const toggled = {
			id: 'toggle-me',
			name: 'Toggle Me',
			enabled: false,
			delayed: false,
			time: 0,
			dir: '.obsidian/plugins/toggle-me'
		};
		let saves = 0;
		const toggleModal = {
			app: toggleApp,
			plugin: {
				settings: { installed: { 'toggle-me': toggled } },
				isUnloading: () => false,
				trackModal: () => true,
				untrackModal: () => {},
				cancelDelayedPluginEnable(): void {},
				getLength(): void {},
				async saveSettings(): Promise<void> {
					saves++;
				}
			},
			async onOpen(): Promise<void> {}
		};

		await modalUtils.togglePlugin(toggleModal, toggled);
		assert.equal(toggled.enabled, true, 'a successful enable is recorded');
		assert.equal(saves, 1, 'the settings are saved and the modal refreshed');

		await modalUtils.togglePlugin(toggleModal, toggled);
		assert.equal(toggled.enabled, false, 'a successful disable is recorded');

		toggled.enabled = false;
		failures.enable = true;
		testGlobals.__qpsTestNotices = [];
		await modalUtils.togglePlugin(toggleModal, toggled);
		failures.enable = false;
		assert.equal(toggled.enabled, false, 'a failed enable does not mark the plugin enabled');
		assert.ok(
			testGlobals.__qpsTestNotices.some((notice) => notice.includes('Could not enable Toggle Me')),
			'the failure is reported to the user'
		);

		// Obsidian keeps the plugin loaded when disabling fails: QPS must keep it enabled.
		loaded.add('toggle-me');
		toggled.enabled = true;
		failures.disable = true;
		await modalUtils.togglePlugin(toggleModal, toggled);
		failures.disable = false;
		assert.equal(toggled.enabled, true, 'a failed disable does not mark the plugin disabled');
	}

	// 8. Temporary switches change only the runtime state. The saved startup state and QPS
	// settings stay untouched; Clear and a regular toggle both remove the session marker.
	{
		const createTemporaryHarness = (initialEnabled: boolean) => {
			const loaded = new Set<string>();
			const savedForStartup = new Set<string>();
			if (initialEnabled) {
				loaded.add('temporary-me');
				savedForStartup.add('temporary-me');
			}
			const calls: string[] = [];
			const item = {
				id: 'temporary-me',
				name: 'Temporary Me',
				enabled: initialEnabled,
				delayed: false,
				time: 0,
				dir: '.obsidian/plugins/temporary-me'
			};
			let saves = 0;
			const owner = {
				settings: { installed: { 'temporary-me': item } },
				isUnloading: () => false,
				trackModal: () => true,
				untrackModal: () => {},
				cancelDelayedPluginEnable(): void {},
				getLength(): void {},
				async saveSettings(): Promise<void> {
					saves++;
				}
			};
			const app = {
				plugins: {
					getPlugin(id: string): unknown {
						return loaded.has(id) ? { id } : null;
					},
					async enablePluginAndSave(id: string): Promise<void> {
						calls.push('enableAndSave');
						loaded.add(id);
						savedForStartup.add(id);
					},
					async disablePluginAndSave(id: string): Promise<void> {
						calls.push('disableAndSave');
						loaded.delete(id);
						savedForStartup.delete(id);
					},
					async enablePlugin(id: string): Promise<void> {
						calls.push('enable');
						loaded.add(id);
					},
					async disablePlugin(id: string): Promise<void> {
						calls.push('disable');
						loaded.delete(id);
					}
				}
			};
			const modal = {
				app,
				plugin: owner,
				async onOpen(): Promise<void> {}
			};
			return { loaded, savedForStartup, calls, item, owner, modal, get saves() { return saves; } };
		};

		for (const { initialEnabled, desiredEnabled } of [
			{ initialEnabled: false, desiredEnabled: true },
			{ initialEnabled: true, desiredEnabled: false }
		]) {
			const harness = createTemporaryHarness(initialEnabled);
			await modalUtils.temporarySwitchPlugin(
				harness.modal,
				harness.item,
				desiredEnabled
			);
			assert.deepEqual(
				harness.calls,
				[desiredEnabled ? 'enable' : 'disable'],
				'only the non-persisting Obsidian method is called'
			);
			assert.equal(
				harness.loaded.has('temporary-me'),
				desiredEnabled,
				'the requested state applies now'
			);
			assert.equal(
				harness.savedForStartup.has('temporary-me'),
				initialEnabled,
				'the saved startup state remains unchanged'
			);
			assert.equal(harness.item.enabled, initialEnabled);
			assert.equal(
				temporarySwitch.getEffectivePluginEnabled(harness.owner, harness.item),
				desiredEnabled,
				'the toggle, counters and filters use the runtime state'
			);
			assert.equal(
				temporarySwitch.getTemporarySwitchState(harness.owner, 'temporary-me'),
				desiredEnabled,
				'the red temporary state exposes the current runtime value, including false'
			);
			assert.equal(harness.saves, 0, 'a temporary switch does not save QPS settings');
		}

		const clearHarness = createTemporaryHarness(true);
		await modalUtils.temporarySwitchPlugin(clearHarness.modal, clearHarness.item, false);
		await modalUtils.clearTemporarySwitch(clearHarness.modal, clearHarness.item);
		assert.deepEqual(clearHarness.calls, ['disable', 'enable']);
		assert.equal(clearHarness.loaded.has('temporary-me'), true);
		assert.equal(clearHarness.savedForStartup.has('temporary-me'), true);
		assert.equal(clearHarness.item.enabled, true);
		assert.equal(clearHarness.saves, 0, 'Clear does not need to save the restored state');
		assert.equal(
			temporarySwitch.getTemporarySwitchState(clearHarness.owner, 'temporary-me'),
			undefined,
			'clearing restores the saved startup state and removes the temporary marker'
		);

		const regularToggleHarness = createTemporaryHarness(false);
		await modalUtils.temporarySwitchPlugin(
			regularToggleHarness.modal,
			regularToggleHarness.item,
			true
		);
		await modalUtils.togglePlugin(regularToggleHarness.modal, regularToggleHarness.item);
		assert.deepEqual(regularToggleHarness.calls, ['enable', 'disableAndSave']);
		assert.equal(regularToggleHarness.loaded.has('temporary-me'), false);
		assert.equal(regularToggleHarness.savedForStartup.has('temporary-me'), false);
		assert.equal(regularToggleHarness.item.enabled, false);
		assert.equal(regularToggleHarness.saves, 1, 'only the regular toggle saves QPS settings');
		assert.equal(
			temporarySwitch.getTemporarySwitchState(regularToggleHarness.owner, 'temporary-me'),
			undefined,
			'a regular toggle exits temporary mode and performs a classic saved toggle'
		);
	}

	// 8. Temporary switch and runtime-only state preserved across updates, replacements, and delay updates.
	{
		const makeRuntimeHarness = (options: {
			id: string;
			savedEnabled: boolean;
			runtimeEnabled: boolean;
			tempState?: boolean;
			version?: string;
			useZip?: boolean;
			repo?: string;
			official?: boolean;
			failLoadManifests?: boolean;
			failInstall?: boolean;
			failReload?: boolean;
			obsidianEnablesOnInstall?: boolean;
		}) => {
			const { id } = options;
			const dirRel = `.obsidian/plugins/${id}`;
			const dirFull = path.join(vaultRoot, dirRel);
			fs.mkdirSync(dirFull, { recursive: true });
			fs.writeFileSync(
				path.join(dirFull, 'manifest.json'),
				JSON.stringify({ id, name: id, author: 'dev', version: options.version ?? '1.0.0', minAppVersion: '1.0.0', description: 'desc' })
			);
			fs.writeFileSync(path.join(dirFull, 'main.js'), 'module.exports = { v: 1 };');
			const loaded = new Set<string>(options.runtimeEnabled ? [id] : []);
			const events: string[] = [];
			const item: any = {
				id,
				name: id,
				author: 'dev',
				version: options.version ?? '1.0.0',
				dir: dirRel,
				enabled: options.savedEnabled,
				delayed: false,
				time: 0,
				toUpdate: true,
				groupInfo: { hidden: false, groupIndices: [], groupWasEnabled: false }
			};
			const plugin: any = {
				isUnloading: () => false,
				saveSettings: async () => { events.push('saveSettings'); },
				getLength: () => {},
				settings: {
					installed: { [id]: item },
					commPlugins: options.official ? { [id]: { id, name: id, repo: options.repo ?? `owner/${id}` } } : {},
					unofficialPluginRepos: options.official ? {} : { [id]: options.repo ?? `owner/${id}` },
					unofficialPluginZipMode: options.useZip ? { [id]: true } : {}
				},
				installedUpdate: async () => {
					events.push(`installedUpdate:loaded=${loaded.has(id)}:temp=${String(temporarySwitch.getTemporarySwitchState(plugin, id))}`);
					// Mirror real main.ts drift check: must never flip saved enabled when temp state is intact or runtime restored!
					if (temporarySwitch.getTemporarySwitchState(plugin, id) === undefined && loaded.has(id) !== item.enabled) {
						item.enabled = loaded.has(id);
					}
				}
			};
			if (options.tempState !== undefined) {
				temporarySwitch.setTemporarySwitchState(plugin, id, options.tempState);
			}
			const app: any = {
				vault: { adapter: createAdapter() },
				plugins: {
					getPluginFolder: () => '.obsidian/plugins',
					manifests: {
						[id]: { id, name: id, author: 'dev', version: options.version ?? '1.0.0', minAppVersion: '1.0.0', description: 'desc', dir: dirRel }
					},
					getPlugin: (pluginId: string) => (loaded.has(pluginId) ? { pluginId } : null),
					disablePlugin: async (pluginId: string) => {
						events.push('disable');
						loaded.delete(pluginId);
					},
					enablePlugin: async (pluginId: string) => {
						events.push('enable');
						if (options.failReload) throw new Error('simulated reload error');
						loaded.add(pluginId);
					},
					disablePluginAndSave: async (pluginId: string) => {
						events.push('disableAndSave');
						temporarySwitch.clearTemporarySwitchState(plugin, pluginId);
						loaded.delete(pluginId);
					},
					enablePluginAndSave: async (pluginId: string) => {
						events.push('enableAndSave');
						temporarySwitch.clearTemporarySwitchState(plugin, pluginId);
						loaded.add(pluginId);
					},
					loadManifests: async () => {
						events.push('loadManifests');
						if (options.failLoadManifests) throw new Error('simulated loadManifests error');
					},
					installPlugin: async (_repo: string, version: string, manifest: any) => {
						events.push(`installPlugin:${version}`);
						if (options.failInstall) throw new Error('simulated install error');
						app.plugins.manifests[id] = { ...manifest, dir: dirRel };
						if (options.obsidianEnablesOnInstall) loaded.add(id);
					}
				}
			};
			const modal: any = {
				app,
				plugin,
				containerEl: { isConnected: false },
				contentEl: { empty() {} },
				modalEl: { querySelector: () => null },
				async onOpen() {},
				close() {}
			};
			return { app, plugin, modal, item, loaded, events };
		};

		// 8a. Unofficial ZIP update on temporarily enabled plugin uses disable/enable (no *AndSave) and keeps temp state.
		{
			const nextManifest = { id: 'zip-temp-on', name: 'zip-temp-on', author: 'dev', version: '2.0.0', minAppVersion: '1.0.0', description: 'desc' };
			setupGitHubMocks('owner/zip-temp-on', nextManifest);
			const h = makeRuntimeHarness({ id: 'zip-temp-on', savedEnabled: false, runtimeEnabled: true, tempState: true, useZip: true });
			await pluginUpdates.updateUnofficialPlugin(h.modal, h.item);
			assert.equal(h.events.includes('disableAndSave'), false);
			assert.equal(h.events.includes('enableAndSave'), false);
			assert.deepEqual(h.events.slice(0, 4), ['disable', 'loadManifests', 'enable', 'installedUpdate:loaded=true:temp=true']);
			assert.equal(h.loaded.has('zip-temp-on'), true);
			assert.equal(h.item.enabled, false);
			assert.equal(temporarySwitch.getTemporarySwitchState(h.plugin, 'zip-temp-on'), true);
		}

		// 8b. Unofficial ZIP update failure rollback restores temp-enabled plugin without *AndSave.
		{
			const nextManifest = { id: 'zip-temp-fail', name: 'zip-temp-fail', author: 'dev', version: '2.0.0', minAppVersion: '1.0.0', description: 'desc' };
			setupGitHubMocks('owner/zip-temp-fail', nextManifest);
			const h = makeRuntimeHarness({ id: 'zip-temp-fail', savedEnabled: false, runtimeEnabled: true, tempState: true, useZip: true, failLoadManifests: true });
			await pluginUpdates.updateUnofficialPlugin(h.modal, h.item);
			assert.equal(h.events.includes('disableAndSave'), false);
			assert.equal(h.events.includes('enableAndSave'), false);
			assert.deepEqual(h.events, ['disable', 'loadManifests', 'enable', 'saveSettings']);
			assert.equal(h.loaded.has('zip-temp-fail'), true);
			assert.equal(h.item.enabled, false);
			assert.equal(temporarySwitch.getTemporarySwitchState(h.plugin, 'zip-temp-fail'), true);
		}

		// 8c. If reload fails on a temp-enabled plugin (falling back to saved disabled), temporary badge clears truthfully.
		{
			const nextManifest = { id: 'zip-reload-fail', name: 'zip-reload-fail', author: 'dev', version: '2.0.0', minAppVersion: '1.0.0', description: 'desc' };
			setupGitHubMocks('owner/zip-reload-fail', nextManifest);
			const h = makeRuntimeHarness({ id: 'zip-reload-fail', savedEnabled: false, runtimeEnabled: true, tempState: true, useZip: true, failReload: true });
			const prevErr = console.error;
			console.error = () => {};
			try {
				await pluginUpdates.updateUnofficialPlugin(h.modal, h.item);
			} finally {
				console.error = prevErr;
			}
			assert.equal(h.loaded.has('zip-reload-fail'), false);
			assert.equal(h.item.enabled, false);
			assert.equal(temporarySwitch.getTemporarySwitchState(h.plugin, 'zip-reload-fail'), undefined);
		}

		// 8d. Unofficial non-ZIP update on temporarily disabled plugin disables again if Obsidian re-enabled it during installPlugin.
		{
			const nextManifest = { id: 'nonzip-temp-off', name: 'nonzip-temp-off', author: 'dev', version: '2.0.0', minAppVersion: '1.0.0', description: 'desc' };
			setupGitHubMocks('owner/nonzip-temp-off', nextManifest);
			const h = makeRuntimeHarness({ id: 'nonzip-temp-off', savedEnabled: true, runtimeEnabled: false, tempState: false, useZip: false, obsidianEnablesOnInstall: true });
			await pluginUpdates.updateUnofficialPlugin(h.modal, h.item);
			assert.equal(h.events.includes('disableAndSave'), false);
			assert.equal(h.events.includes('enableAndSave'), false);
			assert.deepEqual(h.events.slice(0, 3), ['installPlugin:2.0.0', 'disable', 'installedUpdate:loaded=false:temp=false']);
			assert.equal(h.loaded.has('nonzip-temp-off'), false);
			assert.equal(h.item.enabled, true);
			assert.equal(temporarySwitch.getTemporarySwitchState(h.plugin, 'nonzip-temp-off'), false);
		}

		// 8e. Official update (updatePlugin) reloads temp-enabled, keeps temp-disabled off, and restores before installedUpdate().
		{
			const setupOfficialMock = (id: string, version: string) => {
				const repo = `owner/${id}`;
				const manifestObj = { id, name: id, author: 'dev', version, minAppVersion: '1.0.0', description: 'desc' };
				testGlobals.__qpsTestRequestUrl = async ({ url }) => {
					if (url.includes(`/${repo}/HEAD/manifest.json`)) return { status: 200, json: manifestObj };
					if (url.includes(`/${repo}/releases/tag/${version}`)) return { status: 200, json: {} };
					return { status: 404, json: {} };
				};
			};
			setupOfficialMock('off-temp-on', '2.0.0');
			const hOn = makeRuntimeHarness({ id: 'off-temp-on', savedEnabled: false, runtimeEnabled: true, tempState: true, official: true });
			await pluginUpdates.updatePlugin(hOn.modal, hOn.item, hOn.plugin.settings.commPlugins);
			assert.deepEqual(hOn.events, ['disable', 'installPlugin:2.0.0', 'enable', 'installedUpdate:loaded=true:temp=true', 'saveSettings']);
			assert.equal(hOn.item.enabled, false);
			assert.equal(temporarySwitch.getTemporarySwitchState(hOn.plugin, 'off-temp-on'), true);

			setupOfficialMock('off-temp-off', '2.0.0');
			const hOff = makeRuntimeHarness({ id: 'off-temp-off', savedEnabled: true, runtimeEnabled: false, tempState: false, official: true, obsidianEnablesOnInstall: true });
			await pluginUpdates.updatePlugin(hOff.modal, hOff.item, hOff.plugin.settings.commPlugins);
			assert.deepEqual(hOff.events, ['installPlugin:2.0.0', 'disable', 'installedUpdate:loaded=false:temp=false', 'saveSettings']);
			assert.equal(hOff.item.enabled, true);
			assert.equal(temporarySwitch.getTemporarySwitchState(hOff.plugin, 'off-temp-off'), false);

			setupOfficialMock('off-normal-fail', '2.0.0');
			const hFail = makeRuntimeHarness({ id: 'off-normal-fail', savedEnabled: true, runtimeEnabled: true, official: true, failInstall: true });
			await pluginUpdates.updatePlugin(hFail.modal, hFail.item, hFail.plugin.settings.commPlugins);
			assert.deepEqual(hFail.events, ['disable', 'installPlugin:2.0.0', 'enable', 'saveSettings']);
			assert.equal(hFail.item.enabled, true);
			assert.equal(hFail.loaded.has('off-normal-fail'), true);
		}

		// 8f. installPluginFromRepository(allowReplace: true) unloads & reloads in memory without *AndSave (ZIP & failure rollback).
		{
			const h = makeRuntimeHarness({ id: 'replace-zip', savedEnabled: false, runtimeEnabled: true, tempState: true, useZip: true });
			const nextManifest = { id: 'replace-zip', name: 'replace-zip', author: 'other', version: '2.0.0', minAppVersion: '1.0.0', description: 'desc' };
			await modalUtils.installPluginFromRepository(
				{ app: h.app, plugin: h.plugin },
				'other/replace-zip',
				nextManifest,
				'unofficial',
				{
					allowReplace: true,
					useReleaseZip: true,
					installer: async () => { h.events.push('extractZip'); }
				}
			);
			assert.deepEqual(h.events, ['saveSettings', 'disable', 'extractZip', 'enable', 'installedUpdate:loaded=true:temp=true']);
			assert.equal(h.loaded.has('replace-zip'), true);
			assert.equal(h.item.enabled, false);
			assert.equal(temporarySwitch.getTemporarySwitchState(h.plugin, 'replace-zip'), true);

			const hFail = makeRuntimeHarness({ id: 'replace-fail', savedEnabled: false, runtimeEnabled: true, tempState: true });
			await assert.rejects(() =>
				modalUtils.installPluginFromRepository(
					{ app: hFail.app, plugin: hFail.plugin },
					'other/replace-fail',
					{ id: 'replace-fail', name: 'replace-fail', author: 'other', version: '2.0.0', minAppVersion: '1.0.0', description: 'desc' },
					'unofficial',
					{ allowReplace: true, installer: async () => { throw new Error('replace failed'); } }
				)
			);
			assert.deepEqual(hFail.events, ['saveSettings', 'disable', 'enable']);
			assert.equal(hFail.loaded.has('replace-fail'), true);
			assert.equal(temporarySwitch.getTemporarySwitchState(hFail.plugin, 'replace-fail'), true);
		}

		// 8g. delayedReEnable does not wake a temporarily disabled plugin and keeps its temporary switch intact.
		{
			const h = makeRuntimeHarness({ id: 'delay-temp-off', savedEnabled: true, runtimeEnabled: false, tempState: false });
			await modalUtils.delayedReEnable(h.modal, 'delay-temp-off');
			assert.deepEqual(h.events, ['disableAndSave']);
			assert.equal(h.loaded.has('delay-temp-off'), false);
			assert.equal(h.item.enabled, true);
			assert.equal(temporarySwitch.getTemporarySwitchState(h.plugin, 'delay-temp-off'), false);
		}
		console.log('9 runtime/temporary-switch preservation scenarios passed.');
	}

	// Electron returns an empty string on success, an error string on failure.
	for (const configDir of ['.obsidian', '.custom-config']) {
		for (const outcome of ['success', 'error-string', 'rejection', 'fallback-failure']) {
			const opened: string[] = [];
			const previousWindow: TestHarnessGlobals['window'] = testGlobals.window;
			const previousWarn = console.warn;
			const beforeNotices = testGlobals.__qpsTestNotices.length;
			testGlobals.window = Object.assign({}, previousWindow, { electron: { remote: { shell: {
				openPath: async (target: string): Promise<string> => {
					opened.push(target);
					if (opened.length === 1) {
						if (outcome === 'success') return '';
						if (outcome === 'rejection') throw new Error('expected failure');
						return 'could not open';
					}
					return outcome === 'fallback-failure' ? 'fallback failed' : '';
				}
			} } } });
			console.warn = () => {};
			try {
				await modalUtils.openDirectoryInFileManager({ app: { vault: {
					configDir,
					adapter: { getFullPath: (relative: string) => '/vault/' + relative }
				} } }, { dir: 'external/plugin-directory' });
			} finally {
				console.warn = previousWarn;
				testGlobals.window = previousWindow;
			}
			assert.deepEqual(opened, outcome === 'success'
				? ['/vault/external/plugin-directory']
				: ['/vault/external/plugin-directory', `/vault/${configDir}/plugins`]);
			assert.equal(testGlobals.__qpsTestNotices.length, beforeNotices + (outcome === 'fallback-failure' ? 1 : 0));
		}
	}
	console.log('8 file-manager directory/fallback scenarios passed.');

	console.log('Development plugin protection tests passed.');
} finally {
	fs.rmSync(tmpDir, { recursive: true, force: true });
}
