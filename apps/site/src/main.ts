import { mountPlayer, PLAYER_WORDS, type Demo } from './player';
import type { DemoDeck } from './deck';
import { initialLang, rememberEnglish, saveLang, translatePage, type Lang } from './i18n';
import { mountTrailer } from './trailer';
import modelVsAgent from './decks/model-vs-agent.json';
import batteries from './decks/batteries.json';

/** The diagrams on the page, in the order of their tabs in index.html. The Spanish ones are in es.ts. */
export const DEMOS: Demo[] = [
  { slug: 'model-vs-agent', folder: 'model-vs-agent', deck: modelVsAgent as DemoDeck, note: '' },
  { slug: 'batteries', folder: 'batteries', deck: batteries as DemoDeck, note: 'Drawn for this page by a script. The agent demo below changes two of its steps.' },
];

let lang = initialLang();
rememberEnglish();

const trailerRoot = document.querySelector<HTMLElement>('[data-trailer]');
const trailer = trailerRoot ? mountTrailer(trailerRoot, import.meta.env.BASE_URL, lang) : undefined;

const playerRoot = document.querySelector<HTMLElement>('[data-player]');
const player = playerRoot ? mountPlayer(playerRoot, DEMOS, import.meta.env.BASE_URL) : undefined;

// The agent demo, its code and its recorded runs load only as it comes near the screen.
let agentDemo: { setLang: (lang: Lang) => Promise<void> } | undefined;
const agent = document.querySelector<HTMLElement>('[data-agent-demo]');
if (agent) {
  const observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    observer.disconnect();
    void import('./agent/demo').then(({ mountAgentDemo }) => {
      const demo = mountAgentDemo(agent, import.meta.env.BASE_URL, { lang });
      agentDemo = demo;
      // The language may have changed while the demo loaded.
      void demo.ready.then(() => demo.setLang(lang));
    });
  }, { rootMargin: '600px 0px' });
  observer.observe(agent);
}

// The language switch: the page's words, the trailer, the diagrams and the agent demo change in place. Spanish loads only when it
// is chosen, so the page in English carries none of it.
const buttons = [...document.querySelectorAll<HTMLButtonElement>('[data-lang-switch] [data-lang]')];
const showChoice = () => { for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.lang === lang)); };
async function show(next: Lang) {
  const spanish = next === 'es' ? await import('./es') : undefined;
  if (next !== lang) return;
  translatePage(lang, spanish?.SPANISH);
  showChoice();
  trailer?.setLang(lang);
  player?.setDemos(spanish?.DEMOS_ES ?? DEMOS, PLAYER_WORDS[lang]);
  void agentDemo?.setLang(lang);
}
showChoice();
if (lang !== 'en') void show(lang);
for (const button of buttons) {
  button.addEventListener('click', () => {
    const next = button.dataset.lang as Lang;
    if (next === lang) return;
    lang = next;
    saveLang(lang);
    void show(lang);
  });
}
