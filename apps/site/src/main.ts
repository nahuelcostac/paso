import { mountPlayer, type Demo } from './player';
import type { DemoDeck } from './deck';
import modelVsAgent from './decks/model-vs-agent.json';
import batteries from './decks/batteries.json';

/** The diagrams on the page, in the order of their tabs in index.html. */
export const DEMOS: Demo[] = [
  { slug: 'model-vs-agent', deck: modelVsAgent as DemoDeck, note: 'From the author’s own board, translated from Spanish.' },
  { slug: 'batteries', deck: batteries as DemoDeck, note: 'Drawn by an AI agent through Paso’s board tools.' },
];

const player = document.querySelector<HTMLElement>('[data-player]');
if (player) mountPlayer(player, DEMOS, import.meta.env.BASE_URL);

// The agent demo, its code and its recorded runs load only as it comes near the screen.
const agent = document.querySelector<HTMLElement>('[data-agent-demo]');
if (agent) {
  const observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    observer.disconnect();
    void import('./agent/demo').then(({ mountAgentDemo }) => mountAgentDemo(agent, import.meta.env.BASE_URL));
  }, { rootMargin: '600px 0px' });
  observer.observe(agent);
}
