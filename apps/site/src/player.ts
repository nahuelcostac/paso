import { keyAction, moveIndex, preparationOrder, type PresentAction } from '../../web/src/present/navigation';
import type { Viewport } from '../../web/src/present/framing';
import { cameraMotion, drawingUrl, placeStep, PLAYER_VIEW, type DemoDeck } from './deck';
import type { Lang } from './i18n';

/** A diagram on the page: its tab (`slug`), the folder its drawings are in (public/demo/<folder>/), its steps and a note on where it comes from. */
export type Demo = { slug: string; folder: string; deck: DemoDeck; note: string };

/** What the player says, in each language of the page. */
export type PlayerWords = {
  step: (number: number) => string;
  where: (number: number, total: number) => string;
  describe: (scene: string, number: number, total: number, title: string, text: string) => string;
  loading: string;
  failed: string;
  fullScreen: string;
  exitFullScreen: string;
  exitFullScreenTitle: string;
};
export const PLAYER_WORDS: Record<Lang, PlayerWords> = {
  en: {
    step: (number) => `Step ${number}`,
    where: (number, total) => `Step ${number} of ${total}`,
    describe: (scene, number, total, title, text) => `${scene}, step ${number} of ${total}: ${title}. The drawing reads: ${text}`,
    loading: 'Loading the drawing…',
    failed: "Couldn't draw this step.",
    fullScreen: 'Full screen',
    exitFullScreen: 'Exit full screen',
    exitFullScreenTitle: 'Exit full screen (Esc)',
  },
  es: {
    step: (number) => `Paso ${number}`,
    where: (number, total) => `Paso ${number} de ${total}`,
    describe: (scene, number, total, title, text) => `${scene}, paso ${number} de ${total}: ${title}. El dibujo dice: ${text}`,
    loading: 'Cargando el dibujo…',
    failed: 'No se ha podido dibujar este paso.',
    fullScreen: 'Pantalla completa',
    exitFullScreen: 'Salir de pantalla completa',
    exitFullScreenTitle: 'Salir de pantalla completa (Esc)',
  },
};
type Theme = 'light' | 'dark';
type Page = { key: string; element: HTMLDivElement; ready: Promise<boolean> };

/** More ticks than this would not fit: the numbers alone say where you are (Present's limit). */
const MAX_TICKS = 24;
const pad = (value: number) => String(value).padStart(2, '0');

function required<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`The player is missing ${selector}`);
  return element;
}

/**
 * A small Present on the page. The drawings were made by the app's own exporter (scripts/render-demo.mjs); this
 * frames them with Present's framing and moves between them as Present does: the next steps are decoded before they
 * are needed, the new step fades in over the one it replaces, and a step's camera glides into place.
 */
