import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { builtinModules } from 'node:module';
import vm from 'node:vm';

// Match the production resolver's Node platform: the ZIP dependency must explicitly
// select its browser entry even under this configuration.
const result = await build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'node',
  target: 'es2022',
  metafile: true,
  external: [
    'obsidian',
    'electron',
    ...builtinModules,
    ...builtinModules.map((id) => `node:${id}`)
  ]
});
const inputs = Object.keys(result.metafile!.inputs);
assert.ok(inputs.some((id) => id.endsWith('fflate/esm/browser.js')));
assert.ok(!inputs.some((id) => /fflate\/(?:esm\/index\.mjs|lib\/node)/.test(id)));
class Stub {}
const obsidian = new Proxy(
  { Platform: { isMobile: true, isDesktop: false } },
  {
    get(target, key) {
      return Reflect.get(target, key) ?? Stub;
    }
  }
);
const requested: string[] = [];
const module = { exports: {} as any };
vm.runInNewContext(
  result.outputFiles[0].text,
  {
    module,
    exports: module.exports,
    console,
    TextDecoder,
    TextEncoder,
    Uint8Array,
    Uint16Array,
    Int32Array,
    ArrayBuffer,
    setTimeout,
    clearTimeout,
    require: (id: string) => {
      requested.push(id);
      if (id === 'obsidian') return obsidian;
      throw new Error(`Mobile cannot load Node/external package: ${id}`);
    }
  },
  { timeout: 10000 }
);
assert.equal(typeof module.exports.default, 'function');
assert.ok(requested.every((id) => id === 'obsidian'));
console.log(
  'PASS: full plugin bundle evaluates in a mobile-like context without Node imports.'
);
console.log(
  'This verifies module loading, not onload, the DOM, or a physical mobile device.'
);
