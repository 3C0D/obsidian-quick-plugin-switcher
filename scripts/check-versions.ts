import fs from 'node:fs';
import path from 'node:path';
import { isMainModule } from './main-module.ts';

/**
 * The version lives in three files that nothing compared until now: the manifest
 * Obsidian reads, the package.json the release scripts read, and versions.json which
 * maps each plugin version to the minimum Obsidian version that supports it.
 * A half-finished version bump would publish an inconsistent release.
 */
type Versions = Record<string, string>;

export function checkVersions(root = process.cwd()): string[] {
  const problems: string[] = [];
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')) as {
    version?: string;
    minAppVersion?: string;
  };
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    version?: string;
  };
  const versionsPath = path.join(root, 'versions.json');
  if (!fs.existsSync(versionsPath)) {
    return ['versions.json is missing'];
  }
  const versions = JSON.parse(fs.readFileSync(versionsPath, 'utf8')) as Versions;

  if (!manifest.version) problems.push('manifest.json has no version');
  if (!pkg.version) problems.push('package.json has no version');
  if (manifest.version !== pkg.version) {
    problems.push(
      `manifest.json (${manifest.version ?? 'missing'}) and package.json (${pkg.version ?? 'missing'}) disagree`
    );
  }
  const minAppVersion = manifest.minAppVersion;
  if (!minAppVersion) {
    problems.push('manifest.json has no minAppVersion');
  } else if (versions[manifest.version ?? ''] !== minAppVersion) {
    problems.push(
      `versions.json["${manifest.version ?? ''}"] is ${versions[manifest.version ?? ''] ?? 'missing'}, ` +
        `expected minAppVersion ${minAppVersion}`
    );
  }
  const known = Object.keys(versions);
  if (known.length === 0) problems.push('versions.json is empty');
  const newest = known.sort((left, right) => left.localeCompare(right, undefined, { numeric: true })).at(-1);
  if (newest && manifest.version && newest !== manifest.version) {
    problems.push(
      `versions.json does not list the current version (newest entry is ${newest})`
    );
  }
  return problems;
}

if (isMainModule(import.meta.url)) {
  const problems = checkVersions();
  if (problems.length > 0) {
    for (const problem of problems) console.error(`✗ ${problem}`);
    process.exitCode = 1;
  } else {
    console.log('manifest.json, package.json and versions.json agree.');
  }
}
