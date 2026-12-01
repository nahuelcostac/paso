import { useEffect, useRef, useState, type RefObject } from 'react';
import { CaptureUpdateAction, convertToExcalidrawElements, Excalidraw, MainMenu, newElementWith, restore } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type { AppState, ExcalidrawImperativeAPI, ExcalidrawInitialDataState } from '@excalidraw/excalidraw/types';
import type { ExcalidrawElement, FileId } from '@excalidraw/excalidraw/element/types';
import { DEFAULT_FORMULA_SIZE, FORMULA_MIME_TYPE, formulaImage, readFormula, type RenderedFormula } from '@paso/shared';
import { chooseTheme } from '../lib/theme';
import { canvasElements, canvasFiles, loadDrawingFonts } from './excalidraw-runtime';
import { loadFiles } from './assets';
import type { ApiClient } from '../lib/api';
import type { Session, StepStore } from './step-store';
import { cameraKey, fitOpeningDrawing, openingFit, type CanvasCamera } from './canvas-camera';
import type { ViewStore } from './canvas-view';
import { sceneFrame } from './scene-content';
import { clearHistory, finishTyping, swapStep } from './step-swap';
import { Loading } from './Loading';
import { canvasStepKey } from './step-keys';
import type { CanvasMenu, CanvasModes } from './canvas-menu';
import { FormulaDialog, formulaDataURL } from './FormulaDialog';
import '../styles/editor.css';

/** Zen and view mode are how the person is looking, not part of a step: they carry over from one step to the next.
 * The grid is saved with each step, as Excalidraw saves it with a drawing. */
const looking = { zen: false, view: false };
const modesOf = (appState: Pick<AppState, 'gridModeEnabled' | 'zenModeEnabled' | 'viewModeEnabled'>): CanvasModes =>
  ({ grid: Boolean(appState.gridModeEnabled), zen: Boolean(appState.zenModeEnabled), view: Boolean(appState.viewModeEnabled) });

const failure = "Couldn't prepare the save. Keep this window open.";

/**
 * The Canvas's one Excalidraw. Moving to another step does not mount it again: the next step is prepared beside the
 * one on screen (its images, its fonts, its text measured) and then swapped in with a single update, so the drawing
 * on screen stays until the next one is ready. Only the first step opened, a canvas that failed, or a canvas that is
 * still starting are mounted afresh.
 */
