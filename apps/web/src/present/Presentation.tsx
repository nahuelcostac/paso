import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, Download, PanelsTopLeft, X } from 'lucide-react';
import { PREVIOUS_CAMERA, resolveStepCamera } from '@paso/shared';
import type { ApiClient } from '../lib/api';
import { Brand } from '../components/Brand';
import { pad } from '../components/StepFrame';
import { ApiRequestError } from '../lib/api';
import type { ServiceEvent } from '../state/projects-store';
import { useTheme } from '../editor/use-theme';
import type { StepStore } from '../editor/step-store';
import { anchorRect, cameraZoom, NO_ZOOM, presentationFrame, type Viewport, type Zoom } from './framing';
import { VIEW_ZOOM_STEP, zoomViewAt } from './camera-gestures';
import { isPresentControl, useCameraGestures } from './use-camera-gestures';
import type { PresentFullscreen } from './fullscreen';
import { keyAction, moveIndex, preparationOrder, viewKeyAction, type PresentAction, type ViewAction } from './navigation';
import { Laser, LASER_FADE_MS, laserCursor } from './Laser';
import { loadDeck, pageKey, renderPage, type Deck, type Page } from './pages';
import { PageQueue, type QueueResult } from './page-queue';
import { ExportDialog } from '../export/ExportDialog';
import { usePresenter } from './use-presenter';
import { usePresenterPointer } from './use-presenter-pointer';
import type { PresenterSnapshot, SaveNotes } from './presenter-channel';
import { PresentNotes } from './PresentNotes';
import { saveScene } from './save-check';

/** How long the pointer must rest before it hides. */
const CURSOR_IDLE_MS = 2000;
/** Saving one change emits several events. */
const RELOAD_DELAY_MS = 150;
/** More ticks than this would not fit: the numbers alone say where you are. */
const MAX_TICKS = 24;

const viewportNow = (): Viewport => ({ width: window.innerWidth, height: window.innerHeight });
const deckSignature = (deck: Deck) => JSON.stringify(deck.steps.map((step) => [step.id, step.revision]));

/** Hides the pointer once it rests. Browsers send moves with the same coordinates when the layout changes, and those do not count. */
function useIdleCursor(delay: number) {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let timer = setTimeout(() => setIdle(true), delay);
    let last: { x: number; y: number } | undefined;
    const wake = () => {
      setIdle(false);
      clearTimeout(timer);
      timer = setTimeout(() => setIdle(true), delay);
    };
    const move = (event: MouseEvent) => {
      if (last?.x === event.clientX && last.y === event.clientY) return;
      last = { x: event.clientX, y: event.clientY };
      wake();
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('wheel', wake, { passive: true });
    window.addEventListener('pointerdown', wake);
    window.addEventListener('keydown', wake);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('mousemove', move);
      window.removeEventListener('wheel', wake);
      window.removeEventListener('pointerdown', wake);
      window.removeEventListener('keydown', wake);
    };
  }, [delay]);
  return idle;
}

/** What is on screen. It changes only on a new view of a step, so a change on the service does not redraw the step being presented. */
type Shown = { identity: string; result: QueueResult<Page>; previous?: Page };

/**
 * The fullscreen presentation of one scene. It reads steps from the service only: everything was saved before it opened.
 * `onLeave` receives the step last shown, and a message when the presentation could not go on.
 */
