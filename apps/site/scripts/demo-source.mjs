import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

/** The demo scenes, one project folder each, and where their drawings go. */
export const demoRoot = new URL('../demo/', import.meta.url);
export const publicDemoRoot = new URL('../public/demo/', import.meta.url);
export const deckRoot = new URL('../src/decks/', import.meta.url);

async function files(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map((entry) => entry.isDirectory() ? files(join(directory, entry.name)) : [join(directory, entry.name)]));
  return nested.flat();
}

/** The Excalidraw that draws the demo: the app's own. */
export function excalidrawVersion() {
  const require = createRequire(new URL('../../web/package.json', import.meta.url));
  // dist/prod/index.js: the package's own package.json is not among its exports.
  const manifest = join(dirname(require.resolve('@excalidraw/excalidraw')), '../../package.json');
  return JSON.parse(readFileSync(manifest, 'utf8')).version;
}

/**
 * A fingerprint of everything a demo's drawings are made from: every file of its project folder and the Excalidraw
 * version. The render writes it into the deck (src/decks/<slug>.json), and a test fails when the scene changed without a new render.
 */
export async function demoSource(folder) {
  const hash = createHash('sha256');
  hash.update(`excalidraw ${excalidrawVersion()}\n`);
  for (const path of (await files(folder)).sort()) {
    hash.update(`${relative(folder, path).split(sep).join('/')}\n`);
    hash.update(await readFile(path));
  }
  return hash.digest('hex');
}
