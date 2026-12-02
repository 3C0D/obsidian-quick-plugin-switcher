import {
  loadGitHubReadme,
  readmeFailureMessage,
  type ReadmeResponse
} from '../src/readme_loader.ts';
import assert from 'node:assert/strict';
import { prepareGitHubReadme } from '../src/readme.ts';

let passed = 0;
function test(name: string, run: () => void): void {
  run();
  passed++;
  console.log(`PASS ${name}`);
}
const repo = 'owner/plugin';
const raw = `https://raw.githubusercontent.com/${repo}/HEAD/`;
const page = `https://github.com/${repo}/blob/HEAD/`;
const prepare = (text: string): string => prepareGitHubReadme(text, repo);

test('Templater: relative SVG logo resolves to the actual raw-content host', () => {
  assert.equal(
    prepareGitHubReadme(
      '![templater_logo](./imgs/templater_logo.svg)',
      'SilentVoid13/Templater'
    ),
    '![templater_logo](https://raw.githubusercontent.com/SilentVoid13/Templater/HEAD/imgs/templater_logo.svg)'
  );
});

test('Git: every relative screenshot URL resolves correctly', () => {
  for (const name of [
    'source-view',
    'history-view',
    'diff-view',
    'signs',
    'conflict-resolution'
  ]) {
    assert.equal(
      prepareGitHubReadme(`![Screenshot](images/${name}.png)`, 'Vinzent03/obsidian-git'),
      `![Screenshot](https://raw.githubusercontent.com/Vinzent03/obsidian-git/HEAD/images/${name}.png)`
    );
  }
});

test('Copilot: preserve HTML banner, wrapping link, alt text and width', () => {
  const html =
    '<p align="center">\n  <a href="https://example.com/register?x=1&amp;y=2"><img src="./images/copilot-discord-banner.svg" width="880" alt="Shape what Copilot builds next."></a>\n</p>';
  assert.equal(
    prepareGitHubReadme(html, 'logancyang/obsidian-copilot'),
    html.replace(
      './images/copilot-discord-banner.svg',
      'https://raw.githubusercontent.com/logancyang/obsidian-copilot/HEAD/images/copilot-discord-banner.svg'
    )
  );
  assert.ok(!prepare(html).includes('!['));
});

test('HTML keeps dimensions, units, casing, quotes and closing tags', () => {
  const html = `<P><IMG SRC='./images/logo.svg' style="width: 80%; height: 5rem" alt='A logo' /><img src=images/plain.png width=100></P>`;
  assert.equal(
    prepare(html),
    html
      .replace('./images/logo.svg', `${raw}images/logo.svg`)
      .replace('images/plain.png', `${raw}images/plain.png`)
  );
});

test('document links navigate to GitHub while images use raw content', () => {
  assert.equal(
    prepare('[Guide](./docs/guide.md#setup)'),
    `[Guide](${page}docs/guide.md#setup)`
  );
  assert.equal(
    prepare('<a href="docs/guide.md">Guide</a>'),
    `<a href="${page}docs/guide.md">Guide</a>`
  );
});

test('only image destinations turn GitHub blob/raw URLs into raw content', () => {
  const url = 'https://github.com/owner/plugin/blob/main/images/logo.svg?raw=true#logo';
  const imageUrl =
    'https://raw.githubusercontent.com/owner/plugin/main/images/logo.svg?raw=true#logo';
  assert.equal(
    prepare(`![Logo](${url}) [File](${url})`),
    `![Logo](${imageUrl}) [File](${url})`
  );
  assert.equal(
    prepare('<img src="https://github.com/owner/plugin/raw/HEAD/logo.png">'),
    '<img src="https://raw.githubusercontent.com/owner/plugin/HEAD/logo.png">'
  );
});

test('absolute URLs, anchors and explicit schemes are not prefixed', () => {
  for (const url of [
    'https://example.com/logo.svg?x=1',
    'http://example.com/a.png',
    '//example.com/a.png',
    '#section',
    'mailto:author@example.com',
    'data:image/png;base64,AAAA',
    'obsidian://open?vault=Test'
  ]) {
    assert.equal(prepare(`[Link](${url})`), `[Link](${url})`);
  }
  assert.equal(
    prepare('[Root](/owner/plugin/issues)'),
    '[Root](https://github.com/owner/plugin/issues)'
  );
});

test('linked images resolve both the image and its enclosing link', () => {
  assert.equal(
    prepare('[![Logo](./images/logo.png)](docs/guide.md)'),
    `[![Logo](${raw}images/logo.png)](${page}docs/guide.md)`
  );
});

test('balanced parentheses, titles and angle-bracket destinations survive', () => {
  assert.equal(
    prepare('![Dark](images/logo_(dark).png "Title")'),
    `![Dark](${raw}images/logo_(dark).png "Title")`
  );
  assert.equal(
    prepare('![Logo](<./images/my logo.svg> "Title")'),
    `![Logo](<${raw}images/my%20logo.svg> "Title")`
  );
});

