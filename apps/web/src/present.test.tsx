// @vitest-environment jsdom
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startServer } from '@paso/server';
import { App } from './App';
import type { Draft, Recovery } from './editor/step-store';
import { ApiClient, type ClientConfig } from './lib/api';
import { connectPresenter, presenterSession, type PresenterSnapshot } from './present/presenter-channel';

/**
 * Present with the real app, service, store and keyboard. Two edges are stand-ins because jsdom has no canvas:
 * Excalidraw itself and the drawing of a page. Bounds and fidelity are measured in a real browser instead.
 */
const mocks = vi.hoisted(() => ({ renders: [] as string[], failing: new Set<string>() }));
vi.mock('./editor/StepCanvas', () => import('./editor/canvas-stand-in'));
vi.mock('./editor/use-thumbnails', () => ({ useThumbnails: () => ({ svgs: {}, titles: {} }) }));
// jsdom has no PointerEvent: without it, a pointer event fired in a test carries no button or coordinates.
if (typeof window.PointerEvent === 'undefined') {
  class TestPointerEvent extends MouseEvent { pointerId: number; constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; } }
  window.PointerEvent = TestPointerEvent as unknown as typeof PointerEvent;
}
vi.mock('./editor/scene-content', () => ({ restoreSceneContent: async (steps: Array<{ elements: Array<{ isDeleted: boolean; x: number; y: number; width: number; height: number }> }>) => {
  const elements = steps.map((step) => step.elements.filter((element) => !element.isDeleted));
  return { elements, bounds: elements.filter((drawn) => drawn.length > 0).map((drawn) => [Math.min(...drawn.map((e) => e.x)), Math.min(...drawn.map((e) => e.y)), Math.max(...drawn.map((e) => e.x + e.width)), Math.max(...drawn.map((e) => e.y + e.height))]) };
} }));
vi.mock('./present/pages', async (original) => {
  const real = await original<typeof import('./present/pages')>();
  return { ...real, renderPage: async (_api: unknown, _project: string, deck: import('./present/pages').Deck, step: import('./present/pages').DeckStep, theme: 'light' | 'dark') => {
    mocks.renders.push(step.id);
    if (mocks.failing.has(step.id)) throw new Error('no se puede');
    return { key: real.pageKey(deck, step, theme), stepId: step.id, url: `page:${step.id}:${step.document.elements.map((e) => e.id).join('+')}`, image: new Blob(['preview']), content: deck.content, anchor: deck.anchor, paper: '#ffffff' };
  } };
});

// Export draws with Excalidraw and saves through the browser: the dialog's own behaviour is what these tests check.
const exports = vi.hoisted(() => ({ calls: [] as Array<Record<string, unknown>>, saved: [] as Array<Record<string, unknown>>, fail: false }));
vi.mock('./export/slides', async (original) => ({ ...(await original<typeof import('./export/slides')>()), exportScene: async (input: Record<string, unknown> & { onProgress?: (p: { done: number; total: number }) => void }) => {
  const { projectId, sceneId, sceneName, format, theme, onProgress } = input;
  exports.calls.push({ projectId, sceneId, sceneName, format, theme });
  if (exports.fail) throw new Error('No hay memoria.');
  onProgress?.({ done: 1, total: 1 });
  return { bytes: new Uint8Array([1]), fileName: `${String(input.sceneName)}.${String(input.format)}`, mimeType: 'application/octet-stream' };
} }));
vi.mock('./export/save', () => ({ saveExport: async (file: Record<string, unknown>) => { exports.saved.push(file); return true; } }));

vi.setConfig({ testTimeout: 30_000 });
// Each wait crosses a real service. The default second is too short on a busy machine.
configure({ asyncUtilTimeout: 5000 });
type Service = Awaited<ReturnType<typeof startServer>>;
const token = 'present-test-session-token-with-32-chars-plus';
const memory = (): Recovery => { const drafts = new Map<string, Draft>(); return { read: async (key) => drafts.get(key), write: async (key, draft) => { drafts.set(key, structuredClone(draft)); }, remove: async (key) => { drafts.delete(key); } }; };
let service: Service; let dataDir: string; let config: ClientConfig; let api: ApiClient; let recovery: Recovery;
const box = (id: string, x = 0) => ({ id, type: 'rectangle', version: 1, versionNonce: 1, isDeleted: false, x, y: 0, width: 100, height: 100 });

beforeEach(async () => {
  mocks.renders.length = 0; mocks.failing.clear();
  exports.calls.length = 0; exports.saved.length = 0; exports.fail = false;
  window.localStorage.removeItem('paso.export-format');
  URL.revokeObjectURL ??= () => {};
  // Its own folder, so the app's files beside the data (runs, workspace list) are not shared with other tests.
  dataDir = join(await mkdtemp(join(tmpdir(), 'paso-present-')), 'projects');
  window.history.replaceState(null, '', '/');
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  service = await startServer({ dataDir, port: 0, sessionToken: token, allowedOrigins: [window.location.origin], pollIntervalMs: 100,
    // The agent panel asks which harnesses are installed: never run the real ones from a test.
    harnessDetection: { searchPaths: [], loginShell: false } });
  config = { baseUrl: service.url, token }; api = new ApiClient(config); recovery = memory();
});
afterEach(async () => { cleanup(); await service.close(); await rm(dirname(dataDir), { recursive: true, force: true }); });

