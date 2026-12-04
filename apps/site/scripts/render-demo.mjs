/**
 * Draws the demo scenes for the site, with the app's own drawing code, in a headless Chromium:
 *
 *   pnpm build && PASO_RENDER_BROWSER=/absolute/path/to/chromium pnpm --filter @paso/site render [slug…]
 *
 * For each project folder in demo/ it writes public/demo/<slug>/<stepId>.<theme>.svg, every step as Present draws
 * it in each theme, and src/decks/<slug>.json, what the page needs to frame them as Present does. The browser is driven through
 * its private debugging pipe, as the board tools' images are (apps/mcp/src/chromium.ts). Nothing reaches the network.
 */
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { PREVIOUS_CAMERA, resolveStepCamera } from '@paso/shared';
import { chromiumImage } from '../../mcp/dist/chromium.js';
import { deckRoot, demoRoot, demoSource, publicDemoRoot } from './demo-source.mjs';

const browser = process.env.PASO_RENDER_BROWSER;
if (!browser) throw new Error('Set PASO_RENDER_BROWSER to an installed Chromium executable.');
const site = fileURLToPath(new URL('../', import.meta.url));
const fonts = join(dirname(createRequire(join(site, '../web/package.json')).resolve('@excalidraw/excalidraw')), 'fonts');
const types = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.woff2': 'font/woff2', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.wasm': 'application/wasm' };

const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));
/** The scene's text in reading order, top to bottom and left to right, for people who can't see the drawing. */
function readingText(step) {
  return step.elements.filter((element) => element.type === 'text' && !element.isDeleted && element.text?.trim())
    .sort((a, b) => Math.round(a.y / 8) - Math.round(b.y / 8) || a.x - b.x)
    .map((element) => element.text.replace(/\s+/g, ' ').trim()).join(' · ');
}

const out = await mkdtemp(join(tmpdir(), 'paso-site-render-'));
try {
  await build({ configFile: join(site, 'vite.render.config.ts'), build: { outDir: join(out, 'app') } });
  const wanted = process.argv.slice(2);
  const slugs = (await readdir(demoRoot, { withFileTypes: true })).filter((entry) => entry.isDirectory() && (wanted.length === 0 || wanted.includes(entry.name))).map((entry) => entry.name);
  for (const slug of slugs) {
    const folder = fileURLToPath(new URL(`${slug}/`, demoRoot));
    const project = await readJson(join(folder, 'project.json'));
    if (project.sceneIds.length !== 1) throw new Error(`${slug}: a demo project holds exactly one scene.`);
    const sceneFolder = join(folder, 'scenes', project.sceneIds[0]);
    const scene = await readJson(join(sceneFolder, 'scene.json'));
    const steps = await Promise.all(scene.stepIds.map((id) => readJson(join(sceneFolder, 'steps', `${id}.json`))));
    let port = 0;
    const server = createServer((request, response) => {
      response.setHeader('Cache-Control', 'no-store');
      response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' data:; base-uri 'none'; object-src 'none'");
      const url = new URL(request.url ?? '/', `http://127.0.0.1:${port}`);
      if (request.method !== 'GET' || request.headers.host !== `127.0.0.1:${port}`) { response.writeHead(404).end(); return; }
      if (url.pathname === '/snapshot') { response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(steps)); return; }
      const path = normalize(decodeURIComponent(url.pathname)).replace(/^\/+/, '') || 'index.html';
      if (path.split('/').includes('..')) { response.writeHead(404).end(); return; }
      const file = path.startsWith('excalidraw/fonts/') ? join(fonts, path.slice('excalidraw/fonts/'.length))
        : path.startsWith('project/') ? join(folder, path.slice('project/'.length)) : join(out, 'app', path);
      void readFile(file).then((bytes) => response.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }).end(bytes))
        .catch(() => response.writeHead(404).end());
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
    try {
      const target = new URL(`${slug}/`, publicDemoRoot);
      await rm(target, { recursive: true, force: true });
      await mkdir(target, { recursive: true });
      let framing;
      for (const theme of ['light', 'dark']) {
        const profile = await mkdtemp(join(tmpdir(), 'paso-site-chromium-'));
        try {
          const started = Date.now();
          const rendered = JSON.parse(await chromiumImage(browser, profile, `http://127.0.0.1:${port}/index.html?theme=${theme}`));
          for (const page of rendered.pages) await writeFile(new URL(`${page.id}.${theme}.svg`, target), `${page.svg}\n`);
          framing = { content: rendered.content, anchor: rendered.anchor, paper: Object.fromEntries(rendered.pages.map((page) => [page.id, page.paper])) };
          console.log(`${slug} ${theme}: ${rendered.pages.length} steps in ${Date.now() - started} ms`);
        } finally { await rm(profile, { recursive: true, force: true }); }
      }
      const deck = {
        name: scene.name,
        source: await demoSource(folder),
        content: framing.content,
        anchor: framing.anchor,
        steps: steps.map((step, index) => ({
          id: step.id,
          title: step.title ?? '',
          paper: framing.paper[step.id],
          // What Present shows on this step: its own camera, the one it keeps from the step before, or the whole scene.
          camera: resolveStepCamera(steps, index)?.camera ?? null,
          keepsPrevious: step.camera === PREVIOUS_CAMERA,
          text: readingText(step),
        })),
      };
      await mkdir(deckRoot, { recursive: true });
      await writeFile(new URL(`${slug}.json`, deckRoot), `${JSON.stringify(deck, null, 2)}\n`);
    } finally { server.close(); server.closeAllConnections(); }
  }
} finally { await rm(out, { recursive: true, force: true }); }