test('reference-style images, collapsed references and shortcut references', () => {
  assert.equal(
    prepare('![Logo][icon]\n\n[icon]: ./images/logo.svg "Title"'),
    `![Logo][icon]\n\n[icon]: ${raw}images/logo.svg "Title"`
  );
  assert.equal(
    prepare('![Logo][]\n![Other]\n\n[logo]: ./logo.svg\n[other]: <./other.png>'),
    `![Logo][]\n![Other]\n\n[logo]: ${raw}logo.svg\n[other]: <${raw}other.png>`
  );
  assert.equal(
    prepare('[Guide][docs]\n\n[docs]: docs/guide.md'),
    `[Guide][docs]\n\n[docs]: ${page}docs/guide.md`
  );
});

test('code examples and comments remain byte-for-byte unchanged', () => {
  for (const example of [
    '`![Logo](./logo.svg)`',
    '``<img src="./logo.svg">``',
    '```md\n![Logo](./logo.svg)\n```\n',
    '~~~html\n<img src="./logo.svg">\n~~~\n',
    '````md\n```\n![Logo](./logo.svg)\n```\n````\n',
    '```md\n![Logo](./logo.svg)',
    '<!-- <img src="./logo.svg"> -->'
  ])
    assert.equal(prepare(example), example);
});

test('multiple resources around code blocks and malformed Markdown do not break', () => {
  const text =
    '![A](a.png)\n```md\n![Example](b.png)\n```\n![C](c.png)\n![Unclosed](d.png';
  assert.equal(
    prepare(text),
    `![A](${raw}a.png)\n\`\`\`md\n![Example](b.png)\n\`\`\`\n![C](${raw}c.png)\n![Unclosed](d.png`
  );
});

test('HTML alt text containing backticks stays intact', () => {
  const html = '<img src="./logo.svg" alt="Use `code` here">';
  assert.equal(prepare(html), html.replace('./logo.svg', `${raw}logo.svg`));
});

test('preparing a README twice does not change URLs or markup again', () => {
  const text =
    '[![Logo](./logo.svg)](docs/guide.md)\n<p><img src="./banner.svg" width="80%"></p>';
  assert.equal(prepare(prepare(text)), prepare(text));
});

async function asyncTest(name: string, run: () => Promise<void>): Promise<void> {
  await run();
  passed++;
  console.log(`PASS ${name}`);
}
const missing = { status: 404, text: '' };
const ok = (text: string): ReadmeResponse => ({ status: 200, text });
const api = 'https://api.github.com/repos/owner/plugin/readme';

await asyncTest(
  'loader: common README requires one raw request and no API call',
  async () => {
    const urls: string[] = [];
    const result = await loadGitHubReadme(repo, async (url) => {
      urls.push(url);
      return ok('# Hello');
    });
    assert.deepEqual(urls, [`${raw}README.md`]);
    assert.deepEqual(result, {
      kind: 'success',
      content: '# Hello',
      path: 'README.md',
      format: 'markdown'
    });
  }
);

await asyncTest('loader: lowercase fallback avoids the API too', async () => {
  const result = await loadGitHubReadme(repo, async (url) =>
    url.endsWith('/readme.md') ? ok('Lowercase') : missing
  );
  assert.equal(result.kind, 'success');
  if (result.kind === 'success') assert.equal(result.path, 'readme.md');
});

await asyncTest(
  'loader: discovers mixed-case README in docs, resolving its resources',
  async () => {
    const urls: string[] = [];
    const result = await loadGitHubReadme(repo, async (url) => {
      urls.push(url);
      if (url === api)
        return ok(
          JSON.stringify({
            path: 'docs/ReadMe.MD',
            download_url: 'https://untrusted.invalid/ignore'
          })
        );
      return url.endsWith('/docs/ReadMe.MD')
        ? ok('![Logo](./images/a.png) [Guide](../guide.md)')
        : missing;
    });
    assert.equal(result.kind, 'success');
    if (result.kind !== 'success') return;
    assert.equal(result.format, 'markdown');
    assert.equal(
      prepareGitHubReadme(result.content, repo, result.path),
      `![Logo](${raw}docs/images/a.png) [Guide](${page}guide.md)`
    );
    assert.equal(urls.length, 4);
    assert.ok(urls.every((url) => !url.includes('untrusted')));
  }
);

await asyncTest('loader: API quota does not prevent raw-content fallback', async () => {
  const result = await loadGitHubReadme(repo, async (url) => {
    if (url === api) return { status: 429, text: '' };
    return url.endsWith('/README.markdown') ? ok('# Fallback') : missing;
  });
  assert.equal(result.kind, 'success');
});

await asyncTest('loader: Org is explicitly plain text, not Markdown', async () => {
  const result = await loadGitHubReadme(repo, async (url) =>
    url.endsWith('/README.org') ? ok('* Heading\n[[file:logo.svg]]') : missing
  );
  assert.equal(result.kind, 'success');
  if (result.kind === 'success') assert.equal(result.format, 'text');
});

