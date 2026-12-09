// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SCENARIOS } from './content';
import { mountAgentDemo } from './demo';
import { plan, runLength, type Timeline } from './run';

const html = readFileSync(join(import.meta.dirname, '../../index.html'), 'utf8');
const timeline = (id: string) => JSON.parse(readFileSync(join(import.meta.dirname, 'timelines', `${id}.json`), 'utf8')) as Timeline;
const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const $$ = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const tabs = () => $$('[data-board-steps] button');
const current = () => tabs().findIndex((tab) => tab.getAttribute('aria-current') === 'step');
const pick = async (id: string) => {
  const radio = $<HTMLInputElement>(`input[value="${id}"]`);
  radio.checked = true;
  radio.dispatchEvent(new Event('change'));
  await vi.waitFor(() => expect($<HTMLButtonElement>('[data-agent-send]').disabled).toBe(false));
};

let fetches: ReturnType<typeof vi.fn>;
beforeEach(() => {
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>'));
  fetches = vi.fn(() => Promise.reject(new Error('The demo must not fetch')));
  vi.stubGlobal('fetch', fetches);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the agent demo, shown whole (reduced motion)', () => {
  it('answers a request with the whole run at once, and undoes it', async () => {
    const demo = mountAgentDemo($('[data-agent-demo]'), '/paso/', { reducedMotion: () => true });
    await demo.ready;
    // It starts on the heart, one step the agent builds on.
    expect($('[data-board-empty]').hidden).toBe(true);
    expect(tabs().map((tab) => tab.textContent)).toEqual(['01']);
    $<HTMLButtonElement>('[data-agent-send]').click();
    const log = $('[data-agent-log]');
    expect(log.querySelector('.msg-user')?.textContent).toBe('Add one step per wave (P, PR, QRS and T), each with a card that explains it.');
    const add = SCENARIOS[0];
    for (const entry of add.script) if ('say' in entry) expect(log.textContent).toContain(entry.say.replace(/\*\*/g, ''));
    expect(log.querySelectorAll('.work li')).toHaveLength(timeline('add').calls.length);
    expect(log.querySelector('.work code')?.textContent).toBe('read_scene');
    expect(tabs().map((tab) => tab.textContent)).toEqual(['01', '02', '03', '04', '05']);
    expect($('[data-board-scene]').textContent).toBe('How the heart beats');
    expect($('.run-end').textContent).toMatch(/\d\d:\d\d · 4 changes/);
    expect(demo.state()).toMatchObject({ run: 'done', played: 13 });

    [...log.querySelectorAll('button')].find((button) => button.textContent === 'Undo run')!.click();
    expect($('[data-agent-undo]').hasAttribute('open')).toBe(true);
    expect($$('[data-undo-lines] li').map((line) => line.textContent)).toEqual(['4 steps the agent created are deleted.']);
    $<HTMLButtonElement>('[data-undo-confirm]').click();
    // Back to the heart it started from.
    expect(tabs().map((tab) => tab.textContent)).toEqual(['01']);
    expect($('[data-board-title]').textContent).toBe('The heart');
    expect($('.run-end').textContent).toMatch(/· Undone$/);
    expect(document.activeElement).toBe($('[data-agent-send]'));
  });

  it('starts a request on the steps it attaches, and changes only those', async () => {
    const demo = mountAgentDemo($('[data-agent-demo]'), '/paso/', { reducedMotion: () => true });
    await demo.ready;
    await pick('steps');
    expect($('[data-agent-target]').textContent).toBe('01Batteries');
    expect($$('[data-agent-attachments] .attachment__step').map((chip) => chip.textContent)).toEqual([
      'Batteries·03Discharging: ions inside, electrons outside', 'Batteries·05Charging: the charger pushes them back',
    ]);
    const before = demo.state().board;
    // A step chip opens its step.
    $$('[data-agent-attachments] .attachment__step')[1].click();
    expect(current()).toBe(4);
    $<HTMLButtonElement>('[data-agent-send]').click();
    const after = demo.state().board;
    const changed = after.steps.filter((step, index) => step.layers.join() !== before.steps[index].layers.join()).map((step) => step.id);
    expect(changed).toEqual(['b3-discharge', 'b5-charge']);
    expect($('.run-end').textContent).toMatch(/2 changes/);
  });

  it('shows the handout and the sketch it sends, from the site itself', async () => {
    const demo = mountAgentDemo($('[data-agent-demo]'), '/paso/', { reducedMotion: () => true });
    await demo.ready;
    await pick('file');
    const doc = $<HTMLAnchorElement>('[data-agent-attachments] .attachment__doc');
    expect(doc.getAttribute('href')).toBe('/paso/agent/files/battery-packs.pdf');
    expect(doc.textContent).toBe('battery-packs.pdfPDF · 47 KB');
    await pick('image');
    expect($<HTMLImageElement>('[data-agent-attachments] img').getAttribute('src')).toBe('/paso/agent/files/einthoven-sketch.jpg');
    $<HTMLButtonElement>('[data-agent-send]').click();
    expect($('.attachments--sent img').getAttribute('src')).toBe('/paso/agent/files/einthoven-sketch.jpg');
    // Every picture on the board is one of the site's own drawings.
    for (const image of $$('[data-board-stage] img')) expect(image.getAttribute('src')).toMatch(/^\/paso\/(agent|demo)\/[\w-]+\/[\w-]+\.(light|dark)\.svg$/);
    expect(tabs()).toHaveLength(5);
  });

  it('moves between the steps with the keyboard', async () => {
    const demo = mountAgentDemo($('[data-agent-demo]'), '/paso/', { reducedMotion: () => true });
    await demo.ready;
    await pick('steps');
    const screen = $('[data-board-screen]');
    expect(screen.tabIndex).toBe(0);
    screen.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(current()).toBe(1);
    screen.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(current()).toBe(7);
    tabs()[7].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(current()).toBe(6);
    expect(document.activeElement).toBe(tabs()[6]);
    expect($('[data-board-title]').textContent).toBe('Ageing: a film that traps lithium');
  });
});

