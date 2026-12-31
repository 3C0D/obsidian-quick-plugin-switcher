/**
 * Release ZIP installation tests.
 *
 * Covers the files a plugin release ZIP may write into the plugin folder: plugin state
 * files (data.json, community-catalog.json) must never be overwritten, and the existing
 * rollback of the core plugin files must keep working.
 *
 * Run with: yarn tsx --test tests/plugin-zip.test.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { strToU8, zipSync } from 'fflate';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qps-plugin-zip-test-'));
const vaultRoot = path.join(tmpDir, 'vault');
const bundleDir = path.join(tmpDir, 'bundle');
const pluginDir = '.obsidian/plugins/zip-tested-plugin';
const pluginRoot = path.join(vaultRoot, pluginDir);

const warnings: string[] = [];
const originalWarn = console.warn;
console.warn = (...args: unknown[]): void => {
	warnings.push(args.map(String).join(' '));
};

try {
	await build({
		entryPoints: ['src/plugin_zip.ts'],
		outdir: bundleDir,
		bundle: true,
		format: 'esm',
		platform: 'node',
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
							export function normalizePath(value) {
								return String(value)
									.replace(/[\\\\/]+/g, '/')
									.replace(/^\\/+|\\/+$/g, '');
							}
						`,
						loader: 'js'
					}));
				}
			}
		]
	});
	const pluginZip = await import(
		pathToFileURL(path.join(bundleDir, 'plugin_zip.js')).href
	).then((module) => module.default ?? module);

	/** Filesystem-backed adapter, with an injectable write failure. */
	const createAdapter = (): Record<string, unknown> => ({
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
			if (adapterState.failOnWrite?.(relPath)) {
				throw new Error(`simulated write failure for ${relPath}`);
			}
			const full = path.join(vaultRoot, relPath);
			fs.mkdirSync(path.dirname(full), { recursive: true });
			fs.writeFileSync(full, Buffer.from(data));
		},
		async readBinary(relPath: string): Promise<ArrayBuffer> {
			const buffer = fs.readFileSync(path.join(vaultRoot, relPath));
			return buffer.buffer.slice(
				buffer.byteOffset,
				buffer.byteOffset + buffer.byteLength
			);
		},
		async remove(relPath: string): Promise<void> {
			fs.rmSync(path.join(vaultRoot, relPath), { force: true });
		},
		async rmdir(relPath: string): Promise<void> {
			fs.rmSync(path.join(vaultRoot, relPath), { recursive: true, force: true });
		}
	});

	const adapterState: { failOnWrite?: (relPath: string) => boolean } = {};
	const createApp = (manifestDir?: string): Record<string, unknown> => ({
		vault: { adapter: createAdapter() },
		plugins: {
			getPluginFolder: () => '.obsidian/plugins',
			manifests: manifestDir
				? { 'zip-tested-plugin': { id: 'zip-tested-plugin', dir: manifestDir } }
				: {}
		}
	});

	const manifest = {
		id: 'zip-tested-plugin',
		name: 'Zip Tested Plugin',
		author: 'tester',
		version: '2.0.0',
		minAppVersion: '1.0.0',
		description: 'used by the ZIP tests'
	};

	const readPluginFile = (relativePath: string): string =>
		fs.readFileSync(path.join(pluginRoot, relativePath), 'utf8');
	const pluginFileExists = (relativePath: string): boolean =>
		fs.existsSync(path.join(pluginRoot, relativePath));

	/** Reinstalls the "already installed" plugin folder with its user state. */
	const resetInstalledPlugin = (): void => {
		fs.rmSync(pluginRoot, { recursive: true, force: true });
		fs.mkdirSync(path.join(pluginRoot, 'assets'), { recursive: true });
		fs.mkdirSync(path.join(pluginRoot, 'node_modules', 'helper'), { recursive: true });
		fs.writeFileSync(path.join(pluginRoot, 'main.js'), 'module.exports = "1.0.0";');
		fs.writeFileSync(
			path.join(pluginRoot, 'manifest.json'),
			`${JSON.stringify({ ...manifest, version: '1.0.0' }, null, 2)}\n`
		);
		fs.writeFileSync(path.join(pluginRoot, 'styles.css'), '/* 1.0.0 */');
		fs.writeFileSync(
			path.join(pluginRoot, 'data.json'),
			'{"settings":"user","keep":true}'
		);
		fs.writeFileSync(
			path.join(pluginRoot, 'community-catalog.json'),
			'{"version":1,"fetchedAt":1,"pluginIds":["a"],"plugins":{"a":{"id":"a"}}}'
		);
		fs.writeFileSync(path.join(pluginRoot, 'assets', 'logo.png'), 'old-logo');
		fs.writeFileSync(
			path.join(pluginRoot, 'node_modules', 'helper', 'index.js'),
			'module.exports = 1;'
		);
	};

	const createZip = (entries: Record<string, Uint8Array>): ArrayBuffer => {
		const zipped = zipSync(entries);
		return zipped.buffer.slice(
			zipped.byteOffset,
			zipped.byteOffset + zipped.byteLength
		) as ArrayBuffer;
	};

	const archiveEntries = (): Record<string, Uint8Array> => ({
		'manifest.json': strToU8(JSON.stringify(manifest)),
		'main.js': strToU8('module.exports = "2.0.0";'),
		'styles.css': strToU8('/* 2.0.0 */'),
		'assets/logo.png': strToU8('new-logo'),
		// A release ZIP that ships plugin state must never replace the installed one.
		'data.json': strToU8('{"settings":"from-the-zip","keep":false}'),
		'community-catalog.json': strToU8('{"version":1,"pluginIds":[],"plugins":{}}')
	});

	// 1. preparePluginReleaseArchive drops root plugin state files, whatever their case
	{
		resetInstalledPlugin();
		const prepared = pluginZip.preparePluginReleaseArchive(
			createZip(archiveEntries()),
			manifest
		);
		const relativePaths = prepared
			.map((file: { relativePath: string }) => file.relativePath)
			.sort();

		assert.deepEqual(relativePaths, ['assets/logo.png', 'main.js', 'styles.css']);
		assert.ok(
			!relativePaths.some((relativePath) => relativePath.toLowerCase() === 'data.json'),
			'data.json must not be part of the extracted files'
		);
		assert.ok(
			!relativePaths.some(
				(relativePath) => relativePath.toLowerCase() === 'community-catalog.json'
			),
			'community-catalog.json must not be part of the extracted files'
		);
		assert.ok(
			warnings.some((warning) => warning.includes('Ignored plugin state file')),
			'the ignored files are reported in the console'
		);
	}

	// 2. A nested file named data.json is an ordinary resource and stays installable
	{
		const zip = createZip({
			...archiveEntries(),
			'assets/data.json': strToU8('{"nested":true}'),
			'sub/community-catalog.json': strToU8('{"nested":true}')
		});
		const prepared = pluginZip.preparePluginReleaseArchive(zip, manifest);
		const relativePaths = prepared
			.map((file: { relativePath: string }) => file.relativePath)
			.sort();
		assert.deepEqual(relativePaths, [
			'assets/data.json',
			'assets/logo.png',
			'main.js',
			'styles.css',
			'sub/community-catalog.json'
		]);
	}

	// 2c. A ZIP nested in a single folder is resolved against that folder: its root
	// data.json is a plugin state file, not a resource
	{
		const zip = createZip({
			'zip-tested-plugin/manifest.json': strToU8(JSON.stringify(manifest)),
			'zip-tested-plugin/main.js': strToU8('module.exports = "2.0.0";'),
			'zip-tested-plugin/data.json': strToU8('{"settings":"nested-root"}'),
			'zip-tested-plugin/assets/data.json': strToU8('{"nested":true}')
		});
		const prepared = pluginZip.preparePluginReleaseArchive(zip, manifest);
		assert.deepEqual(
			prepared.map((file: { relativePath: string }) => file.relativePath).sort(),
			['assets/data.json', 'main.js']
		);
	}

	// 2b. An uppercase variant is ignored too (case-insensitive filesystems)
	{
		const { 'data.json': _lowercase, ...others } = archiveEntries();
		const zip = createZip({
			...others,
			'DATA.JSON': strToU8('{"settings":"uppercase"}')
		});
		const prepared = pluginZip.preparePluginReleaseArchive(zip, manifest);
		assert.deepEqual(
			prepared.map((file: { relativePath: string }) => file.relativePath).sort(),
			['assets/logo.png', 'main.js', 'styles.css']
		);

		resetInstalledPlugin();
		await pluginZip.extractPluginReleaseArchive(createApp(pluginDir), manifest, prepared);
		assert.equal(
			readPluginFile('data.json'),
			'{"settings":"user","keep":true}',
			'the settings survive an uppercase data.json in the ZIP'
		);
	}

	// 3. isProtectedPluginStateFile only protects the root of the plugin folder
	{
		assert.equal(pluginZip.isProtectedPluginStateFile('data.json'), true);
		assert.equal(pluginZip.isProtectedPluginStateFile('DATA.JSON'), true);
		assert.equal(pluginZip.isProtectedPluginStateFile('Data.json'), true);
		assert.equal(pluginZip.isProtectedPluginStateFile('community-catalog.json'), true);
		assert.equal(pluginZip.isProtectedPluginStateFile('Community-Catalog.JSON'), true);
		assert.equal(pluginZip.isProtectedPluginStateFile('assets/data.json'), false);
		assert.equal(
			pluginZip.isProtectedPluginStateFile('sub/community-catalog.json'),
			false
		);
		assert.equal(pluginZip.isProtectedPluginStateFile('main.js'), false);
		assert.equal(pluginZip.isProtectedPluginStateFile(''), false);
		assert.equal(pluginZip.isProtectedPluginStateFile('../data.json'), false);
		assert.equal(pluginZip.isProtectedPluginStateFile('/data.json'), false);
		assert.deepEqual([...pluginZip.PROTECTED_PLUGIN_STATE_FILES].sort(), [
			'community-catalog.json',
			'data.json'
		]);
	}

	// 4. A ZIP update keeps the user state byte for byte and still updates the plugin
	{
		resetInstalledPlugin();
		warnings.length = 0;
		const app = createApp(pluginDir);
		const zip = createZip(archiveEntries());
		const prepared = pluginZip.preparePluginReleaseArchive(zip, manifest);

		await pluginZip.extractPluginReleaseArchive(app, manifest, prepared);

		assert.equal(
			readPluginFile('data.json'),
			'{"settings":"user","keep":true}',
			'settings are untouched'
		);
		assert.equal(
			readPluginFile('community-catalog.json'),
			'{"version":1,"fetchedAt":1,"pluginIds":["a"],"plugins":{"a":{"id":"a"}}}',
			'the community catalog cache is untouched'
		);
		assert.equal(
			readPluginFile('main.js'),
			'module.exports = "2.0.0";',
			'the plugin is updated'
		);
		assert.equal(readPluginFile('styles.css'), '/* 2.0.0 */');
		assert.equal(readPluginFile('assets/logo.png'), 'new-logo');
		assert.equal(
			readPluginFile('node_modules/helper/index.js'),
			'module.exports = 1;',
			'files absent from the ZIP are left alone'
		);
		assert.equal(
			JSON.parse(readPluginFile('manifest.json')).version,
			'2.0.0',
			'the release manifest is restored'
		);
		assert.equal(
			fs
				.readdirSync(pluginRoot)
				.some((name) => name.toLowerCase() === 'data.json' && name !== 'data.json'),
			false,
			'no case-variant state file is created'
		);
	}

	// 5. Defense in depth: extract drops state files even when a caller did not filter them
	{
		resetInstalledPlugin();
		const app = createApp(pluginDir);
		await pluginZip.extractPluginReleaseArchive(app, manifest, [
			{ relativePath: 'data.json', data: strToU8('{"hijacked":true}') },
			{ relativePath: 'Community-Catalog.json', data: strToU8('{"hijacked":true}') },
			{ relativePath: 'main.js', data: strToU8('module.exports = "2.0.0";') }
		]);

		assert.equal(readPluginFile('data.json'), '{"settings":"user","keep":true}');
		assert.equal(
			readPluginFile('community-catalog.json'),
			'{"version":1,"fetchedAt":1,"pluginIds":["a"],"plugins":{"a":{"id":"a"}}}'
		);
		assert.equal(readPluginFile('main.js'), 'module.exports = "2.0.0";');
	}

	// 6. A fresh ZIP install never creates a data.json from the archive
	{
		fs.rmSync(pluginRoot, { recursive: true, force: true });
		const app = createApp();
		const zip = createZip(archiveEntries());
		const prepared = pluginZip.preparePluginReleaseArchive(zip, manifest);

		await pluginZip.extractPluginReleaseArchive(app, manifest, prepared);

		assert.equal(pluginFileExists('main.js'), true);
		assert.equal(
			pluginFileExists('data.json'),
			false,
			'no settings file comes from the ZIP'
		);
		assert.equal(pluginFileExists('community-catalog.json'), false);
		assert.equal(
			JSON.parse(readPluginFile('manifest.json')).id,
			'zip-tested-plugin',
			'the manifest is written for the new install'
		);
	}

	// 7. The existing rollback still restores the previous plugin files on a failed write
	{
		resetInstalledPlugin();
		const app = createApp(pluginDir);
		const zip = createZip(archiveEntries());
		const prepared = pluginZip.preparePluginReleaseArchive(zip, manifest);
		adapterState.failOnWrite = (relPath: string) => relPath.endsWith('assets/logo.png');

		await assert.rejects(
			() => pluginZip.extractPluginReleaseArchive(app, manifest, prepared),
			/simulated write failure/,
			'the failure is reported'
		);
		adapterState.failOnWrite = undefined;

		assert.equal(
			readPluginFile('main.js'),
			'module.exports = "1.0.0";',
			'main.js is restored'
		);
		assert.equal(readPluginFile('styles.css'), '/* 1.0.0 */', 'styles.css is restored');
		assert.equal(
			JSON.parse(readPluginFile('manifest.json')).version,
			'1.0.0',
			'manifest.json is restored'
		);
		assert.equal(readPluginFile('data.json'), '{"settings":"user","keep":true}');
		assert.equal(
			readPluginFile('community-catalog.json'),
			'{"version":1,"fetchedAt":1,"pluginIds":["a"],"plugins":{"a":{"id":"a"}}}'
		);
	}

	// 8. A failed fresh ZIP install removes the partial folder instead of leaving it behind
	{
		fs.rmSync(pluginRoot, { recursive: true, force: true });
		const app = createApp();
		const zip = createZip(archiveEntries());
		const prepared = pluginZip.preparePluginReleaseArchive(zip, manifest);
		adapterState.failOnWrite = (relPath: string) => relPath.endsWith('main.js');

		await assert.rejects(() =>
			pluginZip.extractPluginReleaseArchive(app, manifest, prepared)
		);
		adapterState.failOnWrite = undefined;

		assert.equal(fs.existsSync(pluginRoot), false, 'the partial folder is removed');
	}

	// 9. A failed update restores EVERY overwritten file and removes the files the archive created
	{
		resetInstalledPlugin();
		const app = createApp(pluginDir);
		const zip = createZip({
			'manifest.json': strToU8(JSON.stringify(manifest)),
			'styles.css': strToU8('/* 2.0.0 */'),
			'assets/logo.png': strToU8('new-logo'),
			'assets/theme.css': strToU8('/* created by the archive */'),
			// Written last, so the failure happens after the resources above were replaced.
			'main.js': strToU8('module.exports = "2.0.0";')
		});
		const prepared = pluginZip.preparePluginReleaseArchive(zip, manifest);
		assert.deepEqual(
			prepared.map((file: { relativePath: string }) => file.relativePath),
			['styles.css', 'assets/logo.png', 'assets/theme.css', 'main.js'],
			'the archive order puts main.js last'
		);
		adapterState.failOnWrite = (relPath: string) => relPath.endsWith('main.js');

		await assert.rejects(
			() => pluginZip.extractPluginReleaseArchive(app, manifest, prepared),
			/simulated write failure/,
			'the failure is reported'
		);
		adapterState.failOnWrite = undefined;

		assert.equal(
			readPluginFile('assets/logo.png'),
			'old-logo',
			'the overwritten resource is restored, not only main.js/manifest.json/styles.css'
		);
		assert.equal(
			pluginFileExists('assets/theme.css'),
			false,
			'the file created by the archive is removed'
		);
		assert.equal(readPluginFile('styles.css'), '/* 1.0.0 */', 'styles.css is restored');
		assert.equal(
			readPluginFile('main.js'),
			'module.exports = "1.0.0";',
			'main.js keeps its previous content'
		);
		assert.equal(
			JSON.parse(readPluginFile('manifest.json')).version,
			'1.0.0',
			'manifest.json is restored'
		);
	}

	console.log('Release ZIP tests passed.');
} finally {
	console.warn = originalWarn;
	fs.rmSync(tmpDir, { recursive: true, force: true });
}
