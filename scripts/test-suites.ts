import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { isMainModule } from './main-module.ts';

/**
 * One place that knows what "the test suites" are: the `test:` scripts of package.json.
 * Adding a suite only requires adding its script, nothing here, in ci.yml or in TESTS.md.
 */
export function listTestSuites(): { name: string; command: string }[] {
  const pkg = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')
  ) as { scripts?: Record<string, string> };
  const scripts = pkg.scripts ?? {};
  return Object.keys(scripts)
    .filter((name) => name.startsWith('test:') && name !== 'test:all')
    .sort((left, right) => left.localeCompare(right))
    .map((name) => ({ name, command: scripts[name] }));
}

/**
 * Runs every suite in its own process, one after the other, and keeps going after a
 * failure so a single run lists every broken suite. Sequential on purpose: the suites
 * write temporary vaults of the same tmp tree, so running them in parallel would race.
 */
export function runAllTestSuites(): boolean {
  const suites = listTestSuites();
  const failed: string[] = [];
  const startedAt = Date.now();
  for (const suite of suites) {
    const label = `▶ ${suite.name}`;
    console.log(label);
    // Put node_modules/.bin on PATH so the suites run the same way with or without yarn
    // (`yarn test:all` and a direct `tsx scripts/test-suites.ts` behave identically).
    const localBin = path.join(process.cwd(), 'node_modules', '.bin');
    const result = spawnSync(suite.command, {
      stdio: 'inherit',
      shell: process.platform === 'win32' ? 'cmd.exe' : '/bin/sh',
      env: {
        ...process.env,
        PATH: `${localBin}${path.delimiter}${process.env.PATH ?? ''}`
      }
    });
    if (result.status !== 0) failed.push(suite.name);
  }
  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  if (failed.length > 0) {
    console.error(`\n${failed.length} of ${suites.length} suites failed:`);
    for (const name of failed) console.error(`  - ${name}`);
    return false;
  }
  console.log(`\n${suites.length} suites passed in ${seconds}s.`);
  return true;
}

if (isMainModule(import.meta.url)) {
  process.exitCode = runAllTestSuites() ? 0 : 1;
}
