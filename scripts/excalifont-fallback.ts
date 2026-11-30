import { readFile } from 'node:fs/promises';
import type { Plugin as EsbuildPlugin } from 'esbuild';
import { excalifontFallbackUnicodeRange, LIBERATION_SANS_FILE } from '../packages/shared/src/excalifont-fallback';

const fontChunk = /[/\\]@excalidraw[/\\]excalidraw[/\\]dist[/\\](dev[/\\]chunk-4FTI6OG3|prod[/\\]chunk-K2UTITRG)\.js$/;
const face = JSON.stringify({
  uri: `./fonts/${LIBERATION_SANS_FILE}`,
  descriptors: { unicodeRange: excalifontFallbackUnicodeRange },
});

function addFallback(code: string) {
  const registration = /(\("Excalifont",\s*\.\.\.\w+)(\))/;
  const svgFace = /(font-family: \$\{this\.fontFace\.family\}; src: url\(\$\{\w+\}\);)( \})/;
  if (!registration.test(code) || !svgFace.test(code)) {
    throw new Error('Excalidraw font registration or SVG export changed. Review the Excalifont fallback.');
  }
  // Use the same registry for the canvas and every exporter, including the native export dialog.
  // The exporter subsets each face using the entire text. Keep the CSS range
  // in the SVG so that Liberation Sans cannot take over Excalifont glyphs.
  return code.replace(registration, `$1, ${face}$2`).replace(svgFace,
    '$1${this.fontFace.family === "Excalifont" ? " unicode-range: " + this.fontFace.unicodeRange + ";" : ""}$2');
}

export function excalifontFallback() {
  let building = false;
  let patched = false;
  // Vite serves this dependency from its esbuild cache in development.
  const optimizer: EsbuildPlugin = {
    name: `paso-excalifont-fallback-${excalifontFallbackUnicodeRange}`,
    setup(build) {
      build.onLoad({ filter: fontChunk }, async ({ path }) => ({ contents: addFallback(await readFile(path, 'utf8')) }));
    },
  };
  return {
    name: 'paso-excalifont-fallback',
    enforce: 'pre' as const,
    config(_config: unknown, { command }: { command: 'build' | 'serve' }) {
      building = command === 'build';
      return { optimizeDeps: { esbuildOptions: { plugins: [optimizer] } } };
    },
    buildStart() { patched = false; },
    transform(code: string, id: string) {
      if (!fontChunk.test(id)) return;
      const result = addFallback(code);
      patched = true;
      return result;
    },
    buildEnd(error?: Error) {
      if (building && !error && !patched) throw new Error('Excalidraw font chunk was not found. Review the Excalifont fallback.');
    },
  };
}