export function mountPlayer(root: HTMLElement, list: Demo[], base: string, language: PlayerWords = PLAYER_WORDS.en) {
  let demos = list;
  let words = language;
  const tabs = [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const panel = required<HTMLElement>(root, '[role="tabpanel"]');
  const screen = required<HTMLElement>(root, '[data-screen]');
  const view = required<HTMLElement>(root, '[data-view]');
  const paper = required<HTMLElement>(root, '[data-paper]');
  const stage = required<HTMLElement>(root, '[data-stage]');
  const loading = required<HTMLElement>(root, '[data-loading]');
  const title = required<HTMLElement>(root, '[data-title]');
  const where = required<HTMLElement>(root, '[data-where]');
  const ticks = required<HTMLElement>(root, '[data-ticks]');
  const count = required<HTMLElement>(root, '[data-count]');
  const text = required<HTMLElement>(root, '[data-text]');
  const note = required<HTMLElement>(root, '[data-note]');
  const fullscreen = required<HTMLButtonElement>(root, '[data-fullscreen]');
  const buttons: Record<string, HTMLButtonElement> = Object.fromEntries([...root.querySelectorAll<HTMLButtonElement>('[data-action]')].map((button) => [button.dataset.action ?? '', button]));

  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  let theme: Theme = dark.matches ? 'dark' : 'light';
  let demo = demos[0];
  let index = 0;
  let shown: number | undefined;
  let current: Page | undefined;
  let viewport: Viewport = PLAYER_VIEW;
  let started = false;
  let generation = 0;
  const pages = new Map<string, Page>();

  const keyOf = (position: number) => `${demo.folder}/${demo.deck.steps[position].id}/${theme}`;

  /** A step's page, made once and kept while it is near the one on screen. Its drawing is decoded before it is shown. */
  function page(position: number): Page {
    const key = keyOf(position);
    const known = pages.get(key);
    if (known) return known;
    const step = demo.deck.steps[position];
    const element = document.createElement('div');
    element.className = 'present__page';
    element.dataset.state = 'ready';
    const background = document.createElement('div');
    background.className = 'present__paper';
    background.style.background = step.paper;
    const image = new Image();
    image.alt = '';
    image.decoding = 'async';
    image.draggable = false;
    image.src = drawingUrl(base, demo.folder, step.id, theme);
    place(image);
    element.append(background, image);
    stage.append(element);
    const ready = image.decode().then(() => true, () => false);
    const made = { key, element, ready };
    pages.set(key, made);
    return made;
  }

  /** Puts a page's drawing on the deck's anchor. Every step of a scene shares it, so it does not depend on the step. */
  function place(image: HTMLImageElement) {
    const { rect } = placeStep(demo.deck, 0, viewport);
    image.style.left = `${rect.left}px`;
    image.style.top = `${rect.top}px`;
    image.style.width = `${rect.width}px`;
    image.style.height = `${rect.height}px`;
  }

  /** The camera of the step on screen. */
  function zoomStage() {
    const { zoom } = placeStep(demo.deck, shown ?? index, viewport);
    stage.style.transform = zoom.scale === 1 && zoom.x === 0 && zoom.y === 0 ? '' : `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})`;
  }

  /** Fits the view to the screen: the export's 16:10 view scaled to the page, or the real screen in full screen. */
  function resize() {
    const box = screen.getBoundingClientRect();
    const full = document.fullscreenElement === screen;
    viewport = full ? { width: box.width, height: box.height } : PLAYER_VIEW;
    view.style.width = `${viewport.width}px`;
    view.style.height = `${viewport.height}px`;
    view.style.transform = full ? '' : `scale(${box.width / PLAYER_VIEW.width})`;
    for (const { element } of pages.values()) {
      const image = element.querySelector('img');
      if (image) place(image);
    }
    // A new size is not a move: no glide, as in Present.
    stage.dataset.motion = 'none';
    zoomStage();
  }

  function describe() {
    const { deck } = demo;
    const step = deck.steps[index];
    title.textContent = step.title || words.step(index + 1);
    where.setAttribute('aria-label', words.where(index + 1, deck.steps.length));
    count.textContent = `${pad(index + 1)} / ${pad(deck.steps.length)}`;
    ticks.replaceChildren(...(deck.steps.length <= MAX_TICKS ? deck.steps.map((_, position) => {
      const tick = document.createElement('i');
      if (position === index) tick.className = 'on';
      return tick;
    }) : []));
    text.textContent = words.describe(deck.name, index + 1, deck.steps.length, step.title, step.text);
    screen.setAttribute('aria-label', deck.name);
    buttons.first.disabled = buttons.previous.disabled = index === 0;
    buttons.next.disabled = buttons.last.disabled = index === deck.steps.length - 1;
    paper.style.background = step.paper;
  }

  /** Shows the step at `index` once its drawing is ready, and gets its neighbours ready. */
  async function show() {
    const mine = ++generation;
    describe();
    const wanted = page(index);
    const near = new Set(preparationOrder(index, demo.deck.steps.length).map((position) => page(position).key));
    const ok = await wanted.ready;
    if (mine !== generation) return;
    loading.hidden = true;
    if (!ok) { loading.textContent = words.failed; loading.hidden = false; }
    // Current on top, then the one it fades over; the neighbours wait underneath, already decoded.
    const motion = cameraMotion(demo.deck, shown, index);
    for (const candidate of pages.values()) {
      if (candidate === wanted) continue;
      if (candidate === current) candidate.element.dataset.state = 'previous';
      else if (near.has(candidate.key)) candidate.element.dataset.state = 'ready';
      else { candidate.element.remove(); pages.delete(candidate.key); }
    }
    wanted.element.dataset.state = 'current';
    stage.dataset.motion = motion;
    current = wanted;
    shown = index;
    zoomStage();
  }

  function act(action: Exclude<PresentAction, 'exit'>) {
    const next = moveIndex(action, index, demo.deck.steps.length);
    if (next === index) return;
    index = next;
    void show();
  }

  function choose(slug: string, focus = false) {
    const chosen = demos.find((item) => item.slug === slug);
    if (!chosen) return;
    for (const tab of tabs) {
      const selected = tab.dataset.slug === slug;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (selected) { panel.setAttribute('aria-labelledby', tab.id); if (focus) tab.focus(); }
    }
    if (chosen === demo && started) return;
    demo = chosen;
    note.textContent = demo.note;
    index = 0;
    shown = undefined;
    current = undefined;
    for (const { element } of pages.values()) element.remove();
    pages.clear();
    loading.textContent = words.loading;
    loading.hidden = false;
    if (started) void show(); else describe();
  }

  for (const tab of tabs) {
    tab.addEventListener('click', () => choose(tab.dataset.slug ?? ''));
    // Tabs: the arrows move between them, Home and End go to the ends.
    tab.addEventListener('keydown', (event) => {
      const at = tabs.indexOf(tab);
      const to = event.key === 'ArrowRight' ? (at + 1) % tabs.length : event.key === 'ArrowLeft' ? (at - 1 + tabs.length) % tabs.length
        : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
      if (to < 0) return;
      event.preventDefault();
      choose(tabs[to].dataset.slug ?? '', true);
    });
  }
  for (const [action, button] of Object.entries(buttons)) button.addEventListener('click', () => act(action as Exclude<PresentAction, 'exit'>));

  // Present's keys on the screen. Left and right also work when nothing has focus and the player is in view.
  const handle = (event: KeyboardEvent, scoped: boolean) => {
    const action = keyAction(event);
    if (!action || action === 'exit') return;
    if (!scoped && !['next', 'previous'].includes(action)) return;
    event.preventDefault();
    act(action);
  };
  screen.addEventListener('keydown', (event) => handle(event, true));
  let inView = false;
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || !inView || (document.activeElement && document.activeElement !== document.body)) return;
    handle(event, false);
  });

  if (screen.requestFullscreen && document.fullscreenEnabled) {
    fullscreen.hidden = false;
    fullscreen.addEventListener('click', () => {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void screen.requestFullscreen().then(() => screen.focus()).catch(() => {});
    });
    document.addEventListener('fullscreenchange', () => { labelFullscreen(); resize(); });
  }
  new ResizeObserver(() => resize()).observe(screen);
  let laser: { showCursor: () => void } | undefined;
  dark.addEventListener('change', () => {
    theme = dark.matches ? 'dark' : 'light';
    laser?.showCursor();
    if (!started) return;
    for (const { element } of pages.values()) element.remove();
    pages.clear();
    current = undefined;
    void show();
  });

  function labelFullscreen() {
    const full = document.fullscreenElement === screen;
    fullscreen.setAttribute('aria-label', full ? words.exitFullScreen : words.fullScreen);
    fullscreen.title = full ? words.exitFullScreenTitle : words.fullScreen;
  }

  choose(demo.slug);
  // The drawings load once the player comes near the screen, so they never hold up the rest of the page. So does
  // the laser: hold the pointer on the drawing, as in Present.
  new IntersectionObserver((entries) => {
    inView = entries.some((entry) => entry.isIntersecting);
    if (inView && !started) {
      started = true;
      void show();
      void import('./laser').then(({ mountLaser }) => { laser = mountLaser(screen, () => theme); });
    }
  }, { rootMargin: '300px 0px' }).observe(screen);

  return {
    /** The same diagrams in another language: the tab and the step on screen stay. */
    setDemos(next: Demo[], nextWords: PlayerWords) {
      demos = next;
      words = nextWords;
      demo = demos.find((item) => item.slug === demo.slug) ?? demos[0];
      index = Math.min(index, demo.deck.steps.length - 1);
      note.textContent = demo.note;
      labelFullscreen();
      shown = undefined;
      current = undefined;
      for (const { element } of pages.values()) element.remove();
      pages.clear();
      if (started) void show(); else describe();
    },
  };
}
