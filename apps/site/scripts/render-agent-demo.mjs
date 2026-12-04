/**
 * Draws the agent demo's frames, with the app's own drawing code, in a headless Chromium:
 *
 *   pnpm build && PASO_RENDER_BROWSER=/absolute/path/to/chromium pnpm --filter @paso/site render:agent [run…]
 *
 * Each run (scripts/replay.mjs, `agentRuns`) is replayed through the real board tools into a temporary service. After
 * every call the script reads the project from disk and notes what each step shows: a call that only adds elements
 * on top of a step becomes a layer with just those elements, any other change a new drawing of the whole step, and
 * a duplicated step shares the drawings of the step it copies. It writes the drawings to
 * public/agent/<run>/<frame>.<theme>.svg (or points at an identical one in public/demo/) and the run's timeline to
 * src/agent/timelines/<run>.json, which the page plays. Nothing reaches the network.
 */
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { resolveStepCamera } from '@paso/shared';
import { chromiumImage } from '../../mcp/dist/chromium.js';
import { agentSource, publicAgentRoot, publicDemoRoot, timelineRoot } from './demo-source.mjs';
import { agentRuns, readProject, readRecord, replay } from './replay.mjs';

const browser = process.env.PASO_RENDER_BROWSER;
if (!browser) throw new Error('Set PASO_RENDER_BROWSER to an installed Chromium executable.');
const site = fileURLToPath(new URL('../', import.meta.url));
const fonts = join(dirname(createRequire(join(site, '../web/package.json')).resolve('@excalidraw/excalidraw')), 'fonts');
const types = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.woff2': 'font/woff2', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.wasm': 'application/wasm' };
/** Frames drawn per page load, well inside the image renderer's 30-second limit. */
const BATCH = 6;
const THEMES = ['light', 'dark'];
const sha = (text) => createHash('sha256').update(text).digest('hex');
/**
 * What two drawings are compared by: everything but the invisible box `drawStep` frames them with, whose outline
 * Excalidraw jitters anew on each render.
 */
