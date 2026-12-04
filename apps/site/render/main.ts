/**
 * Draws every step of one scene the way Present draws it, with the app's own code (`present/pages.ts`), and hands the
 * SVGs to `scripts/render-demo.mjs` through `#paso-image`, as the board tools' image renderer does. It runs only in
 * the headless Chromium that script starts, never on the site.
 */
import type { Step } from '@paso/shared';
import type { ApiClient } from '../../web/src/lib/api';
import type { Bounds } from '../../web/src/editor/thumbnail-bounds';
import { drawStep, loadDeck } from '../../web/src/present/pages';

export type RenderedScene = {
  content: Bounds | null;
  anchor: Bounds;
  pages: Array<{ id: string; svg: string; paper: string }>;
};

const theme = new URLSearchParams(window.location.search).get('theme') === 'dark' ? 'dark' : 'light';
try {
  const steps = await (await fetch('./snapshot')).json() as Step[];
  // The two reads Present makes from the service, answered from the scene's own files.
  const api = {
    listSteps: async () => steps.map((document) => ({ document, revision: '' })),
    asset: async (_projectId: string, path: string) => {
      const response = await fetch(`./project/${path}`);
      if (!response.ok) throw new Error(`Missing asset ${path}`);
      return response;
    },
  } as unknown as ApiClient;
  const deck = await loadDeck(api, 'demo', 'demo');
  const pages: RenderedScene['pages'] = [];
  for (const step of deck.steps) {
    const { svg, paper } = await drawStep(api, 'demo', deck, step, theme);
    pages.push({ id: step.id, svg: svg.outerHTML, paper });
  }
  const output = document.createElement('pre');
  output.id = 'paso-image';
  output.textContent = JSON.stringify({ content: deck.content, anchor: deck.anchor, pages } satisfies RenderedScene);
  document.body.replaceChildren(output);
} catch (error) {
  console.error(error);
  document.body.textContent = 'Paso image unavailable.';
}
