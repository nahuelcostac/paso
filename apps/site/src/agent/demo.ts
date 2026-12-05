import { anchorRect, cameraZoom, presentationFrame } from '../../../web/src/present/framing';
import type { Lang } from '../i18n';
import { scenariosFor, type DemoAttachment, type Scenario, type ScenarioId } from './content';
import { icon } from './icons';
import {
  GAP, READ_TOOLS, THINK, TYPE_SPEED, boardAfter, inlineParts, layerUrl, plan, runChanges, runMeta, toolDetail, toolLabel, undoLines,
  type Beat, type Board, type Timeline, type TimelineCall,
} from './run';

type Theme = 'light' | 'dark';
type RunState = 'running' | 'done' | 'stopped' | 'undone';
type Run = { scenario: Scenario; timeline: Timeline; played: number; state: RunState; turn: HTMLElement; cancelled: boolean; timer?: number; endedAt?: Date };

export type AgentDemoOptions = {
  /** The language to start in. */
  lang?: Lang;
  /** Reads a run's timeline. The page imports the JSON next to this file; tests can pass their own. */
  load?: (id: ScenarioId, lang: Lang) => Promise<Timeline>;
  /** Shows each run whole at once, without the pace of a real run. Defaults to the visitor's `prefers-reduced-motion`. */
  reducedMotion?: () => boolean;
};

const LOADERS: Record<Lang, Record<ScenarioId, () => Promise<{ default: unknown }>>> = {
  en: {
    scratch: () => import('./timelines/scratch.json'),
    steps: () => import('./timelines/steps.json'),
    file: () => import('./timelines/file.json'),
    image: () => import('./timelines/image.json'),
  },
  es: {
    scratch: () => import('./timelines/scratch-es.json'),
    steps: () => import('./timelines/steps-es.json'),
    file: () => import('./timelines/file-es.json'),
    image: () => import('./timelines/image-es.json'),
  },
};
const loadTimeline = async (id: ScenarioId, lang: Lang) => (await LOADERS[lang][id]()).default as Timeline;

/** What the demo says around the chat and the canvas, in each language of the page. */
type DemoWords = {
  noScenes: string; emptyProject: string; wholeProject: string; untitled: string;
  step: (n: number) => string; stepTab: (n: number, title: string) => string; goToStep: (n: number) => string;
  boardText: (scene: string, n: number, total: number, title: string, text: string) => string;
  openStep: (scene: string, number: string, title: string) => string;
  openDocument: (name: string, type: string, size: string) => string; documentLabel: (name: string, type: string, size: string) => string;
  openImage: (name: string) => string; imageAlt: (alt: string, name: string) => string;
  attachments: string; attachedSent: string; send: string; stop: string; undoRun: string;
  working: (seconds: number) => string; thinking: string; writing: string; reading: string; changingStep: string; changingBoard: string;
};
const WORDS: Record<Lang, DemoWords> = {
  en: {
    noScenes: 'No scenes yet', emptyProject: 'The project has no scenes yet.', wholeProject: 'The whole project', untitled: 'Untitled',
    step: (n) => `Step ${n}`, stepTab: (n, title) => `Step ${n}: ${title}`, goToStep: (n) => `Go to step ${n}`,
    boardText: (scene, n, total, title, text) => `${scene}, step ${n} of ${total}: ${title}. The drawing reads: ${text}`,
    openStep: (scene, number, title) => `Open step ${scene} · ${number} ${title}`,
    openDocument: (name, type, size) => `Open ${name}, ${type}, ${size}`, documentLabel: (name, type, size) => `${name}, ${type}, ${size} (opens the file)`,
    openImage: (name) => `Open ${name}`, imageAlt: (alt, name) => `${alt} (${name}, opens the picture)`,
    attachments: 'Attachments', attachedSent: 'Attached to this message', send: 'Send', stop: 'Stop', undoRun: 'Undo run',
    working: (seconds) => `Working · ${seconds} s`, thinking: 'Your agent is thinking', writing: 'Your agent is writing', reading: 'Your agent is reading',
    changingStep: 'Your agent is changing step', changingBoard: 'Your agent is changing the board',
  },
  es: {
    noScenes: 'Aún no hay escenas', emptyProject: 'El proyecto aún no tiene escenas.', wholeProject: 'Todo el proyecto', untitled: 'Sin título',
    step: (n) => `Paso ${n}`, stepTab: (n, title) => `Paso ${n}: ${title}`, goToStep: (n) => `Ir al paso ${n}`,
    boardText: (scene, n, total, title, text) => `${scene}, paso ${n} de ${total}: ${title}. El dibujo dice: ${text}`,
    openStep: (scene, number, title) => `Abrir el paso ${scene} · ${number} ${title}`,
    openDocument: (name, type, size) => `Abrir ${name}, ${type}, ${size}`, documentLabel: (name, type, size) => `${name}, ${type}, ${size} (abre el archivo)`,
    openImage: (name) => `Abrir ${name}`, imageAlt: (alt, name) => `${alt} (${name}, abre la imagen)`,
    attachments: 'Adjuntos', attachedSent: 'Adjuntos a este mensaje', send: 'Enviar', stop: 'Detener', undoRun: 'Deshacer ejecución',
    working: (seconds) => `Trabajando · ${seconds} s`, thinking: 'Tu agente está pensando', writing: 'Tu agente está escribiendo', reading: 'Tu agente está leyendo',
    changingStep: 'Tu agente está cambiando el paso', changingBoard: 'Tu agente está cambiando la pizarra',
  },
};
const pad = (value: number) => String(value).padStart(2, '0');

