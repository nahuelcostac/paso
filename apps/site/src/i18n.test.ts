// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ATTRS_ES, PAGE_ES, SPANISH } from './i18n-es';
import { initialLang, rememberEnglish, resetTranslations, saveLang, translatePage } from './i18n';

const html = readFileSync(join(import.meta.dirname, '../index.html'), 'utf8');
const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!;

beforeEach(() => {
  document.documentElement.innerHTML = html.slice(html.indexOf('<head>'), html.lastIndexOf('</html>'));
  resetTranslations();
  window.localStorage.clear();
});
afterEach(() => resetTranslations());

describe('the page in Spanish', () => {
  it('has Spanish for every marked part of the page, and nothing left over', () => {
    const keys = [...document.querySelectorAll('[data-i18n]')].map((element) => element.getAttribute('data-i18n'));
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.sort()).toEqual(Object.keys(PAGE_ES).sort());
  });

  it('translates every label and tooltip, except names that stay as they are', () => {
    // A language is named in its own language; the player names each diagram as it shows it (player.ts).
    const kept = new Set(['English', 'Español', 'Model vs agent']);
    for (const element of document.body.querySelectorAll('[aria-label], [title], [aria-roledescription]')) {
      for (const name of ['aria-label', 'title', 'aria-roledescription']) {
        const value = element.getAttribute(name);
        if (value === null || kept.has(value)) continue;
        expect(ATTRS_ES[value], `${name}="${value}"`).toBeDefined();
        expect(element.getAttribute('data-i18n-attrs')?.split(','), `${name}="${value}"`).toContain(name);
      }
    }
  });

  it('switches the words in place and back, with the language, the title and the description', () => {
    rememberEnglish();
    const english = document.body.innerHTML;
    translatePage('es', SPANISH);
    expect(document.documentElement.lang).toBe('es');
    expect(document.title).toBe('Paso: explícalo paso a paso');
    expect($('meta[name="description"]').getAttribute('content')).toMatch(/^Paso es una pizarra gratuita/);
    expect($('#agent-title').textContent).toBe('Crea o edita con agentes');
    expect($('[data-agent-send]').getAttribute('aria-label')).toBe('Enviar');
    expect($('[data-action="first"]').title).toBe('Primer paso (Inicio)');
    expect($('.foot').textContent).toContain('Por Nahuel Costa');
    expect($('.foot a[href="https://nahuelcosta.com"]').textContent).toBe('Nahuel Costa');
    // Links and markup inside the words survive.
    expect($('[data-i18n="facts.open"] a').getAttribute('href')).toBe('https://github.com/nahuelcostac/paso');
    translatePage('en');
    expect(document.body.innerHTML).toBe(english);
    expect(document.documentElement.lang).toBe('en');
    expect(document.title).toBe('Paso: explain it step by step');
  });

  it.each(['en', 'es'] as const)('omits the computer-service card in %s', (lang) => {
    translatePage(lang, SPANISH);
    expect(document.querySelector('[data-i18n="facts.talks"]')).toBeNull();
    expect($('.facts__list').textContent).not.toMatch(/Talks only to your computer|Solo habla con tu ordenador/);
  });
});

describe('the language to start in', () => {
  it('is English, unless the address asks or the visitor chose before', () => {
    expect(initialLang({ search: '' })).toBe('en');
    expect(initialLang({ search: '?lang=es' })).toBe('es');
    expect(initialLang({ search: '?lang=fr' })).toBe('en');
    saveLang('es');
    expect(initialLang({ search: '' })).toBe('es');
    expect(initialLang({ search: '?lang=en' })).toBe('en');
  });
});
