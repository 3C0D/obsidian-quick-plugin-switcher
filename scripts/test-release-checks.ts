import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkVersions } from './check-versions.ts';
import { listTestSuites } from './test-suites.ts';

// The repository as it stands must be consistent.
assert.deepEqual(checkVersions(), [], 'the checked-in version files agree');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qps-versions-'));
const write = (name: string, value: unknown): void =>
  fs.writeFileSync(path.join(root, name), JSON.stringify(value));

try {
  // A version bump that only touched package.json is the regression this guards.
  write('manifest.json', { version: '9.5.0', minAppVersion: '1.5.7' });
  write('package.json', { version: '9.6.0' });
  write('versions.json', { '9.5.0': '1.5.7' });
  const mixed = checkVersions(root);
  assert.equal(
    mixed.some((problem) => problem.includes('disagree')),
    true,
    mixed.join(' | ')
  );

  // Both files bumped, but versions.json still stops at the previous release.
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

  // A wrong minimum app version in versions.json is reported too.
  write('versions.json', { '9.6.0': '1.4.0' });
  assert.equal(
    checkVersions(root).some((problem) => problem.includes('expected minAppVersion')),
    true
  );

  // Missing files are reported, never thrown.
  fs.rmSync(path.join(root, 'versions.json'));
  assert.deepEqual(checkVersions(root), ['versions.json is missing']);
  console.log('PASS version files are cross-checked: manifest, package.json and versions.json.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

// ci.yml names one step per suite. A suite added to package.json but forgotten there
// would stay silent on every pull request and only be caught at the first tag.
{
  const ci = fs.readFileSync('.github/workflows/ci.yml', 'utf8');
  // ci.yml writes these scripts as `yarn test:foo`, so normalise to the script names.
  const runLines = [...ci.matchAll(/^\s*- name: Test[^\n]*\n\s*run: yarn (test:[\w-]+)$/gm)].map(
    (match) => match[1]
  );
  for (const suite of listTestSuites()) {
    assert.equal(
      runLines.includes(suite.name),
      true,
      `${suite.name} is missing from .github/workflows/ci.yml`
    );
  }
  assert.equal(runLines.length, listTestSuites().length, 'ci.yml runs exactly the declared suites');
  const release = fs.readFileSync('.github/workflows/release.yml', 'utf8');
  for (const command of ['yarn check:versions', 'yarn lint', 'yarn build', 'yarn test:all']) {
    assert.equal(release.includes(command), true, `release.yml must run ${command}`);
  }
  console.log(`ci.yml lists all ${runLines.length} suites, release.yml runs the same checks.`);
}

// The suite list comes from package.json, so it cannot silently miss a script.
const suites = listTestSuites();
const scripts = JSON.parse(fs.readFileSync('package.json', 'utf8')).scripts as Record<
  string,
  string
>;
const declared = Object.keys(scripts).filter((name) => name.startsWith('test:'));
assert.equal(
  suites.length,
  declared.length - 1,
  'every test: script is listed except test:all itself'
);
assert.equal(
  suites.some((suite) => suite.name === 'test:all'),
  false,
  'test:all never calls itself'
);
assert.equal(
  suites.every((suite) => suite.command.includes('scripts/')),
  true,
  'each suite runs a script file'
);
assert.equal(
  new Set(suites.map((suite) => suite.name)).size,
  suites.length,
  'no duplicate suite'
);
console.log(`${suites.length} test suites are discovered from package.json, none twice.`);