function required<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`The agent demo is missing ${selector}`);
  return element;
}
function make<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}
/** The agent's words as the app shows them: bold and code kept, the rest plain. */
function inline(target: HTMLElement, text: string) {
  target.replaceChildren(...inlineParts(text).map((part) => part.kind === 'text' ? document.createTextNode(part.text) : make(part.kind, undefined, part.text)));
}

/**
 * The agent demo: the app's chat beside a canvas, playing a recorded run. Nothing is sent anywhere: each request's
 * words are written in content.ts, and its tool calls and their drawings were recorded from a real run through Paso's
 * board tools (scripts/render-agent-demo.mjs). The only files it reads are the site's own drawings and attachments.
 */
export function mountAgentDemo(root: HTMLElement, base: string, options: AgentDemoOptions = {}) {
  const load = options.load ?? loadTimeline;
  const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const reduced = options.reducedMotion ?? (() => Boolean(motion?.matches));
  const dark = window.matchMedia?.('(prefers-color-scheme: dark)');
  let theme: Theme = dark?.matches ? 'dark' : 'light';

  const target = required<HTMLElement>(root, '[data-agent-target]');
  const log = required<HTMLElement>(root, '[data-agent-log]');
  const radios = [...root.querySelectorAll<HTMLInputElement>('input[name="agent-request"]')];
  const attachRow = required<HTMLElement>(root, '[data-agent-attachments]');
  const requestText = required<HTMLElement>(root, '[data-agent-request]');
  const send = required<HTMLButtonElement>(root, '[data-agent-send]');
  const screen = required<HTMLElement>(root, '[data-board-screen]');
  const paper = required<HTMLElement>(root, '[data-board-paper]');
  const stage = required<HTMLElement>(root, '[data-board-stage]');
  const empty = required<HTMLElement>(root, '[data-board-empty]');
  const pill = required<HTMLElement>(root, '[data-board-pill]');
  const pillText = required<HTMLElement>(root, '[data-board-pill-text]');
  const pillChip = required<HTMLElement>(root, '[data-board-pill-chip]');
  const stop = required<HTMLButtonElement>(root, '[data-board-stop]');
  const sceneName = required<HTMLElement>(root, '[data-board-scene]');
  const stepList = required<HTMLElement>(root, '[data-board-steps]');
  const stepTitle = required<HTMLElement>(root, '[data-board-title]');
  const boardText = required<HTMLElement>(root, '[data-board-text]');
  const dialog = required<HTMLDialogElement>(root, '[data-agent-undo]');
  const undoList = required<HTMLElement>(root, '[data-undo-lines]');
  const undoConfirm = required<HTMLButtonElement>(root, '[data-undo-confirm]');
  const undoCancel = required<HTMLButtonElement>(root, '[data-undo-cancel]');

  let lang: Lang = options.lang ?? 'en';
  let words = WORDS[lang];
  let scenario = scenariosFor(lang)[0];
  let timeline: Timeline | undefined;
  let board: Board = { scene: null, steps: [] };
  let viewed = 0;
  /** The step the agent is changing, marked on its tab while the run goes on. */
  let working: string | undefined;
  /** Drawings that just landed, which fade in once. */
  const fresh = new Set<string>();
  let run: Run | undefined;
  let choosing = 0;
  const decoded = new Map<string, Promise<void>>();

  /** Gets a drawing ready to paint, once per theme. */
  function ready(layer: string) {
    const url = layerUrl(base, layer, theme);
    let known = decoded.get(url);
    if (!known) {
      const image = new Image();
      image.src = url;
      known = (typeof image.decode === 'function' ? image.decode() : Promise.resolve()).catch(() => {});
      decoded.set(url, known);
    }
    return known;
  }

  // ——— The board ———

  /** The screen's size, and the frame Present gives the scene on it. */
  function framing() {
    const box = screen.getBoundingClientRect();
    const viewport = { width: Math.max(box.width, 1), height: Math.max(box.height, 1) };
    return { viewport, frame: presentationFrame(timeline?.content ?? null, viewport) };
  }

  /** Zooms to the camera of the step on screen, as Present does: gliding when it changes, in place when the screen resizes. */
  function zoomStage(glide: boolean) {
    const camera = board.steps[viewed]?.camera;
    const { viewport, frame } = framing();
    const zoom = camera ? cameraZoom(camera, frame, viewport) : { scale: 1, x: 0, y: 0 };
    stage.dataset.motion = glide && !reduced() ? 'camera' : 'none';
    stage.style.transform = zoom.scale === 1 && zoom.x === 0 && zoom.y === 0 ? '' : `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})`;
  }

  function place(image: HTMLImageElement) {
    if (!timeline?.anchor) return;
    const rect = anchorRect(timeline.anchor, framing().frame);
    image.style.left = `${rect.left}px`;
    image.style.top = `${rect.top}px`;
    image.style.width = `${rect.width}px`;
    image.style.height = `${rect.height}px`;
  }

  function showStep() {
    const step = board.steps[viewed];
    empty.hidden = board.steps.length > 0;
    sceneName.textContent = board.scene ?? words.noScenes;
    stepTitle.textContent = step ? step.title || words.step(viewed + 1) : '';
    paper.style.background = step?.paper ?? '';
    boardText.textContent = step ? words.boardText(board.scene ?? '', viewed + 1, board.steps.length, step.title, step.text) : words.emptyProject;
    // The drawings already on screen stay, so nothing flashes: a step that only gained layers gets just those.
    const layers = step?.layers ?? [];
    const shown = [...stage.querySelectorAll<HTMLImageElement>('img:not(.is-old)')];
    const kept = shown.length <= layers.length && shown.every((image, at) => image.dataset.src === layerUrl(base, layers[at], theme));
    const fading = !reduced() && layers.some((layer) => fresh.has(layer));
    if (!kept) {
      // A redrawn step fades in over the drawing it replaces, which leaves once it is covered.
      stage.querySelectorAll('img.is-old').forEach((image) => image.remove());
      for (const image of shown) { if (fading) image.classList.add('is-old'); else image.remove(); }
      if (fading) window.setTimeout(() => { for (const image of shown) image.remove(); }, 450);
    }
    stage.append(...layers.slice(kept ? shown.length : 0).map((layer) => {
      const image = new Image();
      image.alt = '';
      image.decoding = 'async';
      image.draggable = false;
      image.src = image.dataset.src = layerUrl(base, layer, theme);
      if (fresh.has(layer) && !reduced()) image.className = 'is-new';
      place(image);
      return image;
    }));
    fresh.clear();
    zoomStage(true);
    // The step tabs: one per step, the one on screen current, the one the agent changes marked.
    const tabs = board.steps.map((item, index) => {
      const tab = make('button', 'board__step', pad(index + 1));
      tab.type = 'button';
      tab.title = item.title || words.step(index + 1);
      tab.setAttribute('aria-label', words.stepTab(index + 1, item.title || words.untitled));
      if (index === viewed) tab.setAttribute('aria-current', 'step');
      if (item.id === working) tab.dataset.working = '';
      tab.tabIndex = index === viewed ? 0 : -1;
      tab.addEventListener('click', () => view(index));
      tab.addEventListener('keydown', (event) => {
        const to = event.key === 'ArrowRight' ? index + 1 : event.key === 'ArrowLeft' ? index - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? board.steps.length - 1 : -1;
        if (to < 0 || to >= board.steps.length) return;
        event.preventDefault();
        view(to);
        (stepList.children[to] as HTMLElement | undefined)?.focus();
      });
      return tab;
    });
    stepList.replaceChildren(...tabs);
    const current = stepList.children[viewed] as HTMLElement | undefined;
    current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  function view(index: number) {
    if (index < 0 || index >= board.steps.length) return;
    viewed = index;
    showStep();
  }

  /** Puts a board on screen, showing the step `stepId` (or the step in view, kept by its ID). */
  function setBoard(next: Board, stepId?: string) {
    const keep = stepId ?? board.steps[viewed]?.id;
    const before = new Map(board.steps.map((step) => [step.id, new Set(step.layers)]));
    for (const step of next.steps) for (const layer of step.layers) if (before.has(step.id) && !before.get(step.id)!.has(layer)) fresh.add(layer);
    board = next;
    const at = next.steps.findIndex((step) => step.id === keep);
    viewed = at >= 0 ? at : Math.min(viewed, Math.max(0, next.steps.length - 1));
    showStep();
  }

  screen.addEventListener('keydown', (event) => {
    const to = event.key === 'ArrowRight' || event.key === 'PageDown' ? viewed + 1 : event.key === 'ArrowLeft' || event.key === 'PageUp' ? viewed - 1
      : event.key === 'Home' ? 0 : event.key === 'End' ? board.steps.length - 1 : undefined;
    if (to === undefined) return;
    event.preventDefault();
    view(to);
  });
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { for (const image of stage.querySelectorAll('img')) place(image); zoomStage(false); }).observe(screen);
  dark?.addEventListener('change', () => { theme = dark.matches ? 'dark' : 'light'; showStep(); });

  // ——— The composer ———

  function attachmentChip(item: DemoAttachment, sent: boolean) {
    const li = make('li', `attachment attachment--${item.kind}`);
    if (item.kind === 'step') {
      const chip = make('button', 'attachment__step');
      chip.type = 'button';
      chip.title = words.openStep(item.scene, pad(item.number), item.title);
      chip.setAttribute('aria-label', chip.title);
      chip.append(make('span', 'attachment__scene', item.scene), make('span', 'attachment__sep', '·'), make('span', 'attachment__num', pad(item.number)), make('span', 'attachment__title', item.title));
      chip.querySelector('.attachment__sep')?.setAttribute('aria-hidden', 'true');
      chip.addEventListener('click', () => { const at = board.steps.findIndex((step) => step.id === item.stepId); if (at >= 0) view(at); });
      li.append(chip);
    } else if (item.kind === 'document') {
      const link = make('a', 'attachment__doc');
      link.href = `${base}${item.href}`;
      link.target = '_blank';
      link.rel = 'noopener';
      link.title = words.openDocument(item.name, item.type, item.size);
      link.setAttribute('aria-label', words.documentLabel(item.name, item.type, item.size));
      const tile = make('span', 'attachment__icon');
      tile.append(icon('fileText'));
      const text = make('span', 'attachment__text');
      text.append(make('span', 'attachment__name', item.name), make('span', 'attachment__meta', `${item.type} · ${item.size}`));
      link.append(tile, text);
      li.append(link);
    } else {
      const link = make('a', 'attachment__image');
      link.href = `${base}${item.src}`;
      link.target = '_blank';
      link.rel = 'noopener';
      link.title = words.openImage(item.name);
      const image = new Image();
      image.src = `${base}${item.src}`;
      image.alt = words.imageAlt(item.alt, item.name);
      image.draggable = false;
      link.append(image);
      li.append(link);
      if (sent) li.classList.add('attachment--large');
    }
    return li;
  }

  function attachmentRow(items: DemoAttachment[], sent: boolean) {
    const row = make('ul', sent ? 'attachments attachments--sent' : 'attachments');
    row.setAttribute('aria-label', sent ? words.attachedSent : words.attachments);
    row.append(...items.map((item) => attachmentChip(item, sent)));
    return row;
  }

  function showRequest() {
    requestText.textContent = scenario.request;
    attachRow.replaceChildren(...(scenario.attachments.length ? [attachmentRow(scenario.attachments, false)] : []));
    target.replaceChildren(...(scenario.target ? [make('span', 'agent__scene-num', pad(scenario.target.number))] : []), make('span', 'agent__title', scenario.target?.name ?? words.wholeProject));
  }

  function setRunning(running: boolean) {
    for (const radio of radios) radio.disabled = running;
    send.setAttribute('aria-label', running ? words.stop : words.send);
    send.title = running ? words.stop : words.send;
    send.replaceChildren(icon(running ? 'square' : 'arrowUp'));
    send.dataset.running = running ? 'true' : 'false';
    pill.hidden = !running;
    root.toggleAttribute('data-running', running);
  }

  /** Picks a request: a new conversation, and the board it starts from. */
  async function choose(id: ScenarioId) {
    const picked = scenariosFor(lang).find((item) => item.id === id);
    if (!picked || run?.state === 'running') return;
    scenario = picked;
    const mine = ++choosing;
    run = undefined;
    log.replaceChildren();
    showRequest();
    send.disabled = true;
    const loaded = await load(id, lang);
    if (mine !== choosing) return;
    timeline = loaded;
    working = undefined;
    viewed = 0;
    setBoard(loaded.start);
    send.disabled = false;
  }

  // ——— The run ———

  const wait = (ms: number, current: Run) => new Promise<boolean>((resolve) => { window.setTimeout(() => resolve(!current.cancelled), ms); });
  const scrollLog = () => { log.scrollTop = log.scrollHeight; };

  function toolRow(call: TimelineCall, stepNumber: number | undefined, running: boolean) {
    const row = make('li');
    const draw = () => {
      const iconName = running ? 'loader' : ['create_scene', 'create_step', 'duplicate_step'].includes(call.tool) ? 'filePlus' : READ_TOOLS.has(call.tool) ? 'eye' : 'pencil';
      const parts: Node[] = [icon(iconName, running ? 'i i--spin' : 'i'), make('span', running ? 'work__now' : '', toolLabel(call.tool, running, lang))];
      if (stepNumber) {
        const chip = make('button', 'chip chip--agent', String(stepNumber));
        chip.type = 'button';
        chip.setAttribute('aria-label', words.goToStep(stepNumber));
        chip.title = words.step(stepNumber);
        const stepId = call.stepId;
        chip.addEventListener('click', () => { const at = board.steps.findIndex((step) => step.id === stepId); if (at >= 0) view(at); });
        parts.push(chip);
      }
      parts.push(make('code', 'work__detail', toolDetail(call, lang)));
      row.replaceChildren(...parts);
    };
    draw();
    return { row, finish: () => { running = false; draw(); } };
  }

  /** Where the step a call names is on the board it leaves: its number, from 1. */
  function stepNumber(call: TimelineCall, after: Board) {
    const at = after.steps.findIndex((step) => step.id === call.stepId);
    return at >= 0 ? at + 1 : undefined;
  }

  /** The list of tool rows the next call joins: the one just before `before` (or at the end), or a new one after the agent's words. */
  function workList(turn: HTMLElement, before: Element | null = null) {
    const last = before ? before.previousElementSibling : turn.lastElementChild;
    if (last?.classList.contains('work')) return last as HTMLUListElement;
    const list = make('ul', 'work');
    turn.insertBefore(list, before);
    return list;
  }

  function sayParagraph(turn: HTMLElement, text: string) {
    const paragraph = make('p', 'msg-agent');
    turn.append(paragraph);
    inline(paragraph, text);
    return paragraph;
  }

  function finish(current: Run, state: Exclude<RunState, 'running'>) {
    current.state = state;
    current.endedAt = new Date();
    window.clearInterval(current.timer);
    working = undefined;
    setRunning(false);
    showStep();
    current.turn.querySelector('.working')?.remove();
    current.turn.querySelector('.caret')?.remove();
    current.turn.querySelector('.i--spin')?.closest('li')?.remove();
    const end = make('div', 'run-end');
    const changes = runChanges(current.timeline, current.played).total;
    end.append(make('span', 'run-end__meta', runMeta(changes, current.endedAt, state, lang)), make('span', 'spacer'));
    if (changes > 0) {
      const undo = make('button', 'btn btn--bare');
      undo.type = 'button';
      undo.append(icon('undo'), document.createTextNode(words.undoRun));
      undo.addEventListener('click', () => askUndo(current, undo));
      end.append(undo);
    }
    current.turn.append(end);
    scrollLog();
  }

  async function play(current: Run, beats: Beat[]) {
    const { turn } = current;
    const status = make('p', 'working', words.working(0));
    turn.append(status);
    const started = Date.now();
    current.timer = window.setInterval(() => { status.textContent = words.working(Math.floor((Date.now() - started) / 1000)); }, 1000);
    pillText.textContent = words.thinking;
    pillChip.hidden = true;
    // The drawings come in the order the run needs them.
    void (async () => {
      for (const { board: after } of current.timeline.calls) for (const step of after?.steps ?? []) for (const layer of step.layers) { if (current.cancelled) return; await ready(layer); }
    })();
    if (!(await wait(THINK, current))) return;
    for (const beat of beats) {
      if (beat.kind === 'say') {
        const paragraph = make('p', 'msg-agent');
        const shown = make('span');
        shown.setAttribute('aria-hidden', 'true');
        const whole = make('span', 'sr-only');
        inline(whole, beat.text);
        const caret = make('span', 'caret');
        caret.setAttribute('aria-hidden', 'true');
        paragraph.append(whole, shown, caret);
        turn.insertBefore(paragraph, status);
        pillText.textContent = words.writing;
        pillChip.hidden = true;
        // Word by word, at a steady pace.
        const pieces = beat.text.split(/(?<=\s)/);
        let typed = '';
        for (const word of pieces) {
          typed += word;
          inline(shown, typed);
          scrollLog();
          if (!(await wait(word.length * TYPE_SPEED, current))) return;
        }
        caret.remove();
        if (!(await wait(GAP, current))) return;
        continue;
      }
      const after = beat.call.board ?? boardAfter(current.timeline, beat.index);
      const number = stepNumber(beat.call, after);
      const list = workList(turn, status);
      const { row, finish: done } = toolRow(beat.call, number, true);
      list.append(row);
      scrollLog();
      const writes = !READ_TOOLS.has(beat.call.tool);
      working = writes ? beat.call.stepId : undefined;
      pillText.textContent = writes ? (number ? words.changingStep : words.changingBoard) : words.reading;
      pillChip.hidden = !(writes && number);
      pillChip.textContent = number ? String(number) : '';
      const landed = beat.call.board?.steps.find((step) => step.id === beat.call.stepId)?.layers ?? [];
      const ok = await Promise.all([wait(beat.duration, current), ...landed.map(ready)]);
      if (!ok[0] || current.cancelled) return;
      current.played = beat.index + 1;
      done();
      if (beat.call.board) setBoard(beat.call.board, beat.call.stepId);
      else if (writes) showStep();
      if (!(await wait(GAP, current))) return;
    }
    finish(current, 'done');
  }

  /** Sends the chosen request: the person's message, then the agent's run. */
  function start() {
    if (!timeline || run?.state === 'running') return;
    // The same request again starts over, from the same board.
    log.replaceChildren();
    working = undefined;
    setBoard(timeline.start);
    const turn = make('div', 'agent__turn');
    if (scenario.attachments.length) turn.append(attachmentRow(scenario.attachments, true));
    turn.append(make('p', 'msg-user', scenario.request));
    log.append(turn);
    const beats = plan(scenario, timeline);
    const current: Run = { scenario, timeline, played: 0, state: 'running', turn, cancelled: false };
    run = current;
    if (reduced()) {
      // The whole run at once: what the agent said and did, and the board it left.
      for (const beat of beats) {
        if (beat.kind === 'say') sayParagraph(turn, beat.text);
        else workList(turn).append(toolRow(beat.call, stepNumber(beat.call, beat.call.board ?? boardAfter(timeline, beat.index)), false).row);
      }
      current.played = timeline.calls.length;
      const lastStep = [...timeline.calls].reverse().find((call) => call.board && call.stepId)?.stepId;
      setBoard(boardAfter(timeline, current.played), lastStep);
      finish(current, 'done');
      return;
    }
    setRunning(true);
    scrollLog();
    void play(current, beats);
  }

  function stopRun() {
    if (run?.state !== 'running') return;
    run.cancelled = true;
    finish(run, 'stopped');
    send.focus();
  }

  // ——— Undo ———

  let undoing: { current: Run; button: HTMLButtonElement } | undefined;
  function askUndo(current: Run, button: HTMLButtonElement) {
    undoing = { current, button };
    undoList.replaceChildren(...undoLines(current.timeline, current.played, lang).map((line) => make('li', undefined, line)));
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
    undoCancel.focus();
  }
  function closeUndo() {
    if (typeof dialog.close === 'function' && dialog.open) dialog.close(); else dialog.removeAttribute('open');
  }
  undoCancel.addEventListener('click', () => { closeUndo(); undoing?.button.focus(); undoing = undefined; });
  undoConfirm.addEventListener('click', () => {
    if (!undoing) return;
    const { current, button } = undoing;
    undoing = undefined;
    closeUndo();
    current.state = 'undone';
    setBoard(current.timeline.start);
    const meta = current.turn.querySelector('.run-end__meta');
    if (meta) meta.textContent = runMeta(runChanges(current.timeline, current.played).total, current.endedAt ?? new Date(), 'undone', lang);
    button.remove();
    send.focus();
  });
  dialog.addEventListener('cancel', () => { undoing?.button.focus(); undoing = undefined; });

  for (const radio of radios) radio.addEventListener('change', () => { if (radio.checked) void choose(radio.value as ScenarioId); });
  send.addEventListener('click', () => { if (run?.state === 'running') stopRun(); else start(); });
  stop.addEventListener('click', stopRun);

  const checked = radios.find((radio) => radio.checked)?.value as ScenarioId | undefined;
  root.dataset.ready = 'true';
  /** The page changed language: a run on screen stops, and the same request starts over in the new language. */
  function setLang(next: Lang) {
    if (next === lang) return Promise.resolve();
    if (run?.state === 'running') { run.cancelled = true; window.clearInterval(run.timer); run.state = 'stopped'; setRunning(false); }
    if (undoing) { closeUndo(); undoing = undefined; }
    lang = next;
    words = WORDS[lang];
    // The send button keeps its words while it waits; the radios' labels are the page's (index.html, translated with it).
    send.setAttribute('aria-label', words.send);
    send.title = words.send;
    return choose(scenario.id);
  }

  return {
    ready: choose(checked ?? scenario.id),
    setLang,
    state: () => ({ scenario: scenario.id, lang, run: run?.state, played: run?.played ?? 0, board, viewed }),
  };
}