await asyncTest(
  'loader: other GitHub README formats also remain plain text',
  async () => {
    const result = await loadGitHubReadme(repo, async (url) => {
      if (url === api) return ok(JSON.stringify({ path: '.github/README.rst' }));
      return url.endsWith('/.github/README.rst') ? ok('Heading\n=======') : missing;
    });
    assert.equal(result.kind, 'success');
    if (result.kind === 'success') assert.equal(result.format, 'text');
  }
);

await asyncTest('loader: all missing is a bounded not-found result', async () => {
  let calls = 0;
  const result = await loadGitHubReadme(repo, async () => {
    calls++;
    return missing;
  });
  assert.deepEqual(result, { kind: 'not-found' });
  assert.equal(calls, 7);
});

await asyncTest('loader: transport errors stop the initial probes', async () => {
  let calls = 0;
  const result = await loadGitHubReadme(repo, async () => {
    calls++;
    throw new Error('Offline');
  });
  assert.deepEqual(result, { kind: 'network-error' });
  assert.equal(calls, 1);
});

await asyncTest('loader: preserve HTTP failures and quota errors', async () => {
  for (const status of [403, 429, 500]) {
    assert.deepEqual(await loadGitHubReadme(repo, async () => ({ status, text: '' })), {
      kind: 'http-error',
      status
    });
    assert.deepEqual(
      await loadGitHubReadme(repo, async (url) =>
        url === api ? { status, text: '' } : missing
      ),
      { kind: 'http-error', status }
    );
  }
});

await asyncTest('loader: malformed metadata still permits fallback', async () => {
  const result = await loadGitHubReadme(repo, async (url) => {
    if (url === api) return ok('not json');
    return url.endsWith('/README.org') ? ok('* Org') : missing;
  });
  assert.equal(result.kind, 'success');
});

await asyncTest(
  'loader: unsafe metadata paths and invalid repositories are never requested',
  async () => {
    for (const path of [
      '../README.md',
      '/README.md',
      'https://evil.invalid/a',
      'docs//README.md'
    ]) {
      const urls: string[] = [];
      await loadGitHubReadme(repo, async (url) => {
        urls.push(url);
        return url === api ? ok(JSON.stringify({ path })) : missing;
      });
      assert.equal(urls.length, 7);
      assert.ok(urls.every((url) => url === api || url.startsWith(raw)));
    }
    await loadGitHubReadme('../bad', async () => {
      assert.fail('invalid repo must not cause a request');
    });
  }
);

await asyncTest('loader: already closed means zero requests', async () => {
  const result = await loadGitHubReadme(
    repo,
    async () => {
      assert.fail('closed view must not fetch');
    },
    () => false
  );
  assert.deepEqual(result, { kind: 'cancelled' });
});

await asyncTest(
  'loader: closing during a pending request discards its response',
  async () => {
    let current = true;
    let complete!: (response: ReadmeResponse) => void;
    let calls = 0;
    const pending = loadGitHubReadme(
      repo,
      () => {
        calls++;
        return new Promise((resolve) => {
          complete = resolve;
        });
      },
      () => current
    );
    current = false;
    complete(missing);
    assert.deepEqual(await pending, { kind: 'cancelled' });
    assert.equal(calls, 1);
  }
);

await asyncTest('loader: newer refresh wins over an older slow request', async () => {
  let generation = 1;
  let complete!: (response: ReadmeResponse) => void;
  const old = loadGitHubReadme(
    repo,
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
    () => generation === 1
  );
  generation = 2;
  const latest = await loadGitHubReadme(
    repo,
    async () => ok('new content'),
    () => generation === 2
  );
  complete(ok('old content'));
  assert.equal(latest.kind, 'success');
  assert.deepEqual(await old, { kind: 'cancelled' });
});

await asyncTest('loader: closing during discovery stops fallback requests', async () => {
  let current = true;
  let calls = 0;
  const result = await loadGitHubReadme(
    repo,
    async (url) => {
      calls++;
      if (url === api) {
        current = false;
        return ok(JSON.stringify({ path: 'docs/README.md' }));
      }
      return missing;
    },
    () => current
  );
  assert.deepEqual(result, { kind: 'cancelled' });
  assert.equal(calls, 3);
});

test('failure messages distinguish missing, network and HTTP failures', () => {
  assert.match(readmeFailureMessage({ kind: 'not-found' }), /No README/);
  assert.match(readmeFailureMessage({ kind: 'network-error' }), /connection/);
  assert.match(readmeFailureMessage({ kind: 'http-error', status: 429 }), /limit/);
  assert.match(readmeFailureMessage({ kind: 'http-error', status: 500 }), /500/);
  assert.equal(readmeFailureMessage({ kind: 'cancelled' }), '');
});

console.log(`\n${passed} README regression tests passed.`);