export default function StepCanvas({ api, store, session, theme, keepFocus, camera, onStepKey, view, onShow, menu }: {
  api: ApiClient; store: StepStore;
  /** The step the Canvas asks for. Undefined while the store is still reading it: the canvas keeps what it shows. */
  session: Session | undefined;
  theme: 'light' | 'dark'; keepFocus: () => boolean; camera: RefObject<CanvasCamera | undefined>;
  /** ← → (and Page Up, Page Down) on the canvas, when they would do nothing in the drawing: the previous or next step. */
  onStepKey?: (delta: -1 | 1) => void;
  /** Told what the canvas shows on every change: the Canvas draws the step's presentation camera from it. */
  view?: ViewStore;
  /** Told which step is on screen, once it is: the Canvas's camera controls and notices belong to that one. */
  onShow?: (session: Session | undefined) => void;
  /** The activity bar's gear menu, which holds what Excalidraw's main menu held: it acts on this canvas while it is shown. */
  menu?: CanvasMenu;
}) {
  const mounted = useRef(false);
  const focusCanvas = useRef(true);
  const [data, setData] = useState<{ key: number; initial: ExcalidrawInitialDataState }>();
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState<string>();
  const [excalidraw, setExcalidraw] = useState<ExcalidrawImperativeAPI>();
  const excalidrawRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  /** The step on screen, which the canvas's changes belong to. It changes in the same moment as the drawing. */
  const shownRef = useRef<Session>(undefined);
  const [shown, setShown] = useState<Session>();
  const [formulaEditor, setFormulaEditor] = useState<{ owner: Session; element?: ExcalidrawElement; latex?: string }>();
  const pointerHit = useRef<string>(undefined);
  /** Excalidraw has finished starting. Before then a swap would be overwritten by its own initial scene. */
  const ready = useRef(false);
  const mounts = useRef(0);
  /** A swap just happened. Excalidraw may record what was pending from the step left (a selection, say) in the same
   * update, after the swap cleared its history: the first change after a swap clears it again. */
  const swapped = useRef(false);
  const frame = useRef<readonly ExcalidrawElement[]>(undefined);
  const openOnce = useRef(openingFit(true));
  const [modes, setModes] = useState<CanvasModes>({ grid: Boolean(session?.document.appState.gridModeEnabled), ...looking });
  const [background, setBackground] = useState(session?.document.appState.viewBackgroundColor ?? '#ffffff');
  const excalidrawTheme = useRef(theme);
  const onShowRef = useRef(onShow); onShowRef.current = onShow;
  // The gear menu in the activity bar acts on this canvas while Excalidraw is up, and loses it when the canvas goes.
  useEffect(() => {
    if (!menu || !excalidraw) return;
    menu.set({
      modes, background,
      toggle: (key) => {
        const next = { ...modes, [key]: !modes[key] };
        excalidraw.updateScene({ appState: { gridModeEnabled: next.grid, zenModeEnabled: next.zen, viewModeEnabled: next.view } });
      },
      exportImage: () => excalidraw.updateScene({ appState: { openDialog: { name: 'imageExport' } } }),
      insertFormula: () => {
        const owner = shownRef.current;
        if (owner && ready.current && !excalidraw.getAppState().viewModeEnabled) {
          finishTyping(wrapper.current);
          setFormulaEditor({ owner });
        }
      },
      toggleLibrary: () => excalidraw.toggleSidebar({ name: 'default', tab: 'library' }),
      // As Excalidraw's own picker does: one step back with undo, saved with the step.
      setBackground: (color) => excalidraw.updateScene({ appState: { viewBackgroundColor: color }, captureUpdate: CaptureUpdateAction.IMMEDIATELY }),
    });
  }, [menu, excalidraw, modes, background]);
  useEffect(() => () => menu?.set(undefined), [menu, excalidraw]);
  const show = (next: Session | undefined) => {
    shownRef.current = next; setShown(next); onShowRef.current?.(next);
    setFormulaEditor((editor) => editor?.owner === next ? editor : undefined);
  };
  const saveFormula = (rendered: RenderedFormula) => {
    const app = excalidrawRef.current;
    if (!app || !formulaEditor || shownRef.current !== formulaEditor.owner || session !== formulaEditor.owner || app.getAppState().viewModeEnabled) {
      throw new Error('The step changed. Close the editor and try again.');
    }
    const state = app.getAppState();
    const elements = app.getSceneElementsIncludingDeleted();
    const original = formulaEditor.element;
    const current = original && elements.find((element) => element.id === original.id && !element.isDeleted);
    const previous = current && readFormula(current);
    if (original && (!current || !previous || current.type !== 'image' || current.locked || current.version !== original.version || current.versionNonce !== original.versionNonce)) {
      throw new Error('The formula changed. Reopen it to edit the latest version.');
    }
    if (previous?.latex === rendered.latex) { setFormulaEditor(undefined); return; }
    const fileId = crypto.randomUUID() as FileId;
    const widthScale = current && previous ? current.width / previous.width : DEFAULT_FORMULA_SIZE;
    const heightScale = current && previous ? current.height / previous.height : DEFAULT_FORMULA_SIZE;
    const image = formulaImage(rendered, widthScale, heightScale);
    if (image.width > 20_000 || image.height > 20_000) throw new Error('This formula is too large for the canvas.');
    const updated = current?.type === 'image' ? newElementWith(current, {
      ...image, customData: { ...current.customData, ...image.customData }, fileId, crop: null, status: 'saved',
    }) : convertToExcalidrawElements([{
      type: 'image', fileId, status: 'saved', ...image,
      x: state.width / (2 * state.zoom.value) - state.scrollX - image.width / 2,
      y: state.height / (2 * state.zoom.value) - state.scrollY - image.height / 2,
    }])[0];
    app.addFiles(Object.values(canvasFiles({
      [fileId]: { id: fileId, dataURL: formulaDataURL(rendered), mimeType: FORMULA_MIME_TYPE, created: Date.now() },
    })));
    app.updateScene({
      elements: current ? elements.map((element) => element.id === current.id ? updated : element) : [...elements, updated],
      appState: { selectedElementIds: { [updated.id]: true } },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    setFormulaEditor(undefined);
  };
  /** Hands the store what the canvas holds now, so the step being left keeps its last edit even if Excalidraw has not reported it yet. */
  const capture = (app: ExcalidrawImperativeAPI, owner: Session) => {
    try { store.change(owner, app.getSceneElementsIncludingDeleted(), app.getAppState(), app.getFiles()); }
    catch { store.fail(owner, failure); }
  };
  // A canvas that goes (a failed load, another diagram) shows no step any more: the Canvas's controls go with it.
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; onShowRef.current?.(undefined); }; }, []);
  useEffect(() => {
    // Undefined while the store reads the step; the same session when it is already on screen.
    if (!session || session === shownRef.current) return;
    let cancelled = false;
    const sameScene = (key: string | undefined) => key === cameraKey(session.target);
    // Moving to another step of the same scene keeps the camera. A scene opened afresh is fitted to all its steps.
    const keepCamera = sameScene(shownRef.current ? cameraKey(shownRef.current.target) : camera.current?.key);
    void (async () => {
      const { projectId, sceneId } = session.target;
      const [files, box] = await Promise.all([
        loadDrawingFonts([session.document]).then(() => loadFiles(api, projectId, session.document, session.binaries)),
        // Without a frame the step is fitted on its own: a scene that cannot be listed still opens.
        keepCamera ? undefined : api.listSteps(projectId, sceneId).then((listed) => sceneFrame(listed.map(({ document }) => document))).catch(() => undefined),
      ]);
      if (cancelled) return;
      const restored = restore({ elements: canvasElements(session.document), appState: session.document.appState, files: canvasFiles(files) }, null, null, { refreshDimensions: true });
      const app = excalidrawRef.current;
      const previous = shownRef.current;
      if (app && previous && ready.current) {
        finishTyping(wrapper.current);
        capture(app, previous);
        // A canvas that shows a session owns it: its first change after the swap is the baseline, not an edit.
        session.baseline = undefined;
        shownRef.current = session;
        swapStep(app, restored, looking);
        swapped.current = true;
        if (!sameScene(cameraKey(previous.target))) fitOpeningDrawing(app, box);
        // As a new canvas would: the canvas takes focus, unless the keyboard works the carousel or someone is typing elsewhere.
        const active = document.activeElement;
        const typing = active instanceof HTMLElement && !wrapper.current?.contains(active) && active.closest('input, textarea, select, [contenteditable="true"]');
        if (!keepFocus() && !typing) wrapper.current?.querySelector<HTMLElement>('.excalidraw-container')?.focus({ preventScroll: true });
        show(session);
        return;
      }
      // The first step, or a canvas that is not ready yet: Excalidraw starts with this step.
      const opening = keepCamera ? camera.current : undefined;
      frame.current = box;
      openOnce.current = openingFit(Boolean(opening), () => frame.current);
      // Excalidraw takes focus when it mounts. Not while the keyboard is moving through the carousel.
      focusCanvas.current = !keepFocus();
      ready.current = false;
      session.baseline = undefined;
      setModes({ grid: Boolean(restored.appState.gridModeEnabled), ...looking });
      setBackground(restored.appState.viewBackgroundColor);
      // The export dialog starts without the canvas background, so an exported image is transparent unless asked.
      setData({ key: ++mounts.current, initial: { ...restored, appState: { ...restored.appState, ...opening, zenModeEnabled: looking.zen, viewModeEnabled: looking.view, exportBackground: false }, scrollToContent: !opening } });
      show(session);
    })().catch(() => {
      if (cancelled) return;
      // The canvas gives way to the message. What it held is the store's first.
      const app = excalidrawRef.current, previous = shownRef.current;
      if (app && previous && ready.current) capture(app, previous);
      ready.current = false; excalidrawRef.current = null; setExcalidraw(undefined);
      setData(undefined); show(undefined);
      setError("Couldn't load the drawing or one of its images.");
    });
    return () => { cancelled = true; };
  }, [api, session, retry]);
  // ← → on the canvas change step when they would do nothing in the drawing (canvasStepKey). Captured before
  // Excalidraw, which would otherwise take them.
  useEffect(() => {
    if (!onStepKey) return;
    const press = (event: KeyboardEvent) => {
      const app = excalidrawRef.current;
      // Present has the keys while it is open.
      if (!app || document.querySelector('.present')) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const delta = canvasStepKey(event, target, target === document.body, app.getAppState());
      if (!delta) return;
      event.preventDefault();
      event.stopPropagation();
      onStepKey(delta);
    };
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  }, [onStepKey]);
  if (error) return <div className="editor-message" role="alert">{error}<button className="btn" onClick={() => { setError(undefined); setRetry((value) => value + 1); }}>Retry</button></div>;
  if (!data) return <Loading>Loading drawing…</Loading>;
  return <div className="step-canvas" ref={wrapper} data-step-id={shown?.target.stepId}
    onDoubleClickCapture={(event) => {
      if (!(event.target instanceof HTMLCanvasElement) || !event.target.matches('.interactive')) return;
      const app = excalidrawRef.current;
      const owner = shownRef.current;
      if (!app || !owner || owner !== session || app.getAppState().viewModeEnabled) return;
      const element = app.getSceneElements().find((element) => element.id === pointerHit.current);
      const formula = element && readFormula(element);
      if (!formula || element?.locked) return;
      event.preventDefault();
      event.stopPropagation();
      setFormulaEditor({ owner, element, latex: formula.latex });
    }}>
    <Excalidraw key={data.key} initialData={data.initial} theme={theme} langCode="en" autoFocus={focusCanvas.current} handleKeyboardGlobally={false}
      validateEmbeddable={false} UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, toggleTheme: true, export: false } }} /* toggleTheme: Alt+Shift+D */
      excalidrawAPI={(instance) => { excalidrawRef.current = instance; setExcalidraw(instance); }}
      onPointerDown={(tool, pointer) => { pointerHit.current = tool.type === 'selection' ? pointer.hit.element?.id : undefined; }}
      onChange={(elements, appState, files) => {
        const owner = shownRef.current;
        if (!mounted.current || !owner) return;
        if (!appState.isLoading && excalidrawRef.current) {
          ready.current = true;
          if (swapped.current) { swapped.current = false; clearHistory(excalidrawRef.current, wrapper.current); }
          if (!openOnce.current(excalidrawRef.current)) {
            camera.current = { key: cameraKey(owner.target), scrollX: appState.scrollX, scrollY: appState.scrollY, zoom: appState.zoom };
          }
          view?.set({ scrollX: appState.scrollX, scrollY: appState.scrollY, zoom: appState.zoom.value, width: appState.width, height: appState.height });
        }
        // The menu and Excalidraw's own shortcuts both land here: keep the menu's checks and the next step in step.
        const next = modesOf(appState);
        if (next.grid !== modes.grid || next.zen !== modes.zen || next.view !== modes.view) {
          looking.zen = next.zen; looking.view = next.view;
          setModes(next);
        }
        if (appState.viewBackgroundColor !== background) setBackground(appState.viewBackgroundColor);
        // Alt+Shift+D switches Excalidraw's theme by itself: make it the window's theme too. Only a change Excalidraw
        // made counts: while a new theme prop is on its way in, its appState still holds the old one for a moment.
        if (appState.theme !== excalidrawTheme.current) {
          excalidrawTheme.current = appState.theme;
          if (appState.theme !== theme) chooseTheme(appState.theme);
        }
        try { store.change(owner, elements, appState, files); setError(undefined); }
        catch { store.fail(owner, failure); }
      }}>
      {/* Excalidraw's main menu moved to the gear in the activity bar. An empty one keeps Excalidraw's default (with its
          links) out, and its button is hidden (app.css). */}
      <MainMenu />
    </Excalidraw>
    {formulaEditor && <FormulaDialog api={api} initial={formulaEditor.latex} onSave={saveFormula} onClose={() => setFormulaEditor(undefined)} />}
  </div>;
}