describe('the agent demo in Spanish', () => {
  it('plays the Spanish run, in Spanish words, from the Spanish drawings', async () => {
    const demo = mountAgentDemo($('[data-agent-demo]'), '/paso/', { lang: 'es', reducedMotion: () => true });
    await demo.ready;
    expect($('[data-agent-request]').textContent).toBe('Añade un paso por onda (P, PR, QRS y T) con una tarjeta que la explique.');
    expect($('[data-agent-target]').textContent).toBe('01Cómo late el corazón');
    $<HTMLButtonElement>('[data-agent-send]').click();
    expect($('[data-board-scene]').textContent).toBe('Cómo late el corazón');
    expect($('.work li')?.textContent).toBe('Ha leído la escenaread_scene');
    expect($('.run-end').textContent).toMatch(/\d\d:\d\d · 4 cambios/);
    for (const image of $$('[data-board-stage] img')) expect(image.getAttribute('src')).toMatch(/^\/paso\/agent\/add-es\//);
    [...$('[data-agent-log]').querySelectorAll('button')].find((button) => button.textContent === 'Deshacer ejecución')!.click();
    expect($$('[data-undo-lines] li').map((line) => line.textContent)).toEqual(['Se borran 4 pasos que creó el agente.']);
  });

  it('starts the request over in the other language, on the same option', async () => {
    const demo = mountAgentDemo($('[data-agent-demo]'), '/paso/', { reducedMotion: () => true });
    await demo.ready;
    await pick('steps');
    $<HTMLButtonElement>('[data-agent-send]').click();
    expect(demo.state()).toMatchObject({ run: 'done', lang: 'en' });
    await demo.setLang('es');
    expect(demo.state()).toMatchObject({ scenario: 'steps', lang: 'es', run: undefined });
    expect($('[data-agent-log]').children).toHaveLength(0);
    expect($('[data-agent-target]').textContent).toBe('01Baterías');
    expect($$('[data-agent-attachments] .attachment__title').map((chip) => chip.textContent)).toEqual(['Descarga: iones por dentro, electrones por fuera', 'Carga: el cargador los devuelve']);
    expect(tabs()).toHaveLength(8);
    expect(tabs()[0].getAttribute('aria-label')).toBe('Paso 1: Dentro de una celda de iones de litio');
    expect($<HTMLButtonElement>('[data-agent-send]').getAttribute('aria-label')).toBe('Enviar');
    await demo.setLang('en');
    expect($('[data-agent-target]').textContent).toBe('01Batteries');
  });

  it('stops a run on screen when the language changes', async () => {
    vi.useFakeTimers();
    const demo = mountAgentDemo($('[data-agent-demo]'), '/paso/', { reducedMotion: () => false });
    await demo.ready;
    $<HTMLButtonElement>('[data-agent-send]').click();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(demo.state().run).toBe('running');
    await demo.setLang('es');
    expect($('[data-board-pill]').hidden).toBe(true);
    expect($$('input[name="agent-request"]').every((radio) => !(radio as HTMLInputElement).disabled)).toBe(true);
    await vi.advanceTimersByTimeAsync(40_000);
    // Nothing from the old run lands afterwards: the board stays on the heart it starts from.
    expect($('[data-agent-log]').children).toHaveLength(0);
    expect(tabs()).toHaveLength(1);
  });
});

describe('the agent demo at the pace of a run', () => {
  it('thinks, calls its tools one by one, lands each change, and can be played again', async () => {
    vi.useFakeTimers();
    const demo = mountAgentDemo($('[data-agent-demo]'), '/paso/', { reducedMotion: () => false });
    await demo.ready;
    await pick('steps');
    const send = $<HTMLButtonElement>('[data-agent-send]');
    send.click();
    expect(send.getAttribute('aria-label')).toBe('Stop');
    expect($$('input[name="agent-request"]').every((radio) => (radio as HTMLInputElement).disabled)).toBe(true);
    expect($('[data-board-pill]').hidden).toBe(false);
    expect($('.working').textContent).toBe('Working · 0 s');
    await vi.advanceTimersByTimeAsync(1_000);
    // The first call runs: its row spins, and nothing has changed yet.
    expect($('.work .work__now')?.textContent).toBe('Reading the scene');
    expect($('[data-board-pill-text]').textContent).toBe('Your agent is reading');
    expect(demo.state().played).toBe(0);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(demo.state().played).toBeGreaterThan(0);
    const steps = SCENARIOS.find((scenario) => scenario.id === 'steps')!;
    await vi.advanceTimersByTimeAsync(runLength(plan(steps, timeline('steps'))));
    expect(demo.state()).toMatchObject({ run: 'done', played: 7 });
    expect(send.getAttribute('aria-label')).toBe('Send');
    expect($('[data-board-pill]').hidden).toBe(true);
    expect($('.run-end').textContent).toMatch(/2 changes/);
    // The board ends on the last step the agent changed, with the new drawing fading in.
    expect(current()).toBe(4);
    expect($('[data-board-stage] img:last-child').className).toBe('is-new');

    // Again: the same request starts over, from the same board.
    send.click();
    expect($$('.agent__turn')).toHaveLength(1);
    expect(demo.state()).toMatchObject({ run: 'running', played: 0 });
    await vi.advanceTimersByTimeAsync(7_000);
    $<HTMLButtonElement>('[data-board-stop]').click();
    const played = demo.state().played;
    expect(demo.state().run).toBe('stopped');
    expect($('.run-end').textContent).toMatch(/^Stopped · \d\d:\d\d · /);
    expect($('.i--spin')).toBeNull();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(demo.state().played).toBe(played);
    expect(fetches).not.toHaveBeenCalled();
  });

  it('starts a new conversation when another request is picked', async () => {
    const demo = mountAgentDemo($('[data-agent-demo]'), '/paso/', { reducedMotion: () => true });
    await demo.ready;
    $<HTMLButtonElement>('[data-agent-send]').click();
    expect(tabs()).toHaveLength(5);
    await pick('file');
    expect($('[data-agent-log]').children).toHaveLength(0);
    expect(tabs()).toHaveLength(0);
    expect($('[data-agent-request]').textContent).toBe('Make a scene from this handout for my class.');
  });
});
