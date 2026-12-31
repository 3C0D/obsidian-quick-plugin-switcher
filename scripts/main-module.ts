import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * True when the module is executed directly (`tsx scripts/foo.ts`) rather than
 * imported by another module.
 * Comparing `import.meta.url` with a string built from `process.argv[1]` does not work
 * on Windows, where argv[1] is `C:\dir\foo.ts` and import.meta.url is
 * `file:///C:/dir/foo.ts`. Both sides are resolved to real paths here.
 */
export function isMainModule(metaUrl: string): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  const normalize = (target: string): string => {
    const resolved = path.resolve(target).replace(/\\/g, '/');
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  return normalize(fileURLToPath(metaUrl)) === normalize(entry);
}
