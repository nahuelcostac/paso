/**
 * Draws every step of one scene the way Present draws it, with the app's own code (`present/pages.ts`), and hands the
 * SVGs to `scripts/render-demo.mjs` through `#paso-image`, as the board tools' image renderer does. It runs only in
 * the headless Chromium that script starts, never on the site.
 *
 * With `?frames=from-to` it draws the agent demo's frames instead (`scripts/render-agent-demo.mjs`): states of steps
 * during a recorded run, all framed on the anchor of every state, each one whole or only the elements a call added.
 */
import type { Step } from '@paso/shared';
import type { ApiClient } from '../../web/src/lib/api';
import { unionBounds, type Bounds } from '../../web/src/editor/thumbnail-bounds';
import { restoreSceneContent } from '../../web/src/editor/scene-content';
import { presentationAnchor } from '../../web/src/present/framing';
import { drawStep, loadDeck } from '../../web/src/present/pages';

export type RenderedScene = {
  content: Bounds | null;
  anchor: Bounds;
  pages: Array<{ id: string; svg: string; paper: string }>;
};

/** One frame of the agent demo: the state `doc` of a step, whole, or only the elements in `only`. */
export type FrameJob = { doc: number; only?: string[] };

const query = new URLSearchParams(window.location.search);
const theme = query.get('theme') === 'dark' ? 'dark' : 'light';
const frames = query.get('frames');
// The reads Present makes from the service, answered from the scene's own files.
const asset = async (_projectId: string, path: string) => {
  const response = await fetch(`./project/${path}`);
  if (!response.ok) throw new Error(`Missing asset ${path}`);
  return response;
};

async function drawScene(): Promise<RenderedScene> {
  const steps = await (await fetch('./snapshot')).json() as Step[];
  const api = { listSteps: async () => steps.map((document) => ({ document, revision: '' })), asset } as unknown as ApiClient;
  const deck = await loadDeck(api, 'demo', 'demo');
  const pages: RenderedScene['pages'] = [];
  for (const step of deck.steps) {
    const { svg, paper } = await drawStep(api, 'demo', deck, step, theme);
    pages.push({ id: step.id, svg: svg.outerHTML, paper });
  }
  return { content: deck.content, anchor: deck.anchor, pages };
}

async function drawFrames(range: string): Promise<RenderedScene> {
  const [from, to] = range.split('-').map(Number);
  const { docs, jobs } = await (await fetch('./frames')).json() as { docs: Step[]; jobs: FrameJob[] };
  const api = { asset } as unknown as ApiClient;
  const { elements, bounds } = await restoreSceneContent(docs);
  const content = bounds.length > 0 ? unionBounds(bounds) : null;
  const deck = { steps: [], content, anchor: presentationAnchor(content) };
  const pages: RenderedScene['pages'] = [];
  for (let index = from; index < Math.min(to, jobs.length); index += 1) {
    const job = jobs[index];
    const only = job.only && new Set(job.only);
    const document = docs[job.doc];
    const step = { id: document.id, revision: '', document, elements: only ? elements[job.doc].filter((element) => only.has(element.id)) : elements[job.doc] };
    const { svg, paper } = await drawStep(api, 'demo', deck, step, theme);
    pages.push({ id: String(index), svg: svg.outerHTML, paper });
  }
  return { content, anchor: deck.anchor, pages };
}

try {
  const rendered = frames ? await drawFrames(frames) : await drawScene();
  const output = document.createElement('pre');
  output.id = 'paso-image';
  output.textContent = JSON.stringify(rendered);
  document.body.replaceChildren(output);
} catch (error) {
  console.error(error);
  document.body.textContent = 'Paso image unavailable.';
}
