import type { DemoDeck } from './deck';
import type { Demo } from './player';
import modelVsAgentEs from './decks/model-vs-agent-es.json';
import batteriesEs from './decks/batteries-es.json';

/** Everything the page needs in Spanish, loaded only when Spanish is chosen: its words and its diagrams. */
export { SPANISH } from './i18n-es';

export const DEMOS_ES: Demo[] = [
  { slug: 'model-vs-agent', folder: 'model-vs-agent-es', deck: modelVsAgentEs as DemoDeck, note: 'De la pizarra del propio autor, en su versión original.' },
  { slug: 'batteries', folder: 'batteries-es', deck: batteriesEs as DemoDeck, note: 'Dibujada para esta página con un script. La demo del agente, más abajo, cambia dos de sus pasos.' },
];
