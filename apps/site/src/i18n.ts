/** The languages of the page. index.html is written in English; Spanish replaces its words in place. */
export type Lang = 'en' | 'es';
export const LANGS: Lang[] = ['en', 'es'];
const STORAGE_KEY = 'paso-site-lang';

const isLang = (value: unknown): value is Lang => value === 'en' || value === 'es';

/** The language to start in: `?lang=` in the address, else the visitor's last choice, else English. */
export function initialLang(location: Pick<Location, 'search'> = window.location): Lang {
  const asked = new URLSearchParams(location.search).get('lang');
  if (isLang(asked)) return asked;
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (isLang(saved)) return saved;
  } catch { /* no storage: English */ }
  return 'en';
}

/** Remembers the visitor's choice, in this browser only. */
export function saveLang(lang: Lang) {
  try { window.localStorage.setItem(STORAGE_KEY, lang); } catch { /* the choice lasts until the page is closed */ }
}

/** A language's words for the page (src/i18n-es.ts): each `data-i18n` key's HTML, each translated attribute by its English value, the title and the description. */
export type PageWords = { page: Record<string, string>; attrs: Record<string, string>; title: string; description: string };

let META = { title: '', description: '' };

let english: { texts: Map<Element, string>; attrs: Map<Element, Record<string, string>> } | undefined;

/**
 * Reads the page's English, as index.html wrote it, before anything changes it. The page calls it once at start, before
 * the player and the agent demo put their own words in.
 */
export function rememberEnglish(root: Document = document) {
  if (english) return english;
  META = { title: root.title, description: root.querySelector('meta[name="description"]')?.getAttribute('content') ?? '' };
  english = { texts: new Map(), attrs: new Map() };
  for (const element of root.querySelectorAll('[data-i18n]')) english.texts.set(element, element.innerHTML);
  for (const element of root.querySelectorAll('[data-i18n-attrs]')) {
    const names = (element.getAttribute('data-i18n-attrs') ?? '').split(',');
    english.attrs.set(element, Object.fromEntries(names.map((name) => [name, element.getAttribute(name) ?? ''])));
  }
  return english;
}

/**
 * Puts the page's own words in a language: every `data-i18n` element, every translated attribute, the title and the
 * description. English is the page's own; another language brings its words (loaded only when it is chosen).
 */
export function translatePage(lang: Lang, words?: PageWords, root: Document = document) {
  const other = lang === 'en' ? undefined : words;
  const description = root.querySelector('meta[name="description"]');
  const english = rememberEnglish(root);
  for (const [element, html] of english.texts) {
    const key = element.getAttribute('data-i18n') ?? '';
    element.innerHTML = other?.page[key] ?? html;
  }
  for (const [element, values] of english.attrs) {
    for (const [name, value] of Object.entries(values)) element.setAttribute(name, other?.attrs[value] ?? value);
  }
  root.documentElement.lang = lang;
  root.title = other?.title ?? META.title;
  description?.setAttribute('content', other?.description ?? META.description);
}

/** Forgets the English read from the page (for tests that load a new page). */
export function resetTranslations() { english = undefined; }