/** Steps with the given elements. The address opens the step at `start`. */
async function open(contents: Array<Array<ReturnType<typeof box>>>, start = 0) {
  const { document: project } = await api.createProject({ name: 'Diagrama' });
  const sceneId = (await api.createScene(project.id, 'Escena')).document.id;
  const steps: string[] = [];
  for (const elements of contents) steps.push((await api.createStep(project.id, sceneId, { elements })).document.id);
  window.location.hash = `#/${project.id}/canvas/${sceneId}${steps[start] ? `/${steps[start]}` : ''}`;
  render(<App config={config} recovery={recovery} />);
  return { projectId: project.id, sceneId, steps };
}
const hashStep = () => window.location.hash.replace(/^#\//, '').split('/')[3];
const present = () => screen.findByRole('button', { name: 'Present' });
const stage = () => screen.findByRole('dialog', { name: 'Presentation' });
const shownImage = () => document.querySelector('.present__page[data-state="current"] img');
const expectShown = (stepId: string) => waitFor(() => expect(document.querySelector('.present__page[data-state="current"]')).toHaveAttribute('data-step-id', stepId));
const expectIndicator = (label: string) => waitFor(() => expect(screen.getByRole('status', { name: label })).toBeInTheDocument());
/**
 * Waits for the canvas with a plain query. The service runs on this test's thread, and every failed `findBy` attempt
 * formats the whole page for its error: in a long scene that took the thread from the service on a slow machine, and
 * the canvas never came.
 */
const canvasShown = () => waitFor(() => expect(document.querySelector('[data-testid="canvas"]')).not.toBeNull());
async function start(user: ReturnType<typeof userEvent.setup>) {
  await canvasShown();
  await waitFor(async () => expect(await present()).toBeEnabled());
  await user.click(await present());
  return stage();
}

describe('the Present button', () => {
  it('is over the top right corner of the canvas, and of the Studio too, and presents from there', async () => {
    const user = userEvent.setup();
    await open([[box('a')]]);
    const button = await present();
    expect(within(document.querySelector<HTMLElement>('.canvas__corner')!).getByRole('button', { name: 'Present' })).toBe(button);
    await user.click(await screen.findByRole('button', { name: 'Studio' }));
    const studio = await screen.findByRole('main', { name: 'Studio' });
    const again = within(studio).getByRole('button', { name: 'Present' });
    expect(again.closest('.canvas__corner')).not.toBeNull();
    await waitFor(() => expect(again).toBeEnabled());
    await user.click(again);
    await stage();
    await user.keyboard('{Escape}');
    // Leaving lands back in the Studio.
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Presentation' })).not.toBeInTheDocument());
    expect(screen.getByRole('main', { name: 'Studio' })).toBeInTheDocument();
  });
  it('is disabled on a scene with no steps, and says why', async () => {
    await open([]);
    const button = await present();
    await waitFor(() => expect(button).toHaveAttribute('title', 'This scene has no steps to present'));
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(screen.queryByRole('dialog', { name: 'Presentation' })).not.toBeInTheDocument();
  });
  it('saves unsaved edits first, so the presentation shows them', async () => {
    const user = userEvent.setup();
    const { projectId, sceneId, steps } = await open([[box('a')], [box('b')]]);
    await canvasShown();
    await user.click(screen.getByRole('button', { name: 'Draw' }));
    await user.click(await present());
    await stage();
    expect((await api.getStep({ projectId, sceneId, stepId: steps[0] })).document.elements.map((e) => e.id)).toEqual(['a', 'drawn-1']);
    await waitFor(() => expect(shownImage()).toHaveAttribute('src', `page:${steps[0]}:a+drawn-1`));
  });
  it('does not present over a conflict, and tells the person', async () => {
    const user = userEvent.setup();
    const { projectId, sceneId, steps } = await open([[box('a')]]);
    await canvasShown();
    await user.click(screen.getByRole('button', { name: 'Draw' }));
    const stored = await api.getStep({ projectId, sceneId, stepId: steps[0] });
    await api.saveStep({ projectId, sceneId, stepId: steps[0] }, stored.revision, { ...stored.document, title: 'externo' });
    await waitFor(() => expect(screen.getByText(/The step changed outside Paso/)).toBeInTheDocument());
    await user.click(await present());
    expect(await screen.findByText("Can't present: step 1 has a conflict.")).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Presentation' })).not.toBeInTheDocument();
    // The notice can be dismissed, and pressing again tells it again.
    await user.click(screen.getAllByRole('button', { name: 'Dismiss notice' })[0]);
    expect(screen.queryByText(/Can't present/)).not.toBeInTheDocument();
  });
  it('does not present when a save fails, and tells the person', async () => {
    const user = userEvent.setup();
    await open([[box('a')]]);
    await canvasShown();
    await waitFor(async () => expect(await present()).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Draw' }));
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => { throw new TypeError('offline'); }) as typeof fetch;
    try {
      await user.click(await present());
      expect(await screen.findByText("Can't present: step 1 couldn't be saved.")).toBeInTheDocument();
      expect(screen.queryByRole('dialog', { name: 'Presentation' })).not.toBeInTheDocument();
    } finally { globalThis.fetch = realFetch; }
  });
  it('says so and returns when the scene cannot be read', async () => {
    const user = userEvent.setup();
    const { projectId, sceneId } = await open([[box('a')]]);
    await canvasShown();
    await waitFor(async () => expect(await present()).toBeEnabled());
    const realList = ApiClient.prototype.listSteps;
    ApiClient.prototype.listSteps = async function (project, scene) { if (project === projectId && scene === sceneId) throw new Error('caído'); return realList.call(this, project, scene); };
    try {
      await user.click(await present());
      expect(await screen.findByText("Couldn't prepare the presentation.")).toBeInTheDocument();
      expect(screen.queryByRole('dialog', { name: 'Presentation' })).not.toBeInTheDocument();
    } finally { ApiClient.prototype.listSteps = realList; }
  });
});

describe('moving through the presentation', () => {
  it('starts from the current step, moves with every key, and leaves on the step last shown', async () => {
    const user = userEvent.setup();
    const { steps } = await open([[box('a')], [box('b')], [box('c')], [box('d')]], 1);
    await start(user);
    await expectShown(steps[1]); await expectIndicator('Step 2 of 4');
    expect(document.querySelectorAll('.indicator__ticks i')).toHaveLength(4);
    expect(document.querySelectorAll('.indicator__ticks i.on')).toHaveLength(1);
    expect(screen.getByText('02 / 04')).toBeInTheDocument();
    for (const [key, target] of [['{ArrowRight}', 2], ['{ArrowRight}', 3], ['{ArrowRight}', 3], ['{ArrowLeft}', 2], ['{PageUp}', 1], ['{PageDown}', 2], [' ', 2], ['{Home}', 0], ['{ArrowLeft}', 0], ['{End}', 3]] as const) {
      await user.keyboard(key);
      await expectShown(steps[target]);
      await expectIndicator(`Step ${target + 1} of 4`);
    }
    await user.keyboard('{Home}'); await user.keyboard('{ArrowRight}'); await user.keyboard('{ArrowRight}');
    await expectShown(steps[2]);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Presentation' })).not.toBeInTheDocument());
    await waitFor(() => expect(hashStep()).toBe(steps[2]));
    await waitFor(() => expect(screen.getByTestId('canvas')).toHaveAttribute('data-step-id', steps[2]));
  });
  it('leaves with “Exit” on the step last shown, and the click does not move the presentation first', async () => {
    const user = userEvent.setup();
    const { steps } = await open([[box('a')], [box('b')], [box('c')]], 1);
    await start(user);
    await expectShown(steps[1]);
    await user.tab();
    expect(screen.getByRole('button', { name: 'Presenter view' })).toHaveFocus();
    await user.tab();
    await user.tab();
    expect(screen.getByRole('button', { name: /Exit/ })).toHaveFocus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Presentation' })).not.toBeInTheDocument());
    await waitFor(() => expect(hashStep()).toBe(steps[1]));
  });
  it('saves and undoes notes in both editors and shows them only when rehearsal notes are enabled', async () => {
    const user = userEvent.setup();
    const { projectId, sceneId, steps } = await open([[box('a')], [box('b')]]);
    await canvasShown();
    const canvas = screen.getByRole('main', { name: 'Canvas' });
    const target = { projectId, sceneId, stepId: steps[0] };
    const notes = 'Primera línea\nSegunda línea';
    const savedNotes = async (targetStep: string, value: string | undefined) => {
      await waitFor(async () => expect((await api.getStep({ ...target, stepId: targetStep })).document.speakerNotes).toBe(value));
    };

    await user.click(within(canvas).getByRole('button', { name: 'Speaker notes' }));
    fireEvent.change(within(canvas).getByRole('textbox', { name: 'Speaker notes' }), { target: { value: notes } });
    await savedNotes(steps[0], notes);
    await user.click(within(canvas).getByRole('button', { name: 'Undo notes' }));
    await savedNotes(steps[0], undefined);
    fireEvent.change(within(canvas).getByRole('textbox', { name: 'Speaker notes' }), { target: { value: notes } });
    await user.click(within(canvas).getByRole('button', { name: 'Speaker notes' }));
    expect(within(canvas).queryByRole('textbox', { name: 'Speaker notes' })).toBeNull();
    await savedNotes(steps[0], notes);

    await user.click(screen.getByRole('button', { name: 'Studio' }));
    const studio = await screen.findByRole('main', { name: 'Studio' });
    expect(await within(studio).findByRole('button', { name: 'Edit speaker notes for step 1' })).toBeVisible();
    await user.click(await within(studio).findByRole('button', { name: 'Add speaker notes to step 2' }));
    const dialog = screen.getByRole('dialog', { name: 'Speaker notes for step 2' });
    const field = await within(dialog).findByRole('textbox', { name: 'Speaker notes' });
    fireEvent.change(field, { target: { value: 'Studio note' } });
    await savedNotes(steps[1], 'Studio note');
    await user.click(within(dialog).getByRole('button', { name: 'Undo notes' }));
    await savedNotes(steps[1], undefined);
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(studio).toBeVisible();

    await user.click(await present());
    const audience = await stage();
    await expectShown(steps[0]);
    expect(within(audience).queryByRole('region', { name: 'Rehearsal notes' })).toBeNull();
    await user.keyboard('n');
    const panel = within(audience).getByRole('region', { name: 'Rehearsal notes' });
    expect(panel).toHaveTextContent('Primera línea Segunda línea');
    await user.click(within(panel).getByRole('button', { name: 'Edit notes' }));
    const rehearsalField = within(panel).getByRole('textbox', { name: 'Speaker notes for step 1' });
    await user.type(rehearsalField, '{End}{Enter}new notes {ArrowLeft}');
    expect(rehearsalField).toHaveValue(`${notes}\nnew notes `);
    await expectShown(steps[0]);
    await user.click(within(panel).getByRole('button', { name: 'Save notes' }));
    await savedNotes(steps[0], `${notes}\nnew notes `);
    await user.click(await within(panel).findByRole('button', { name: 'Edit notes' }));
    const draft = within(panel).getByRole('textbox', { name: 'Speaker notes for step 1' });
    fireEvent.change(draft, { target: { value: 'A new draft' } });
    const fresh = await api.getStep(target);
    await api.saveStep(target, fresh.revision, { ...fresh.document, speakerNotes: 'Edited elsewhere' });
    await user.click(within(panel).getByRole('button', { name: 'Save notes' }));
    expect(await within(panel).findByRole('alert')).toHaveTextContent('These notes changed while you were editing');
    expect(draft).toHaveValue('A new draft');
    await savedNotes(steps[0], 'Edited elsewhere');
    await user.click(within(panel).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(panel).toHaveTextContent('Edited elsewhere'));
    await user.keyboard('{ArrowRight}');
    expect(panel).toHaveTextContent('No speaker notes for this step.');
    await user.keyboard('n');
    expect(panel).not.toBeVisible();
  });
  it('does not touch the address or the Canvas while it presents', async () => {
    const user = userEvent.setup();
    const { steps } = await open([[box('a')], [box('b')]]);
    await start(user);
    await expectShown(steps[0]);
    await user.keyboard('{ArrowRight}'); await expectShown(steps[1]);
    expect(hashStep()).toBe(steps[0]);
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-step-id', steps[0]);
  });
  it('shows the laser only while the pointer is held down, and a click never changes the step', async () => {
    const user = userEvent.setup();
    const { steps } = await open([[box('a')], [box('b')]]);
    const dialog = await start(user);
    await expectShown(steps[0]);
    expect(document.querySelector('.laser')).toBeNull();
    fireEvent.pointerDown(dialog, { button: 0, isPrimary: true, pointerId: 1, clientX: 600, clientY: 200 });
    expect(dialog).toHaveAttribute('data-laser', 'true');
    // The Canvas's laser: a red trail that follows the pointer.
    for (let x = 610; x <= 700; x += 10) fireEvent.pointerMove(window, { pointerId: 1, clientX: x, clientY: 200 + (x - 600) / 2 });
    await waitFor(() => expect(document.querySelector('.laser path')?.getAttribute('d')).toMatch(/^M\d/));
    expect(document.querySelector('.laser path')).toHaveAttribute('fill', 'red');
    fireEvent.pointerUp(dialog, { button: 0, isPrimary: true, pointerId: 1, clientX: 700, clientY: 250 });
    // Released: it fades for a moment, then goes.
    expect(dialog).not.toHaveAttribute('data-laser');
    expect(document.querySelector('.laser')).not.toBeNull();
    await waitFor(() => expect(document.querySelector('.laser')).toBeNull(), { timeout: 3000 });
    // Its cursor, over the drawing.
    expect(dialog.style.getPropertyValue('--laser-cursor')).toMatch(/^url\("data:image\/svg\+xml,/);
    fireEvent.click(dialog, { clientX: window.innerWidth - 10 });
    fireEvent.click(dialog, { clientX: 10 });
    await expectShown(steps[0]);
    // Not on the pager, and not while Space is held to pan.
    fireEvent.pointerDown(within(dialog).getByRole('button', { name: 'Next step' }), { button: 0, isPrimary: true, pointerId: 2 });
    expect(document.querySelector('.laser')).toBeNull();
    fireEvent.keyDown(window, { key: ' ', code: 'Space' });
    fireEvent.pointerDown(dialog, { button: 0, isPrimary: true, pointerId: 3, clientX: 300, clientY: 300 });
    expect(document.querySelector('.laser')).toBeNull();
    fireEvent.pointerUp(window, { button: 0, pointerId: 3 });
    fireEvent.keyUp(window, { key: ' ', code: 'Space' });
    // L no longer turns it on.
    await user.keyboard('l');
    expect(document.querySelector('.laser')).toBeNull();
  });
  it('goes to the first and last step, and back and forth, from the pager, without the click also moving it', async () => {
    const user = userEvent.setup();
    const { steps } = await open([[box('a')], [box('b')], [box('c')], [box('d')]], 1);
    await start(user);
    await expectShown(steps[1]);
    // The Canvas's own step bar stays under the presentation: these are Present's.
    const pager = within(screen.getByRole('dialog', { name: 'Presentation' }));
    await user.click(pager.getByRole('button', { name: 'Last step' })); await expectShown(steps[3]); await expectIndicator('Step 4 of 4');
    expect(pager.getByRole('button', { name: 'Last step' })).toBeDisabled();
    expect(pager.getByRole('button', { name: 'Next step' })).toBeDisabled();
    await user.click(pager.getByRole('button', { name: 'Previous step' })); await expectShown(steps[2]);
    await user.click(pager.getByRole('button', { name: 'First step' })); await expectShown(steps[0]); await expectIndicator('Step 1 of 4');
    expect(pager.getByRole('button', { name: 'First step' })).toBeDisabled();
    await user.click(pager.getByRole('button', { name: 'Next step' })); await expectShown(steps[1]);
    await user.tab();
    expect(pager.getByRole('button', { name: 'Last step' })).toHaveFocus();
    await user.tab();
    expect(pager.getByRole('button', { name: 'Presenter view' })).toHaveFocus();
  });
  it('zooms around the pointer from the keyboard, keeping the step', async () => {
    const user = userEvent.setup();
    const { steps } = await open([[box('a')], [box('b')]]);
    await start(user);
    await expectShown(steps[0]);
    const stage = document.querySelector<HTMLElement>('.present__stage')!;
    fireEvent.pointerMove(window, { clientX: 200, clientY: 100 });
    await user.keyboard('+');
    expect(Number(/scale\(([\d.]+)\)/.exec(stage.style.transform)![1])).toBeCloseTo(1.1);
    await user.keyboard('+');
    expect(Number(/scale\(([\d.]+)\)/.exec(stage.style.transform)![1])).toBeCloseTo(1.2);
    // The zoom stays while the steps change, and 0 gives the framing back.
    await user.keyboard('{ArrowRight}'); await expectShown(steps[1]);
    expect(Number(/scale\(([\d.]+)\)/.exec(stage.style.transform)![1])).toBeCloseTo(1.2);
    await user.keyboard('-');
    expect(Number(/scale\(([\d.]+)\)/.exec(stage.style.transform)![1])).toBeCloseTo(1.1);
    await user.keyboard('0');
    expect(stage.style.transform).toBe('');
    await expectShown(steps[1]);
  });
  it('keeps wheel zoom and pan between steps, reserves Space for panning and resets with 0', async () => {
    const user = userEvent.setup();
    const { steps } = await open([[box('a')], [box('b')]]);
    const dialog = await start(user);
    await expectShown(steps[0]);
    const plate = document.querySelector<HTMLElement>('.present__stage')!;
    fireEvent.wheel(dialog, { ctrlKey: true, deltaY: 10, clientX: 200, clientY: 100 });
    fireEvent.wheel(dialog, { deltaX: -50, deltaY: 30 });
    expect(plate.style.transform).toMatch(/scale\(0\.9\)/);
    expect(plate).toHaveAttribute('data-motion', 'none');
    const view = plate.style.transform;
    await user.keyboard(' ');
    await expectShown(steps[0]);
    await user.keyboard('{ArrowRight}');
    await expectShown(steps[1]);
    expect(plate.style.transform).toBe(view);
    await user.keyboard('0');
    expect(plate.style.transform).toBe('');
  });
  it('glides to a step\'s camera and back to the whole scene, and 0 returns to the camera after a manual zoom', async () => {
    const user = userEvent.setup();
    const { document: project } = await api.createProject({ name: 'Diagrama' });
    const sceneId = (await api.createScene(project.id, 'Escena')).document.id;
    const camera = { x: 0, y: 0, width: 100, height: 100 };
    const ids: string[] = [];
    for (const [index, framed] of [false, true, false].entries()) ids.push((await api.createStep(project.id, sceneId, { elements: [box(`b${index}`), box(`c${index}`, 900)], ...(framed ? { camera } : {}) })).document.id);
    window.location.hash = `#/${project.id}/canvas/${sceneId}/${ids[0]}`;
    render(<App config={config} recovery={recovery} />);
    await start(user);
    await expectShown(ids[0]);
    const stagePlate = document.querySelector<HTMLElement>('.present__stage')!;
    expect(stagePlate.style.transform).toBe('');
    await user.keyboard('{ArrowRight}'); await expectShown(ids[1]);
    await waitFor(() => expect(stagePlate.style.transform).toMatch(/scale\(/));
    expect(stagePlate).toHaveAttribute('data-motion', 'camera');
    const framedView = stagePlate.style.transform;
    expect(Number(/scale\(([\d.]+)\)/.exec(framedView)![1])).toBeGreaterThan(1);
    // A manual zoom on top (out: this small camera is already at the maximum), then 0: back to the step's camera.
    await user.keyboard('-');
    expect(stagePlate.style.transform).not.toBe(framedView);
    await user.keyboard('0');
    expect(stagePlate.style.transform).toBe(framedView);
    await user.keyboard('{ArrowRight}'); await expectShown(ids[2]);
    await waitFor(() => expect(stagePlate.style.transform).toBe(''));
    expect(stagePlate).toHaveAttribute('data-motion', 'camera');
  });
  it('holds the frame across a step that keeps the previous camera, follows that camera live, and lets go when the option is removed', async () => {
    const user = userEvent.setup();
    const { document: project } = await api.createProject({ name: 'Diagrama' });
    const sceneId = (await api.createScene(project.id, 'Escena')).document.id;
    const camera = { x: 0, y: 0, width: 100, height: 100 };
    const ids: string[] = [];
    for (const [index, setting] of [camera, 'previous', 'previous', undefined].entries()) ids.push((await api.createStep(project.id, sceneId, { elements: [box(`b${index}`), box(`c${index}`, 900)], ...(setting ? { camera: setting as typeof camera | 'previous' } : {}) })).document.id);
    window.location.hash = `#/${project.id}/canvas/${sceneId}/${ids[0]}`;
    render(<App config={config} recovery={recovery} />);
    await start(user);
    await expectShown(ids[0]);
    const stagePlate = document.querySelector<HTMLElement>('.present__stage')!;
    await waitFor(() => expect(stagePlate.style.transform).toMatch(/scale\(/));
    const framedView = stagePlate.style.transform;
    // Two steps that keep it: the view does not move, not even a manual zoom made on the first one.
    await user.keyboard('{ArrowRight}'); await expectShown(ids[1]);
    expect(stagePlate.style.transform).toBe(framedView);
    await user.keyboard('-');
    const manual = stagePlate.style.transform;
    expect(manual).not.toBe(framedView);
    await user.keyboard('{ArrowRight}'); await expectShown(ids[2]);
    expect(stagePlate.style.transform).toBe(manual);
    // 0 goes back to the camera it keeps.
    await user.keyboard('0');
    expect(stagePlate.style.transform).toBe(framedView);
    // The link is live: moving the first step's camera moves this one, three steps on.
    const first = await api.getStep({ projectId: project.id, sceneId, stepId: ids[0] });
    await api.saveStep({ projectId: project.id, sceneId, stepId: ids[0] }, first.revision, { ...first.document, camera: { x: 900, y: 0, width: 100, height: 100 } });
    await waitFor(() => expect(stagePlate.style.transform).not.toBe(framedView));
    expect(stagePlate.style.transform).toMatch(/scale\(/);
    expect(stagePlate).toHaveAttribute('data-motion', 'camera');
    // Without the option, the step shows the whole scene again.
    const kept = await api.getStep({ projectId: project.id, sceneId, stepId: ids[2] });
    const plain = { ...kept.document };
    delete plain.camera;
    await api.saveStep({ projectId: project.id, sceneId, stepId: ids[2] }, kept.revision, plain);
    await waitFor(() => expect(stagePlate.style.transform).toBe(''));
  });
  it('shows a scene of one step, and an empty step within a scene', async () => {
    const user = userEvent.setup();
    const { steps } = await open([[box('a')], [], [box('c')]]);
    await start(user);
    await expectShown(steps[0]);
    await user.keyboard('{ArrowRight}'); await expectShown(steps[1]); await expectIndicator('Step 2 of 3');
    expect(shownImage()).toHaveAttribute('src', `page:${steps[1]}:`);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
  it('has somewhere to stop in a scene of one step', async () => {
    const user = userEvent.setup();
    const { steps } = await open([[box('a')]]);
    await start(user);
    await expectShown(steps[0]); await expectIndicator('Step 1 of 1');
    await user.keyboard('{ArrowRight}{ArrowLeft}{End}{Home}');
    await expectIndicator('Step 1 of 1');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
  it('prepares only the neighbours in a very long scene, and drops the ticks', async () => {
    const user = userEvent.setup();
    const { steps } = await open(Array.from({ length: 40 }, (_, i) => [box(`b${i}`)]), 20);
    await start(user);
    await expectShown(steps[20]); await expectIndicator('Step 21 of 40');
    await waitFor(() => expect(mocks.renders).toHaveLength(5));
    expect(new Set(mocks.renders)).toEqual(new Set([steps[20], steps[21], steps[19], steps[22], steps[18]]));
    expect(document.querySelector('.indicator__ticks')).not.toBeInTheDocument();
    expect(screen.getByText('21 / 40')).toBeInTheDocument();
    await user.keyboard('{End}');
    await expectShown(steps[39]);
  });
  it('says so when a step cannot be drawn, and goes on', async () => {
    const user = userEvent.setup();
    const { steps } = await open([[box('a')], [box('b')], [box('c')]]);
    mocks.failing.add(steps[1]);
    await start(user);
    await expectShown(steps[0]);
    await user.keyboard('{ArrowRight}');
    expect(await screen.findByText("Couldn't draw this step.")).toBeInTheDocument();
    await expectIndicator('Step 2 of 3');
    await user.keyboard('{ArrowRight}'); await expectShown(steps[2]);
    expect(screen.queryByText("Couldn't draw this step.")).not.toBeInTheDocument();
    // A new view tries again.
    mocks.failing.clear();
    await user.keyboard('{ArrowLeft}'); await expectShown(steps[1]);
  });
});

describe('steps changing on the service during the presentation', () => {
  it('shows the current version on the next view, without redrawing the step on screen', async () => {
    const user = userEvent.setup();
    const { projectId, sceneId, steps } = await open([[box('a')], [box('b')]]);
    await start(user);
    await expectShown(steps[0]);
    const target = { projectId, sceneId, stepId: steps[0] };
    const stored = await api.getStep(target);
    await api.saveStep(target, stored.revision, { ...stored.document, elements: [box('a'), box('new', 50)] });
    // The fresh version gets prepared underneath while the old one stays on screen.
    await waitFor(() => expect(document.querySelector(`.present__page[data-state="ready"] img[src="page:${steps[0]}:a+new"]`)).toBeInTheDocument());
    expect(shownImage()).toHaveAttribute('src', `page:${steps[0]}:a`);
    await user.keyboard('{ArrowRight}'); await expectShown(steps[1]);
    await user.keyboard('{ArrowLeft}'); await expectShown(steps[0]);
    await waitFor(() => expect(shownImage()).toHaveAttribute('src', `page:${steps[0]}:a+new`));
  });
  it('moves the common framing when another step grows, for the next view', async () => {
    const user = userEvent.setup();
    const { projectId, sceneId, steps } = await open([[box('a')], [box('b')]]);
    await start(user);
    await expectShown(steps[0]);
    const before = (shownImage() as HTMLElement).style.width;
    await waitFor(() => expect(document.querySelector(`.present__page[data-step-id="${steps[1]}"] img`)).toBeInTheDocument());
    const target = { projectId, sceneId, stepId: steps[1] };
    const stored = await api.getStep(target);
    await api.saveStep(target, stored.revision, { ...stored.document, elements: [box('b'), box('far', 5000)] });
    await waitFor(() => expect(document.querySelector(`.present__page[data-state="ready"] img[src="page:${steps[1]}:b+far"]`)).toBeInTheDocument());
    expect((shownImage() as HTMLElement).style.width).toBe(before);
    await user.keyboard('{ArrowRight}'); await expectShown(steps[1]);
    await waitFor(() => expect((shownImage() as HTMLElement).style.width).not.toBe(before));
  });
  it('lands on a neighbour when the step on screen is deleted, and counts again', async () => {
    const user = userEvent.setup();
    const { projectId, sceneId, steps } = await open([[box('a')], [box('b')], [box('c')]], 2);
    await start(user);
    await expectShown(steps[2]); await expectIndicator('Step 3 of 3');
    const target = { projectId, sceneId, stepId: steps[2] };
    await api.deleteStep(target, (await api.getStep(target)).revision);
    await expectShown(steps[1]); await expectIndicator('Step 2 of 2');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // The Canvas underneath moves off the deleted step on its own. Leaving afterwards lands on the step last shown.
    await waitFor(() => expect(hashStep()).not.toBe(steps[2]));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(hashStep()).toBe(steps[1]));
  });
  it('ends when the scene is gone', async () => {
    const user = userEvent.setup();
    const { projectId, sceneId, steps } = await open([[box('a')], [box('b')]]);
    await start(user);
    await expectShown(steps[0]);
    const scene = await api.getScene(projectId, sceneId);
    const response = await fetch(`${service.url}/api/projects/${projectId}/scenes/${sceneId}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}`, 'If-Match': `"${scene.revision}"` } });
    expect(response.ok).toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Presentation' })).not.toBeInTheDocument());
    expect(document.fullscreenElement ?? null).toBeNull();
  });
});

describe('fullscreen', () => {
  /** jsdom has none. This behaves as a browser that grants it. */
  function grantFullscreen() {
    const root = document.documentElement;
    let element: Element | null = null;
    Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: true });
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => element });
    root.requestFullscreen = vi.fn(async () => { element = root; document.dispatchEvent(new Event('fullscreenchange')); });
    document.exitFullscreen = vi.fn(async () => { element = null; document.dispatchEvent(new Event('fullscreenchange')); });
    return { browserExit: () => { element = null; document.dispatchEvent(new Event('fullscreenchange')); } };
  }
  afterEach(() => {
    delete (document as unknown as Record<string, unknown>).fullscreenEnabled;
    delete (document as unknown as Record<string, unknown>).fullscreenElement;
    delete (document.documentElement as unknown as Record<string, unknown>).requestFullscreen;
    delete (document as unknown as Record<string, unknown>).exitFullscreen;
  });
  it('fills the window when the browser has none', async () => {
    const user = userEvent.setup();
    const { steps } = await open([[box('a')]]);
    expect(document.fullscreenEnabled).toBeFalsy();
    await start(user);
    await expectShown(steps[0]);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Presentation' })).not.toBeInTheDocument());
  });
  it('still presents when the browser refuses it', async () => {
    const user = userEvent.setup();
    const { steps } = await open([[box('a')]]);
    grantFullscreen();
    document.documentElement.requestFullscreen = vi.fn(async () => { throw new TypeError('denegado'); });
    await start(user);
    await expectShown(steps[0]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
  it('asks for it, gives it back on leaving, and does not leave twice', async () => {
    const user = userEvent.setup();
    const { steps } = await open([[box('a')], [box('b')]]);
    grantFullscreen();
    await start(user);
    expect(document.documentElement.requestFullscreen).toHaveBeenCalledTimes(1);
    await expectShown(steps[0]);
    await user.keyboard('{ArrowRight}'); await expectShown(steps[1]);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Presentation' })).not.toBeInTheDocument());
    expect(document.exitFullscreen).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(hashStep()).toBe(steps[1]));
  });
  it('leaves cleanly when the person uses the browser\'s own control, on the step last shown', async () => {
    const user = userEvent.setup();
    const { steps } = await open([[box('a')], [box('b')]]);
    const browser = grantFullscreen();
    await start(user);
    await expectShown(steps[0]);
    await user.keyboard('{ArrowRight}'); await expectShown(steps[1]);
    browser.browserExit();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Presentation' })).not.toBeInTheDocument());
    expect(document.exitFullscreen).not.toHaveBeenCalled();
    await waitFor(() => expect(hashStep()).toBe(steps[1]));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
  it('gives it back if the person has left before the browser answers', async () => {
    const user = userEvent.setup();
    await open([[box('a')]]);
    grantFullscreen();
    let answer!: () => void;
    const request = document.documentElement.requestFullscreen;
    document.documentElement.requestFullscreen = vi.fn(() => new Promise<void>((resolve) => { answer = () => { void request.call(document.documentElement).then(resolve); }; }));
    await start(user);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Presentation' })).not.toBeInTheDocument());
    answer();
    await waitFor(() => expect(document.fullscreenElement).toBeNull());
  });
});

describe('the cursor', () => {
  it('hides after a moment of inactivity and comes back with a real move', async () => {
    const user = userEvent.setup();
    const { steps } = await open([[box('a')]]);
    const dialog = await start(user);
    await expectShown(steps[0]);
    expect(dialog).toHaveAttribute('data-idle', 'false');
    await waitFor(() => expect(dialog).toHaveAttribute('data-idle', 'true'), { timeout: 3500 });
    fireEvent.mouseMove(window, { clientX: 10, clientY: 10 });
    await waitFor(() => expect(dialog).toHaveAttribute('data-idle', 'false'));
    await waitFor(() => expect(dialog).toHaveAttribute('data-idle', 'true'), { timeout: 3500 });
    // A move with the same coordinates is the browser's, after a layout change.
    fireEvent.mouseMove(window, { clientX: 10, clientY: 10 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(dialog).toHaveAttribute('data-idle', 'true');
  });
});

describe('exporting a scene', () => {
  const exportDialog = () => screen.findByRole('dialog', { name: 'Export “Escena”' });

  it('opens from “Export…” in Present, over the presentation, which keeps its step and keys until it closes', async () => {
    const user = userEvent.setup();
    const { projectId, sceneId, steps } = await open([[box('a')], [box('b')], [box('c')]], 1);
    const presentation = await start(user);
    await expectShown(steps[1]);
    const button = within(presentation).getByRole('button', { name: 'Export…' });
    expect(button.tabIndex).toBe(0);
    expect(button).toHaveAttribute('aria-haspopup', 'dialog');
    await user.click(button);
    const dialog = await exportDialog();
    expect(dialog.closest('.scrim')).toHaveClass('scrim--over-present');
    // The arrows are the dialog's while it is open; the presentation stays on its step.
    await user.keyboard('{ArrowRight}');
    await expectShown(steps[1]);
    // Escape closes only the dialog, and the presentation has the keys back.
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Export “Escena”' })).not.toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: 'Presentation' })).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(presentation));
    await user.keyboard('{ArrowRight}');
    await expectShown(steps[2]);

    // Exporting writes the file and closes only the dialog.
    await user.click(within(presentation).getByRole('button', { name: 'Export…' }));
    const again = await exportDialog();
    await user.click(within(again).getByRole('radio', { name: /PDF/ }));
    await user.click(within(again).getByRole('radio', { name: 'Dark' }));
    await user.click(within(again).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Export “Escena”' })).not.toBeInTheDocument());
    expect(exports.calls).toEqual([{ projectId, sceneId, sceneName: 'Escena', format: 'pdf', theme: 'dark' }]);
    expect(exports.saved).toEqual([expect.objectContaining({ fileName: 'Escena.pdf', format: 'pdf' })]);
    expect(screen.getByRole('dialog', { name: 'Presentation' })).toBeInTheDocument();
    expect(window.localStorage.getItem('paso.export-format')).toBe('pdf');
  });

  it('opens from the scene\'s menu, starts on PowerPoint and the app\'s theme', async () => {
    const user = userEvent.setup();
    const { projectId, sceneId } = await open([[box('a')], [box('b')]]);
    await canvasShown();
    await user.click(await screen.findByRole('button', { name: 'Actions for the scene “Escena”' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Export…' }));
    const dialog = await exportDialog();
    expect(within(dialog).getByRole('radio', { name: /PowerPoint/ })).toBeChecked();
    expect(within(dialog).getByRole('radio', { name: 'Light' })).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Export “Escena”' })).not.toBeInTheDocument());
    expect(exports.calls).toEqual([{ projectId, sceneId, sceneName: 'Escena', format: 'pptx', theme: 'light' }]);
    expect(exports.saved).toEqual([expect.objectContaining({ fileName: 'Escena.pptx', format: 'pptx' })]);
  });

  it('says why when it fails, and lets the person try again', async () => {
    const user = userEvent.setup();
    await open([[box('a')], [box('b')]]);
    await canvasShown();
    exports.fail = true;
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    await user.click(await screen.findByRole('button', { name: 'Actions for the scene “Escena”' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Export…' }));
    const dialog = await exportDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Couldn\'t export the scene. No hay memoria.');
    expect(exports.saved).toHaveLength(0);
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
    exports.fail = false;
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Export “Escena”' })).not.toBeInTheDocument());
    expect(exports.saved).toHaveLength(1);
  });

  it('keeps the item, greyed, for a scene with no steps', async () => {
    const user = userEvent.setup();
    await open([]);
    await user.click(await screen.findByRole('button', { name: 'Actions for the scene “Escena”' }));
    const item = await screen.findByRole('menuitem', { name: 'Export…' });
    expect(item).toHaveAttribute('aria-disabled', 'true');
    expect(item).toHaveAttribute('title', 'This scene has no steps to export');
    await user.click(item);
    expect(screen.queryByRole('dialog', { name: 'Export “Escena”' })).not.toBeInTheDocument();
  });
});

describe('going from one scene to another', () => {
  type Content = { elements: Array<ReturnType<typeof box>>; camera?: { x: number; y: number; width: number; height: number }; speakerNotes?: string };
  /** A project with these scenes, by name. The address opens `at`: a scene's name and a step of it. */
  async function project(contents: Record<string, Array<Content | string>>, [name, step] = [Object.keys(contents)[0], 0] as [string, number], projectId?: string) {
    const id = projectId ?? (await api.createProject({ name: 'Proyecto' })).document.id;
    const scenes: Record<string, { id: string; steps: string[] }> = {};
    for (const [sceneName, steps] of Object.entries(contents)) {
      const scene = scenes[sceneName] = { id: (await api.createScene(id, sceneName)).document.id, steps: [] as string[] };
      for (const content of steps) scene.steps.push((await api.createStep(id, scene.id, typeof content === 'string' ? { elements: [box(content)] } : content)).document.id);
    }
    window.location.hash = `#/${id}/canvas/${scenes[name].id}/${scenes[name].steps[step]}`;
    render(<App config={config} recovery={recovery} />);
    return { projectId: id, scenes };
  }
  const three = { Start: ['a', 'b'], Empty: [], Recap: ['c', 'd'] };
  const hashScene = () => window.location.hash.split('/')[3];
  const dialogButtons = () => within(screen.getByRole('dialog', { name: 'Presentation' }));
  const sceneButton = (name: string) => dialogButtons().queryByRole('button', { name });
  const ready = (stepId: string) => waitFor(() => expect(document.querySelector(`.present__page[data-step-id="${stepId}"]`)).toBeInTheDocument());
  const gone = () => waitFor(() => expect(screen.queryByRole('dialog', { name: 'Presentation' })).not.toBeInTheDocument());
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  const removeScene = async (projectId: string, sceneId: string) => api.deleteScene(projectId, sceneId, (await api.getScene(projectId, sceneId)).revision);

  it('goes on from the last step to the next scene and back to where it was, skipping an empty one, with the keys and the buttons', async () => {
    const user = userEvent.setup();
    const { scenes: { Start, Recap } } = await project(three);
    const presentation = await start(user);
    await expectShown(Start.steps[0]);
    expect(sceneButton('Next scene: Recap')).toBeNull();
    // The next scene's first step is drawn before it is asked for.
    await ready(Recap.steps[0]);
    for (const [forward, back] of [['{ArrowRight}', '{ArrowLeft}'], ['{PageDown}', '{PageUp}']]) {
      await user.keyboard(forward); await expectShown(Start.steps[1]);
      expect(sceneButton('Next scene: Recap')).toBeInTheDocument();
      expect(sceneButton('Previous scene: Start')).toBeNull();
      await user.keyboard(forward); await expectShown(Recap.steps[0]); await expectIndicator('Step 1 of 2');
      expect(screen.getByText('Scene: Recap')).toHaveAttribute('role', 'status');
      expect(document.querySelector('.present__stage')).toHaveAttribute('data-cut', 'true');
      expect(sceneButton('Next scene: Recap')).toBeNull();
      await user.keyboard(back); await expectShown(Start.steps[1]);
      await user.keyboard(back); await expectShown(Start.steps[0]);
    }
    await user.keyboard('{End}');
    await user.click(sceneButton('Next scene: Recap')!);
    await expectShown(Recap.steps[0]);
    // The button went with the focus on it: the presentation has it, and Tab goes on from there.
    expect(document.activeElement).toBe(presentation);
    await user.click(sceneButton('Previous scene: Start')!);
    await expectShown(Start.steps[1]);
    await user.click(sceneButton('Next scene: Recap')!);
    await user.keyboard('{ArrowRight}'); await expectShown(Recap.steps[1]);
    expect(document.querySelector('.present__stage')).not.toHaveAttribute('data-cut');
    // The address stays still meanwhile, and leaving lands on the scene and step last shown.
    expect(hashScene()).toBe(Start.id);
    await user.keyboard('{Escape}');
    await gone();
    await waitFor(() => expect([hashScene(), hashStep()]).toEqual([Recap.id, Recap.steps[1]]));
    await waitFor(() => expect(screen.getByTestId('canvas')).toHaveAttribute('data-step-id', Recap.steps[1]));
  });

  it('stops at both ends of the project, keeps Home and End in the scene, and a key held down does not leave it', async () => {
    const user = userEvent.setup();
    const { scenes: { Start, Recap } } = await project(three);
    await start(user);
    await expectShown(Start.steps[0]);
    await user.keyboard('{ArrowLeft}{Home}'); await settle(); await expectShown(Start.steps[0]);
    expect(dialogButtons().queryByRole('button', { name: /scene:/ })).toBeNull();
    for (let press = 0; press < 5; press++) fireEvent.keyDown(window, { key: 'ArrowRight', repeat: press > 0 });
    await settle(); await expectShown(Start.steps[1]);
    await user.keyboard('{End}'); await settle(); await expectShown(Start.steps[1]);
    await user.keyboard('{ArrowRight}'); await expectShown(Recap.steps[0]);
    await user.keyboard('{Home}'); await settle(); await expectShown(Recap.steps[0]);
    fireEvent.keyDown(window, { key: 'ArrowLeft', repeat: true }); await settle(); await expectShown(Recap.steps[0]);
    await user.keyboard('{End}{ArrowRight}{PageDown}'); await settle(); await expectShown(Recap.steps[1]);
    expect(sceneButton('Previous scene: Start')).toBeNull();
    expect(dialogButtons().queryByRole('button', { name: /Next scene/ })).toBeNull();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('offers both ways from a scene of one step, where Enter held on a button clicks once', async () => {
    const user = userEvent.setup();
    const { scenes } = await project({ One: ['a'], Two: ['b'], Three: ['c'] }, ['Two', 0]);
    await start(user);
    await expectShown(scenes.Two.steps[0]);
    expect(sceneButton('Previous scene: One')).toBeInTheDocument();
    const next = sceneButton('Next scene: Three')!;
    expect(fireEvent.keyDown(next, { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(next, { key: 'Enter', repeat: true })).toBe(false);
    await user.click(sceneButton('Previous scene: One')!); await expectShown(scenes.One.steps[0]);
    // The same button, now with the next name: it keeps the focus.
    await user.click(sceneButton('Next scene: Two')!); await expectShown(scenes.Two.steps[0]);
    expect(sceneButton('Next scene: Three')).toHaveFocus();
  });

  it('never leaves a loose diagram', async () => {
    const user = userEvent.setup();
    const { document: first } = await api.createScene('_loose', 'Uno').catch(async () => {
      await fetch(`${service.url}/api/projects/_loose/scenes`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Uno' }) });
      return (await api.listScenes('_loose'))[0];
    });
    await api.createStep('_loose', first.id, { elements: [box('z')] });
    const { scenes } = await project({ Dos: ['a', 'b'], Tres: ['c'] }, ['Dos', 1], '_loose');
    await start(user);
    await expectShown(scenes.Dos.steps[1]);
    await user.keyboard('{ArrowRight}'); await settle(); await expectShown(scenes.Dos.steps[1]);
    await user.keyboard('{Home}{ArrowLeft}'); await settle(); await expectShown(scenes.Dos.steps[0]);
    expect(dialogButtons().queryByRole('button', { name: /scene:/ })).toBeNull();
  });

  it('stays and says why when the next scene has work that cannot be saved', async () => {
    const user = userEvent.setup();
    const { projectId, scenes: { Start, Recap } } = await project(three, ['Recap', 0]);
    await canvasShown();
    await waitFor(() => expect(screen.getByTestId('canvas')).toHaveAttribute('data-step-id', Recap.steps[0]));
    await user.click(screen.getByRole('button', { name: 'Draw' }));
    const target = { projectId, sceneId: Recap.id, stepId: Recap.steps[0] };
    const stored = await api.getStep(target);
    await api.saveStep(target, stored.revision, { ...stored.document, title: 'externo' });
    await waitFor(() => expect(screen.getByText(/The step changed outside Paso/)).toBeInTheDocument());
    window.location.hash = `#/${projectId}/canvas/${Start.id}/${Start.steps[0]}`;
    await waitFor(() => expect(screen.getByTestId('canvas')).toHaveAttribute('data-step-id', Start.steps[0]));
    await start(user); await expectShown(Start.steps[0]);
    await user.keyboard('{End}'); await expectShown(Start.steps[1]);
    await user.keyboard('{ArrowRight}');
    const alert = await dialogButtons().findByRole('alert');
    expect(alert).toHaveTextContent("Can't open “Recap”: step 1 has a conflict.");
    await expectShown(Start.steps[1]); await expectIndicator('Step 2 of 2');
    await user.click(within(alert).getByRole('button', { name: 'Dismiss notice' }));
    expect(dialogButtons().queryByRole('alert')).toBeNull();
    await user.click(sceneButton('Next scene: Recap')!);
    await dialogButtons().findByRole('alert');
    // It goes with the next move.
    await user.keyboard('{ArrowLeft}'); await expectShown(Start.steps[0]);
    expect(dialogButtons().queryByRole('alert')).toBeNull();
  });

  it('stays and says why when the next scene cannot be read, and opens it once it can', async () => {
    const user = userEvent.setup();
    const { scenes: { Start, Recap } } = await project(three);
    const realList = ApiClient.prototype.listSteps;
    ApiClient.prototype.listSteps = async function (projectId, scene) { if (scene === Recap.id) throw new Error('caído'); return realList.call(this, projectId, scene); };
    try {
      await start(user); await expectShown(Start.steps[0]);
      await user.keyboard('{End}'); await expectShown(Start.steps[1]);
      await user.keyboard('{ArrowRight}');
      expect(await dialogButtons().findByRole('alert')).toHaveTextContent("Can't open “Recap”: its steps couldn't be read.");
      await expectShown(Start.steps[1]);
    } finally { ApiClient.prototype.listSteps = realList; }
    await user.keyboard('{ArrowRight}'); await expectShown(Recap.steps[0]);
    expect(dialogButtons().queryByRole('alert')).toBeNull();
  });

  it('opens a scene read ahead while the service is away', async () => {
    const user = userEvent.setup();
    const { scenes: { Start, Recap } } = await project(three);
    await start(user);
    await expectShown(Start.steps[0]); await ready(Recap.steps[0]);
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => { throw new TypeError('offline'); }) as typeof fetch;
    try { await user.keyboard('{End}{ArrowRight}'); await expectShown(Recap.steps[0]); } finally { globalThis.fetch = realFetch; }
  });

  it('stays and says why at a scene whose files are not valid', async () => {
    const user = userEvent.setup();
    const { projectId, scenes: { Start, Broken } } = await project({ Start: ['a'], Broken: ['b'], Recap: ['c'] });
    const file = join(dataDir, projectId, 'scenes', Broken.id, 'steps', `${Broken.steps[0]}.json`);
    const step = JSON.parse(await readFile(file, 'utf8'));
    await writeFile(file, JSON.stringify({ ...step, elements: [box('b'), box('b')] }));
    await waitFor(async () => expect((await api.sceneListing(projectId)).unreadable).toHaveLength(1));
    await screen.findByRole('button', { name: /^Broken ?, .*can't be opened/ });
    await start(user);
    await expectShown(Start.steps[0]);
    await user.click(sceneButton('Next scene: Broken')!);
    expect(await dialogButtons().findByRole('alert')).toHaveTextContent("Can't open “Broken”: its files aren't valid.");
    await expectShown(Start.steps[0]);
    // Repaired on disk, which leaves project.json as it was, it opens.
    await writeFile(file, JSON.stringify(step));
    await waitFor(async () => expect((await api.sceneListing(projectId)).unreadable).toHaveLength(0));
    await ready(Broken.steps[0]);
    await user.keyboard('{ArrowRight}'); await expectShown(Broken.steps[0]);
    expect(dialogButtons().queryByRole('alert')).toBeNull();
  });

  it('follows scenes renamed, added, reordered and deleted meanwhile', async () => {
    const user = userEvent.setup();
    const { projectId, scenes: { One, Two, Three } } = await project({ One: ['a'], Two: ['b'], Three: ['c'] });
    await start(user);
    await expectShown(One.steps[0]);
    await api.renameScene(projectId, Two.id, (await api.getScene(projectId, Two.id)).revision, 'Segunda');
    await waitFor(() => expect(sceneButton('Next scene: Segunda')).toBeInTheDocument());
    await api.reorderScenes(projectId, (await api.getProject(projectId)).revision, [Two.id, One.id, Three.id]);
    await waitFor(() => expect(sceneButton('Next scene: Three')).toBeInTheDocument());
    expect(sceneButton('Previous scene: Segunda')).toBeInTheDocument();
    await removeScene(projectId, Three.id);
    await waitFor(() => expect(dialogButtons().queryByRole('button', { name: /Next scene/ })).toBeNull());
    // A new scene counts once it has a step.
    const { document: added } = await api.createScene(projectId, 'Nueva');
    const { document: step } = await api.createStep(projectId, added.id, { elements: [box('n')] });
    await waitFor(() => expect(sceneButton('Next scene: Nueva')).toBeInTheDocument());
    await user.keyboard('{ArrowRight}'); await expectShown(step.id);
    // The scene open under the presentation goes: the app opens another, and the presentation goes on.
    await removeScene(projectId, One.id);
    await waitFor(() => expect(sceneButton('Previous scene: Segunda')).toBeInTheDocument());
    await waitFor(() => expect(hashScene()).not.toBe(One.id));
    await user.keyboard('{ArrowLeft}'); await expectShown(Two.steps[0]);
    await user.keyboard('{ArrowRight}'); await expectShown(step.id);
    // The scene on screen goes: there is nothing left to present, and the person is told.
    await removeScene(projectId, added.id);
    await gone();
    expect(screen.getByText('The scene you were presenting no longer exists.')).toBeInTheDocument();
    await waitFor(() => expect(hashScene()).toBe(Two.id));
  });

  it('ends when the browser\'s history opens another scene underneath', async () => {
    const user = userEvent.setup();
    const { projectId, scenes: { Start, Recap } } = await project(three);
    await start(user); await expectShown(Start.steps[0]);
    await user.keyboard('{End}{ArrowRight}'); await expectShown(Recap.steps[0]);
    window.location.hash = `#/${projectId}/canvas/${Recap.id}/${Recap.steps[1]}`;
    await gone();
    expect(hashScene()).toBe(Recap.id);
  });

  it('frames each scene on its own, at once, and leaves a zoom made by hand behind', async () => {
    const user = userEvent.setup();
    const camera = { x: 0, y: 0, width: 100, height: 100 };
    const { scenes: { Start, Recap } } = await project({ Start: ['a'], Recap: [{ elements: [box('c'), box('far', 900)], camera }, 'd'] });
    await start(user);
    await expectShown(Start.steps[0]);
    const plate = document.querySelector<HTMLElement>('.present__stage')!;
    await user.keyboard('+');
    expect(plate.style.transform).toMatch(/scale\(1\.1/);
    await user.keyboard('{ArrowRight}'); await expectShown(Recap.steps[0]);
    expect(plate).toHaveAttribute('data-motion', 'none');
    const framed = plate.style.transform;
    expect(Number(/scale\(([\d.]+)\)/.exec(framed)![1])).toBeGreaterThan(2);
    await user.keyboard('-0');
    expect(plate.style.transform).toBe(framed);
    await user.keyboard('{ArrowLeft}'); await expectShown(Start.steps[0]);
    expect(plate.style.transform).toBe('');
    expect(plate).toHaveAttribute('data-motion', 'none');
  });

  it('saves a rehearsal draft to the step and scene where it began, and exports the scene on screen', async () => {
    const user = userEvent.setup();
    const { projectId, scenes: { Start, Recap } } = await project(three, ['Start', 1]);
    await start(user);
    await expectShown(Start.steps[1]);
    await user.keyboard('n');
    const panel = within(dialogButtons().getByRole('region', { name: 'Rehearsal notes' }));
    await user.click(panel.getByRole('button', { name: 'Edit notes' }));
    await user.type(panel.getByRole('textbox', { name: 'Speaker notes for step 2' }), 'From the start');
    await user.click(sceneButton('Next scene: Recap')!); await expectShown(Recap.steps[0]);
    expect(panel.getByRole('textbox', { name: 'Speaker notes for step 2 of “Start”' })).toHaveValue('From the start');
    await user.click(panel.getByRole('button', { name: 'Save notes' }));
    await waitFor(async () => expect((await api.getStep({ projectId, sceneId: Start.id, stepId: Start.steps[1] })).document.speakerNotes).toBe('From the start'));
    expect((await api.getStep({ projectId, sceneId: Recap.id, stepId: Recap.steps[0] })).document.speakerNotes).toBeUndefined();
    await waitFor(() => expect(panel.queryByRole('textbox')).toBeNull());
    await user.click(dialogButtons().getByRole('button', { name: 'Export…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Export “Recap”' });
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(exports.calls).toEqual([expect.objectContaining({ sceneId: Recap.id, sceneName: 'Recap' })]));
  });

  it('keeps the presenter window in step through the scenes, from either window', async () => {
    const user = userEvent.setup();
    const { projectId, scenes: { Start, Recap } } = await project({ Start: ['a', { elements: [box('b')], speakerNotes: 'Last of the first' }], Empty: [], Recap: [{ elements: [box('c')], speakerNotes: 'Opening' }, 'd'] });
    // Node's own channel rejects jsdom's events. This delivers as the browser does: later, and to every other window.
    const channels = new Set<{ name: string; onmessage?: (event: { data: unknown }) => void }>();
    vi.stubGlobal('BroadcastChannel', class {
      onmessage?: (event: { data: unknown }) => void;
      constructor(readonly name: string) { channels.add(this); }
      postMessage(data: unknown) { for (const other of channels) if (other !== this && other.name === this.name) setTimeout(() => { if (channels.has(other)) other.onmessage?.({ data }); }); }
      close() { channels.delete(this); }
    });
    let id = '';
    const opened = vi.spyOn(window, 'open').mockImplementation((url) => { id = presenterSession(new URL(String(url)).hash)!; return { closed: false, focus() {}, close() {} } as unknown as Window; });
    await start(user);
    await expectShown(Start.steps[0]);
    await user.click(dialogButtons().getByRole('button', { name: 'Presenter view' }));
    expect(opened).toHaveBeenCalledOnce();
    let now!: PresenterSnapshot;
    const presenter = connectPresenter(id, { update: (snapshot) => { now = snapshot; }, end: () => {}, point: () => {}, drawLaser: () => {} });
    try {
      await waitFor(() => expect(now).toMatchObject({ scene: 'Start', current: { number: 1, count: 2 }, scenes: {} }));
      const { startedAt } = now;
      // To the last step, where a key held down stays, and on to the next scene.
      presenter.move('next');
      await waitFor(() => expect(now).toMatchObject({ current: { number: 2, notes: 'Last of the first' }, next: { scene: 'Recap', picture: {} }, scenes: { next: 'Recap' } }));
      presenter.move('next', true);
      await settle(); expect(now.scene).toBe('Start');
      presenter.move('next');
      await expectShown(Recap.steps[0]);
      await waitFor(() => expect(now).toMatchObject({ scene: 'Recap', startedAt, current: { sceneId: Recap.id, number: 1, count: 2, notes: 'Opening' }, scenes: { previous: 'Start' } }));
      expect(now.next?.scene).toBeUndefined();
      // A draft begun in the first scene is still saved there.
      expect(await presenter.saveNotes({ sceneId: Start.id, stepId: Start.steps[1], before: 'Last of the first', notes: 'Edited later' })).toBeUndefined();
      expect((await api.getStep({ projectId, sceneId: Start.id, stepId: Start.steps[1] })).document.speakerNotes).toBe('Edited later');
      await user.keyboard('{ArrowLeft}'); await expectShown(Start.steps[1]);
      await waitFor(() => expect(now).toMatchObject({ scene: 'Start', startedAt, current: { number: 2, count: 2, notes: 'Edited later' } }));
      // A refusal of the presenter's own move is told there, and not to the audience.
      const file = join(dataDir, projectId, 'scenes', Recap.id, 'steps', `${Recap.steps[1]}.json`);
      await writeFile(file, 'no');
      await waitFor(async () => expect((await api.sceneListing(projectId)).unreadable).toHaveLength(1));
      await settle();
      presenter.move('next');
      await waitFor(() => expect(now.problem).toBe("Can't open “Recap”: its files aren't valid."));
      expect(dialogButtons().queryByRole('alert')).toBeNull();
      await expectShown(Start.steps[1]);
      await user.keyboard('{ArrowRight}');
      expect(await dialogButtons().findByRole('alert')).toHaveTextContent("Can't open “Recap”");
    } finally { presenter.close(); opened.mockRestore(); cleanup(); vi.unstubAllGlobals(); }
  });
});
