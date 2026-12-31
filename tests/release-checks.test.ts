import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkVersions } from '../scripts/check-versions.ts';

assert.deepEqual(checkVersions(), [], 'the checked-in version files agree');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qps-versions-'));
const write = (name: string, value: unknown): void =>
  fs.writeFileSync(path.join(root, name), JSON.stringify(value));

try {
  write('manifest.json', { version: '9.5.0', minAppVersion: '1.5.7' });
  write('package.json', { version: '9.6.0' });
  write('versions.json', { '9.5.0': '1.5.7' });
  const mixed = checkVersions(root);
  assert.equal(
    mixed.some((problem) => problem.includes('disagree')),
    true,
    mixed.join(' | ')
  );

  write('manifest.json', { version: '9.6.0', minAppVersion: '1.5.7' });
  write('package.json', { version: '9.6.0' });
  const missingEntry = checkVersions(root);
  assert.equal(
    missingEntry.some((problem) => problem.includes('does not list the current version')),
    true,
    missingEntry.join(' | ')
  );

  write('versions.json', { '9.5.0': '1.5.7', '9.6.0': '1.5.7' });
  assert.deepEqual(checkVersions(root), [], 'a complete bump passes');

  write('versions.json', { '9.6.0': '1.4.0' });
  assert.equal(
    checkVersions(root).some((problem) => problem.includes('expected minAppVersion')),
    true
  );

  fs.rmSync(path.join(root, 'versions.json'));
  assert.deepEqual(checkVersions(root), ['versions.json is missing']);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8')) as {
  scripts?: Record<string, string>;
};
const scripts = pkg.scripts ?? {};
assert.equal(scripts.test, 'tsx --test "tests/**/*.test.ts"');
assert.deepEqual(
  Object.keys(scripts).filter((name) => name.startsWith('test:')),
  [],
  'test suites must use the single test command, not individual test:* scripts'
);

const expectedChecks = ['yarn check:versions', 'yarn lint', 'yarn test', 'yarn build'];
const workflowCommands = (content: string): string[] =>
  [...content.matchAll(/^\s*run:\s*(yarn (?:check:versions|lint|test|build))\s*$/gm)].map(
    (match) => match[1]
  );

const ci = fs.readFileSync('.github/workflows/ci.yml', 'utf8');
const ciTestRuns = [...ci.matchAll(/^\s*run: yarn test\s*$/gm)];
assert.equal(ciTestRuns.length, 1, 'ci.yml must run the single test command once');
assert.equal(ci.includes('yarn test:all'), false, 'ci.yml must not use the old aggregator');
assert.deepEqual(workflowCommands(ci), expectedChecks, 'ci.yml must run the checks in order');

const release = fs.readFileSync('.github/workflows/release.yml', 'utf8');
assert.deepEqual(
  workflowCommands(release),
  expectedChecks,
  'release.yml must run the checks in order'
);
assert.equal(release.includes('yarn test:all'), false, 'release.yml must not use the old aggregator');

const localRelease = fs.readFileSync('scripts/release.ts', 'utf8');
const localCommands = [...localRelease.matchAll(/\['[^']+', '(yarn [^']+)'\]/g)].map(
  (match) => match[1]
);
assert.deepEqual(localCommands, expectedChecks, 'local release must run the checks in order');
assert.equal(localRelease.includes('yarn test:all'), false);

const help = fs.readFileSync('scripts/help.ts', 'utf8');
assert.ok(help.includes('yarn test'), 'help must document yarn test');
assert.ok(help.includes('yarn check:versions'), 'help must document yarn check:versions');

const remainingScriptTests = fs
  .readdirSync('scripts')
  .filter((name) => /^test-.*\.ts$/.test(name));
assert.deepEqual(
  remainingScriptTests,
  [],
  'test files must live in tests/, not in scripts/'
);
const testFiles = fs.readdirSync('tests').filter((name) => name.endsWith('.test.ts'));
assert.ok(testFiles.includes('release-checks.test.ts'));
assert.ok(testFiles.includes('platform.test.ts'));
assert.ok(testFiles.length > 0, 'the tests directory must contain test files');

console.log(
  `PASS release checks: versions, CI, release and ${testFiles.length} test files in tests/.`
);