const drawingKey = (pair) => sha(pair.join('\n').replace(/(<g stroke-opacity="0" fill-opacity="0"[^>]*><path d=")[^"]*"/g, '$1"'));

/** The scene's text in reading order, as scripts/render-demo.mjs reads it. */
function readingText(step) {
  return step.elements.filter((element) => element.type === 'text' && !element.isDeleted && element.text?.trim())
    .sort((a, b) => Math.round(a.y / 8) - Math.round(b.y / 8) || a.x - b.x)
    .map((element) => element.text.replace(/\s+/g, ' ').trim()).join(' · ');
}
/** What an element looks like: everything but its bookkeeping, which changes when an arrow binds to it. */
const BOOKKEEPING = new Set(['version', 'versionNonce', 'updated', 'boundElements', 'index']);
const looks = (element) => JSON.stringify(Object.entries(element).filter(([key]) => !BOOKKEEPING.has(key)));
const same = (a, b) => a.length === b.length && a.every((value, at) => value === b[at]);

/** Every drawing of public/demo, by the contents of its two themes, so a frame identical to one is not stored twice. */
async function demoDrawings() {
  const known = new Map();
  for (const slug of await readdir(publicDemoRoot)) {
    const folder = new URL(`${slug}/`, publicDemoRoot);
    for (const name of (await readdir(folder)).filter((file) => file.endsWith('.light.svg'))) {
      const id = name.slice(0, -'.light.svg'.length);
      const pair = await Promise.all(THEMES.map((theme) => readFile(new URL(`${id}.${theme}.svg`, folder), 'utf8')));
      known.set(drawingKey(pair), `demo/${slug}/${id}`);
    }
  }
  return known;
}

async function renderRun(run, demo, app) {
  const known = new Map(demo);
  const record = await readRecord(run.calls);
  const docs = [];
  const jobs = [];
  const memory = new Map();
  const frame = (step, only) => { docs.push(step); jobs.push(only ? { doc: docs.length - 1, only } : { doc: docs.length - 1 }); return jobs.length - 1; };
  /** The board as a project shows it now, each step as the frames that draw it, bottom to top. */
  function board({ scenes }) {
    const [first] = scenes;
    if (!first) return { scene: null, steps: [] };
    return {
      scene: first.scene.name,
      steps: first.steps.map((step, position) => {
        const drawn = step.elements.filter((element) => !element.isDeleted);
        const marks = drawn.map(looks);
        const before = memory.get(step.id);
        let layers;
        if (before && same(before.marks, marks)) layers = before.layers;
        else if (before && marks.length > before.marks.length && same(before.marks, marks.slice(0, before.marks.length))) {
          layers = [...before.layers, frame(step, drawn.slice(before.marks.length).map((element) => element.id))];
        } else {
          const twin = before ? undefined : [...memory.values()].find((other) => same(other.marks, marks));
          layers = twin ? twin.layers : drawn.length ? [frame(step)] : [];
        }
        memory.set(step.id, { marks, layers });
        // What Present shows on this step: its own camera, the one it keeps from the step before, or the whole scene.
        const camera = resolveStepCamera(first.steps, position)?.camera ?? null;
        return { id: step.id, title: step.title ?? '', paper: step.appState?.viewBackgroundColor ?? '#ffffff', camera, layers, text: readingText(step) };
      }),
    };
  }

  const start = board(record.start ? await readProject(join(site, record.start)) : { scenes: [] });
  const calls = [];
  let last = JSON.stringify(start);
  const { folder, close } = await replay(record, async (index, projectFolder) => {
    const { tool, arguments: args } = record.calls[index];
    const now = board(await readProject(projectFolder));
    const text = JSON.stringify(now);
    const count = args.elements?.length ?? args.ids?.length;
    calls.push({
      tool,
      ...(args.stepId || args.id ? { stepId: tool === 'duplicate_step' || tool === 'create_step' ? args.id : args.stepId } : {}),
      ...(count === undefined ? {} : { count }),
      // How much the agent wrote for this call: the page paces the call by it.
      weight: JSON.stringify(args).length,
      ...(text === last ? {} : { board: now }),
    });
    last = text;
  });

  try {
    let port = 0;
    const server = createServer((request, response) => {
      response.setHeader('Cache-Control', 'no-store');
      response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' data:; base-uri 'none'; object-src 'none'");
      const url = new URL(request.url ?? '/', `http://127.0.0.1:${port}`);
      if (request.method !== 'GET' || request.headers.host !== `127.0.0.1:${port}`) { response.writeHead(404).end(); return; }
      if (url.pathname === '/frames') { response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ docs, jobs })); return; }
      const path = normalize(decodeURIComponent(url.pathname)).replace(/^\/+/, '') || 'index.html';
      if (path.split('/').includes('..')) { response.writeHead(404).end(); return; }
      const file = path.startsWith('excalidraw/fonts/') ? join(fonts, path.slice('excalidraw/fonts/'.length))
        : path.startsWith('project/') ? join(folder, path.slice('project/'.length)) : join(app, path);
      void readFile(file).then((bytes) => response.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }).end(bytes))
        .catch(() => response.writeHead(404).end());
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
    const svgs = { light: [], dark: [] };
    let framing;
    try {
      for (const theme of THEMES) {
        for (let from = 0; from < jobs.length; from += BATCH) {
          const profile = await mkdtemp(join(tmpdir(), 'paso-site-chromium-'));
          try {
            const rendered = JSON.parse(await chromiumImage(browser, profile, `http://127.0.0.1:${port}/index.html?theme=${theme}&frames=${from}-${from + BATCH}`));
            for (const page of rendered.pages) svgs[theme][Number(page.id)] = page.svg;
            framing = { content: rendered.content, anchor: rendered.anchor };
          } finally { await rm(profile, { recursive: true, force: true }); }
        }
      }
    } finally { server.close(); server.closeAllConnections(); }

    // Each frame's address: an identical drawing already on the site, or a new file numbered in order.
    const target = new URL(`${run.id}/`, publicAgentRoot);
    await rm(target, { recursive: true, force: true });
    await mkdir(target, { recursive: true });
    const urls = [];
    let written = 0;
    for (let index = 0; index < jobs.length; index += 1) {
      const pair = THEMES.map((theme) => `${svgs[theme][index]}\n`);
      const key = drawingKey(pair);
      if (!known.has(key)) {
        const name = String(written += 1).padStart(2, '0');
        for (const [at, theme] of THEMES.entries()) await writeFile(new URL(`${name}.${theme}.svg`, target), pair[at]);
        known.set(key, `agent/${run.id}/${name}`);
      }
      urls.push(known.get(key));
    }
    const address = (value) => ({ ...value, steps: value.steps.map((step) => ({ ...step, layers: step.layers.map((layer) => urls[layer]) })) });
    const timeline = {
      id: run.id,
      source: await agentSource(run.calls),
      content: framing?.content ?? null,
      anchor: framing?.anchor ?? null,
      start: address(start),
      calls: calls.map((call) => call.board ? { ...call, board: address(call.board) } : call),
    };
    await mkdir(timelineRoot, { recursive: true });
    await writeFile(new URL(`${run.id}.json`, timelineRoot), `${JSON.stringify(timeline, null, 2)}\n`);
    console.log(`${run.id}: ${calls.length} calls, ${jobs.length} frames, ${written} new drawings`);
  } finally { await close(); }
}

const out = await mkdtemp(join(tmpdir(), 'paso-site-render-'));
try {
  await build({ configFile: join(site, 'vite.render.config.ts'), build: { outDir: join(out, 'app') } });
  const wanted = process.argv.slice(2);
  const known = await demoDrawings();
  for (const run of agentRuns.filter((item) => wanted.length === 0 || wanted.includes(item.id))) await renderRun(run, known, join(out, 'app'));
} finally { await rm(out, { recursive: true, force: true }); }