export default function Presentation({ api, store, projectId, sceneId, sceneName, startStepId, subscribeEvents, fullscreen, onLeave }: {
  api: ApiClient; store: StepStore; projectId: string; sceneId: string; startStepId: string | undefined;
  /** For “Export…”: the file's title and name. */
  sceneName: string;
  subscribeEvents: (listener: (event: ServiceEvent) => void) => () => void;
  fullscreen: PresentFullscreen;
  onLeave: (lastStepId: string | undefined, message?: string) => void;
}) {
  const theme = useTheme();
  const root = useRef<HTMLDivElement>(null);
  const [deck, setDeck] = useState<Deck>();
  const [currentId, setCurrentId] = useState(startStepId);
  const [viewport, setViewport] = useState(viewportNow);
  const [shown, setShown] = useState<Shown>();
  const [progress, setProgress] = useState(0);
  const [startedAt] = useState(Date.now);
  const [rehearsing, setRehearsing] = useState(false);
  const rehearsal = useRef<HTMLElement>(null);
  const idle = useIdleCursor(CURSOR_IDLE_MS);
  // “Export…” opens a dialog over the presentation, which keeps its keys while it is open.
  const [exporting, setExporting] = useState(false);
  const exportingNow = useRef(exporting);
  exportingNow.current = exporting;
  // Manual camera changes stay between steps without a saved camera.
  const [zoom, setZoom] = useState<Zoom>(NO_ZOOM);
  const pointer = useRef<{ x: number; y: number }>(undefined);
  useEffect(() => {
    const move = (event: PointerEvent) => { pointer.current = { x: event.clientX, y: event.clientY }; };
    window.addEventListener('pointermove', move);
    return () => window.removeEventListener('pointermove', move);
  }, []);

  const queue = useMemo(() => new PageQueue<Page>(() => setProgress((value) => value + 1), (page) => URL.revokeObjectURL(page.url)), []);
  useEffect(() => () => queue.dispose(), [queue]);

  // A step deleted during the presentation leaves its place to the one now at that position.
  const lastIndex = useRef(0);
  const found = deck ? deck.steps.findIndex((step) => step.id === currentId) : -1;
  const index = !deck ? -1 : found >= 0 ? found : Math.min(lastIndex.current, deck.steps.length - 1);
  if (index >= 0) lastIndex.current = index;
  const step = deck?.steps[index];
  const stepId = step?.id;
  useSyncExternalStore(store.subscribe, store.getSnapshot);
  const session = stepId && store.session({ projectId, sceneId, stepId });
  const notes = session ? session.document.speakerNotes : step?.document.speakerNotes;
  const stepCount = deck?.steps.length ?? 0;
  const saveNotes = useCallback<SaveNotes>(async ({ stepId, before, notes }) => {
    if (!deck?.steps.some((item) => item.id === stepId)) return 'This step is no longer in the presentation.';
    const target = { projectId, sceneId, stepId };
    await store.load(target);
    const session = store.session(target);
    if (!session) return 'This step is no longer available.';
    const conflict = 'The step has a save conflict. Open it on the Canvas to resolve it.';
    if (session.status === 'conflict') return conflict;
    const currentNotes = session.document.speakerNotes ?? '';
    if (currentNotes !== before && currentNotes !== notes) return 'These notes changed while you were editing. Copy your draft and reopen the editor to see the latest version.';
    store.setSpeakerNotes(session, notes, Symbol());
    await store.flush(target);
    if (store.session(target)?.status === 'conflict') return conflict;
    if (session.status !== 'saved') return "Couldn't save the notes. Try again.";
  }, [store, projectId, sceneId, deck]);

  const leave = useRef(onLeave);
  const lastShownId = useRef(stepId ?? startStepId);
  // Written during render on purpose: leaving must name the step on screen, even if it happens before any effect runs.
  leave.current = onLeave;
  if (stepId) lastShownId.current = stepId;
  const exit = useCallback((message?: string) => leave.current(lastShownId.current, message), []);

  useEffect(() => { root.current?.focus(); }, []);
  useEffect(() => {
    const resize = () => setViewport(viewportNow());
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  // The service is the source: read it at the start and again whenever this scene changes there.
  const signature = useRef<string>(undefined);
  const reads = useRef(0);
  const read = useCallback(async () => {
    const mine = ++reads.current;
    let next: Deck;
    try { next = await loadDeck(api, projectId, sceneId); }
    catch (error) {
      if (mine !== reads.current) return;
      if (signature.current === undefined) exit("Couldn't prepare the presentation.");
      else if (error instanceof ApiRequestError && error.status === 404) exit('The scene you were presenting no longer exists.');
      // Otherwise the service is away for now. What is ready can still be presented.
      return;
    }
    if (mine !== reads.current) return;
    if (next.steps.length === 0) { exit('The scene you were presenting has no steps left.'); return; }
    const nextSignature = deckSignature(next);
    if (nextSignature === signature.current) return;
    signature.current = nextSignature;
    setDeck(next);
  }, [api, projectId, sceneId, exit]);
  useEffect(() => { void read(); return () => { reads.current++; }; }, [read]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = subscribeEvents((event) => {
      const here = event.projectId === projectId && ((event.kind === 'step' && event.sceneId === sceneId) || (event.kind === 'scene' && event.id === sceneId));
      if (!here && event.type !== 'ready') return;
      clearTimeout(timer);
      timer = setTimeout(() => void read(), RELOAD_DELAY_MS);
    });
    return () => { clearTimeout(timer); unsubscribe(); };
  }, [subscribeEvents, projectId, sceneId, read]);

  // Which page should be on screen, and getting the neighbours ready. A layout effect, so a page already prepared
  // reaches the screen in the same frame as the key press.
  const viewed = useRef<string>(undefined);
  const wanted = useRef<string>(undefined);
  const shownNow = useRef<Shown>(undefined);
  useLayoutEffect(() => {
    if (!deck || !step) return;
    const identity = `${step.id}/${theme}`;
    const key = pageKey(deck, step, theme);
    if (viewed.current !== identity) { viewed.current = identity; wanted.current = key; queue.retry(key); }
    else if (shownNow.current?.identity !== identity) wanted.current = key;  // Not on screen yet: follow the newest version.
    const result = queue.peek(wanted.current!);
    if (result && shownNow.current?.result !== result) {
      const before = shownNow.current;
      shownNow.current = { identity, result, previous: before?.result.page ?? before?.previous };
      setShown(shownNow.current);
    }
    const jobs = preparationOrder(index, deck.steps.length).map((position) => {
      const neighbour = deck.steps[position];
      return { key: pageKey(deck, neighbour, theme), run: () => renderPage(api, projectId, deck, neighbour, theme) };
    });
    const onScreen = [shownNow.current?.result.page?.key, shownNow.current?.previous?.key].filter((value): value is string => value !== undefined);
    queue.want(jobs, onScreen);
  }, [api, projectId, deck, step, index, theme, queue, progress]);

  const act = useCallback((action: PresentAction) => {
    if (action === 'exit') { exit(); return; }
    if (!deck) return;
    setCurrentId((previous) => {
      const position = deck.steps.findIndex((item) => item.id === previous);
      return deck.steps[moveIndex(action, position < 0 ? index : position, deck.steps.length)].id;
    });
  }, [deck, index, exit]);
  const nextStep = deck?.steps[index + 1];
  const preview = deck && nextStep && queue.peek(pageKey(deck, nextStep, theme));
  const current = shown?.result.page;
  useEffect(() => { if (rehearsal.current) rehearsal.current.scrollTop = 0; }, [stepId]);
  // A step with a camera zooms to it, gliding from wherever the previous step was. Leaving one goes back to the whole
  // scene. Between steps without a camera, a zoom made with the keys stays. The first view starts in place. A step
  // that keeps the previous camera uses what the step before it shows, read from the deck as it is now, so it follows
  // a change to that camera; arriving on it from a step with the same camera does not move the view.
  // Keyed by value: a deck read again after a change elsewhere has a new but equal content, and must not count as a resize.
  const contentKey = JSON.stringify(deck?.content ?? null);
  const frame = useMemo(() => presentationFrame(JSON.parse(contentKey), viewport), [contentKey, viewport]);
  const stepCamera = deck && index >= 0 ? resolveStepCamera(deck.steps.map((item) => item.document), index)?.camera : undefined;
  const keepsPrevious = step?.document.camera === PREVIOUS_CAMERA;
  const cameraSignature = stepCamera ? JSON.stringify(stepCamera) : '';
  const [motion, setMotion] = useState<'none' | 'zoom' | 'camera'>('none');
  const directMotion = useCallback(() => setMotion('none'), []);
  const { panReady, panning } = useCameraGestures(root, zoom, setZoom, directMotion);
  // The laser draws while the pointer is held down on the drawing, as the Canvas's laser tool does, and fades after the
  // release. A press never changes the step: the pager's arrows and the keys do. Space + drag and the middle button pan
  // instead. Each press is its own trail, so one still fading stays while the next one draws.
  const [lasers, setLasers] = useState<Array<{ pointerId: number; press: number; held: boolean }>>([]);
  const presses = useRef(0);
  const lasersNow = useRef(lasers);
  lasersNow.current = lasers;
  const release = useCallback((pointerId?: number) => {
    const done = lasersNow.current.filter((laser) => laser.held && (pointerId === undefined || laser.pointerId === pointerId)).map((laser) => laser.press);
    if (done.length === 0) return;
    setLasers((current) => current.map((laser) => done.includes(laser.press) ? { ...laser, held: false } : laser));
    setTimeout(() => setLasers((current) => current.filter((laser) => !done.includes(laser.press))), LASER_FADE_MS);
  }, []);
  const holdLaser = (event: React.PointerEvent<HTMLDivElement>) => {
    // A press in the export dialog reaches here through React's tree, not the page's: it is not the drawing's.
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    if (event.button !== 0 || event.isPrimary === false || panReady || isPresentControl(event.target)) return;
    pointer.current = { x: event.clientX, y: event.clientY };
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* it still follows the pointer over the page */ }
    const press = ++presses.current;
    setLasers((current) => [...current, { pointerId: event.pointerId, press, held: true }]);
  };
  const dropLaser = (event: React.PointerEvent<HTMLDivElement>) => release(event.pointerId);
  const holding = lasers.some((laser) => laser.held);
  useEffect(() => {
    if (!holding) return;
    const off = () => release();
    window.addEventListener('blur', off);
    return () => window.removeEventListener('blur', off);
  }, [holding, release]);
  const home = useRef<Zoom>(NO_ZOOM);
  const last = useRef<{ stepId?: string; camera: string; frame?: typeof frame }>({ camera: '' });
  useEffect(() => {
    if (!stepId) return;
    const before = last.current;
    last.current = { stepId, camera: cameraSignature, frame };
    home.current = stepCamera ? cameraZoom(stepCamera, frame, viewport) : NO_ZOOM;
    const resized = before.frame !== undefined && before.frame !== frame;
    if (!stepCamera && !before.camera && !resized) return;
    if (keepsPrevious && before.stepId !== stepId && before.camera === cameraSignature && !resized) return;
    setMotion(before.stepId === undefined || (resized && before.stepId === stepId) ? 'none' : 'camera');
    setZoom(home.current);
    // stepCamera is read through its signature, so a new object with the same box does not move the view. keepsPrevious
    // matters only on arriving at a step, when the effect runs anyway.
  }, [stepId, cameraSignature, frame, viewport]);
  const view = useCallback((action: ViewAction) => {
    if (action === 'zoomReset') { setMotion('zoom'); setZoom(home.current); return; }
    const size = viewportNow();
    const around = pointer.current ?? { x: size.width / 2, y: size.height / 2 };
    setMotion('zoom');
    setZoom((current) => zoomViewAt(current, current.scale + (action === 'zoomIn' ? VIEW_ZOOM_STEP : -VIEW_ZOOM_STEP), around));
  }, []);
  const snapshot = useMemo<PresenterSnapshot>(() => ({
    scene: sceneName, theme, startedAt,
    current: step && { id: step.id, number: index + 1, count: stepCount, title: step.document.title, notes },
    audience: {
      viewport, zoom, motion, failed: shown?.result.failed,
      picture: current && { key: current.key, image: current.image, paper: current.paper, rect: frameOf(current, viewport) },
    },
    next: nextStep && {
      title: nextStep.document.title, failed: preview?.failed,
      picture: preview?.page && { key: preview.page.key, image: preview.page.image, paper: preview.page.paper },
    },
  }), [sceneName, theme, startedAt, step, index, stepCount, notes, nextStep, preview, current, shown?.result.failed, viewport, zoom, motion]);
  const presenter = usePresenter(snapshot, act, saveNotes);
  const presenterOpen = presenter.isOpen;
  const cursorHidden = idle && !panReady && !panning;
  usePresenterPointer(root, presenter.active && !exporting, cursorHidden, presenter.point);
  useEffect(() => fullscreen.onBrowserExit(() => { if (!presenterOpen()) exit(); }), [fullscreen, exit, presenterOpen]);
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (exportingNow.current) return;
      if (event.key === 'Tab') {
        event.preventDefault();
        const controls = [...(root.current?.querySelectorAll<HTMLElement>('button:not(:disabled), textarea:not(:disabled), [tabindex="0"]') ?? [])]
          .filter((control) => !control.closest('[hidden]'));
        const at = controls.indexOf(document.activeElement as HTMLElement);
        const next = event.shiftKey ? (at <= 0 ? controls.length - 1 : at - 1) : (at + 1) % controls.length;
        controls[next]?.focus();
        return;
      }
      if (event.target instanceof Element && event.target.closest('.present-notes__editor')) return;
      if (event.key.toLowerCase() === 'n' && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.repeat && !presenterOpen()) {
        event.preventDefault();
        event.stopPropagation();
        if (rehearsal.current?.contains(document.activeElement)) root.current?.focus();
        setRehearsing((on) => !on);
        return;
      }
      if (event.target instanceof Node && rehearsal.current?.contains(event.target) && ['PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) return;
      const looking = viewKeyAction(event);
      if (looking) { event.preventDefault(); event.stopPropagation(); view(looking); return; }
      const action = keyAction(event);
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      act(action);
    };
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  }, [act, view, presenterOpen]);

  // Current on top, then the one it fades over, then the neighbours waiting underneath, already painted.
  const pages = new Map<string, { page: Page; state: 'current' | 'previous' | 'ready' }>();
  if (deck) for (const position of preparationOrder(index, deck.steps.length)) {
    const page = queue.peek(pageKey(deck, deck.steps[position], theme))?.page;
    if (page) pages.set(page.key, { page, state: 'ready' });
  }
  if (shown?.previous) pages.set(shown.previous.key, { page: shown.previous, state: 'previous' });
  if (current) pages.set(current.key, { page: current, state: 'current' });

  const control = (action: PresentAction) => () => act(action);
  const zoomed = zoom.scale !== 1 || zoom.x !== 0 || zoom.y !== 0;
  return <div
    ref={root} className="present" role="dialog" aria-modal="true" aria-label="Presentation" tabIndex={-1} data-idle={cursorHidden} data-laser={holding || undefined} data-pan-ready={panReady || undefined} data-panning={panning || undefined}
    style={{ '--laser-cursor': laserCursor(theme) } as React.CSSProperties}
    onPointerDown={holdLaser} onPointerUp={dropLaser} onPointerCancel={dropLaser} onLostPointerCapture={dropLaser}
  >
    <div className="present__paper" style={{ background: current?.paper }} />
    {/* The zoom magnifies the pages only: the frame and the pager stay as they are. */}
    <div className="present__stage" data-zoomed={zoomed || undefined} data-motion={motion} style={zoomed ? { transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})` } : undefined}>
      {[...pages.values()].map(({ page, state }) => <div key={page.key} className="present__page" data-state={state} data-step-id={page.stepId}>
        <div className="present__paper" style={{ background: page.paper }} />
        <img src={page.url} alt="" draggable={false} style={frameOf(page, viewport)} />
      </div>)}
      {shown?.result.failed && <div className="present__page" data-state="current"><p className="present__message" role="alert">Couldn't draw this step.</p></div>}
    </div>
    {lasers.map((laser) => <Laser key={laser.press} start={pointer.current} held={laser.held}
      onTrace={presenter.active ? (outline) => presenter.trace(laser.press, outline) : undefined} />)}
    {/* A minimal frame: the mark and the way out on top, the step and where you are below. It fades with the pointer. */}
    <div className="present__bar present__bar--top">
      <Brand />
      <div className="present__actions">
        <button type="button" className="present__presenter" onClick={() => { setRehearsing(false); void presenter.open(); }}>
          <PanelsTopLeft className="i" aria-hidden="true" />Presenter view
        </button>
        <button type="button" className="present__export" aria-haspopup="dialog" onClick={() => setExporting(true)}>
          <Download className="i" aria-hidden="true" />Export…
        </button>
        <button type="button" className="present__exit" onClick={() => exit()}>
          <X className="i" aria-hidden="true" />Exit<kbd>Esc</kbd>
        </button>
      </div>
    </div>
    {presenter.error && <p className="present__notice" role="alert">{presenter.error}</p>}
    {!presenter.active && snapshot.current && <section hidden={!rehearsing} ref={rehearsal} className="present__rehearsal" aria-label="Rehearsal notes" tabIndex={rehearsing ? 0 : -1} aria-keyshortcuts="N">
      <PresentNotes heading={<>Rehearsal notes <kbd>N</kbd></>} step={snapshot.current} save={saveNotes} />
    </section>}
    <div className="present__bar present__bar--bottom">
      <p className="present__title">{step?.document.title}</p>
      <p className="present__hint" aria-hidden="true" title="Pinch or use Ctrl/Cmd + wheel to zoom. Pan with two fingers, the wheel or Space + drag.">← → steps · hold: laser · + − zoom{!presenter.active && ' · N rehearsal notes'}{zoomed && zoom !== home.current ? ` · ${Math.round(zoom.scale * 100)}%, 0 resets` : ''}</p>
    </div>
    {stepCount > 0 && <div className="indicator">
      <button type="button" className="indicator__btn" aria-label="First step" title="First step (Home)" disabled={index === 0} onClick={control('first')}><ChevronFirst className="i" aria-hidden="true" /></button>
      <button type="button" className="indicator__btn" aria-label="Previous step" title="Previous step (←)" disabled={index === 0} onClick={control('previous')}><ChevronLeft className="i" aria-hidden="true" /></button>
      <span className="indicator__where" role="status" aria-label={`Step ${index + 1} of ${stepCount}`}>
        {stepCount <= MAX_TICKS && <span className="indicator__ticks" aria-hidden="true">{deck!.steps.map((item, position) => <i key={item.id} className={position === index ? 'on' : undefined} />)}</span>}
        <span aria-hidden="true">{pad(index + 1)} / {pad(stepCount)}</span>
      </span>
      <button type="button" className="indicator__btn" aria-label="Next step" title="Next step (→)" disabled={index === stepCount - 1} onClick={control('next')}><ChevronRight className="i" aria-hidden="true" /></button>
      <button type="button" className="indicator__btn" aria-label="Last step" title="Last step (End)" disabled={index === stepCount - 1} onClick={control('last')}><ChevronLast className="i" aria-hidden="true" /></button>
    </div>}
    {exporting && <ExportDialog api={api} projectId={projectId} scene={{ id: sceneId, name: sceneName }}
      prepare={() => saveScene(store, projectId, { id: sceneId, stepIds: deck?.steps.map((item) => item.id) ?? [] }, 'export')}
      overPresent onClose={() => { setExporting(false); setTimeout(() => root.current?.focus()); }} />}
  </div>;
}

const frameOf = (page: Page, viewport: Viewport) => anchorRect(page.anchor, presentationFrame(page.content, viewport));
