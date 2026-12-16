import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, Download, PanelsTopLeft, X } from 'lucide-react';
import { PREVIOUS_CAMERA, resolveStepCamera } from '@paso/shared';
import type { ApiClient } from '../lib/api';
import { Brand } from '../components/Brand';
import { pad } from '../components/StepFrame';
import type { ServiceEvent } from '../state/projects-store';
import { useTheme } from '../editor/use-theme';
import type { StepStore } from '../editor/step-store';
import { anchorRect, cameraZoom, NO_ZOOM, presentationFrame, type Viewport, type Zoom } from './framing';
import { VIEW_ZOOM_STEP, zoomViewAt } from './camera-gestures';
import { isPresentControl, useCameraGestures } from './use-camera-gestures';
import type { PresentFullscreen } from './fullscreen';
import { keyAction, moveIndex, preparationOrder, viewKeyAction, type ViewAction } from './navigation';
import { Laser, LASER_FADE_MS, laserCursor } from './Laser';
import { pageKey, renderPage, type Deck, type DeckStep, type Page } from './pages';
import { isGone, isInvalid, useDecks } from './use-decks';
import { SceneButton } from './SceneButton';
import { scenesBeyond, type PresentScene, type SceneDirection } from './scenes';
import { PageQueue, type QueueResult } from './page-queue';
import { ExportDialog } from '../export/ExportDialog';
import { usePresenter } from './use-presenter';
import { usePresenterPointer } from './use-presenter-pointer';
import type { PresenterSnapshot, SaveNotes, StepMove } from './presenter-channel';
import { PresentNotes } from './PresentNotes';
import { saveScene } from './save-check';

/** How long the pointer must rest before it hides. */
const CURSOR_IDLE_MS = 2000;
/** More ticks than this would not fit: the numbers alone say where you are. */
const MAX_TICKS = 24;
/** More than this leave no room for the rest of the foot in a medium window. */
const MANY_TICKS = 12;

const viewportNow = (): Viewport => ({ width: window.innerWidth, height: window.innerHeight });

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
type Shown = {
  identity: string; sceneId: string; result: QueueResult<Page>; previous?: Page;
  /** Reached from another scene: it replaces what was there at once, with no fade, since the two share no frame. */
  cut: boolean;
};
type Place = { sceneId: string; stepId: string | undefined };
/** The step a scene is entered by: going back to a scene lands where it was left. */
const entryStep = (deck: Deck, direction: SceneDirection) => direction === 'next' ? deck.steps[0] : deck.steps.at(-1);

/**
 * The fullscreen presentation. It starts in one scene and goes on to the scenes before and after it. It reads steps
 * from the service only: each scene is saved before it is shown. `onLeave` receives the scene and step last shown, and
 * a message when the presentation could not go on.
 */
export default function Presentation({ api, store, projectId, scenes, startSceneId, startStepId, subscribeEvents, fullscreen, onLeave }: {
  api: ApiClient; store: StepStore; projectId: string; startSceneId: string; startStepId: string | undefined;
  /** The project's scenes as they are now, in order. */
  scenes: readonly PresentScene[];
  subscribeEvents: (listener: (event: ServiceEvent) => void) => () => void;
  fullscreen: PresentFullscreen;
  onLeave: (last: Place, message?: string) => void;
}) {
  const theme = useTheme();
  const root = useRef<HTMLDivElement>(null);
  const { reads, read, want } = useDecks(api, projectId, subscribeEvents);
  const [place, setPlace] = useState<Place>({ sceneId: startSceneId, stepId: startStepId });
  // Ahead of the state, so that two moves arriving together from the presenter window count as two.
  const placeNow = useRef(place);
  const moveTo = useCallback((next: Place) => { placeNow.current = next; setPlace(next); }, []);
  const { sceneId } = place;
  const listed = scenes.find((item) => item.id === sceneId);
  const lastName = useRef('');
  if (listed) lastName.current = listed.name;
  const sceneName = lastName.current;
  const ownRead = reads[sceneId];
  const deck = ownRead?.deck?.steps.length ? ownRead.deck : undefined;
  const [viewport, setViewport] = useState(viewportNow);
  const [shown, setShown] = useState<Shown>();
  const [progress, setProgress] = useState(0);
  const [startedAt] = useState(Date.now);
  const [rehearsing, setRehearsing] = useState(false);
  const rehearsal = useRef<HTMLElement>(null);
  const idle = useIdleCursor(CURSOR_IDLE_MS);
  // “Export…” opens a dialog over the presentation, which keeps its keys while it is open.
  // It exports the scene on screen when it opened, even if the presenter window moves on meanwhile.
  const [exporting, setExporting] = useState<Pick<PresentScene, 'id' | 'name' | 'stepIds'>>();
  const exportingNow = useRef(false);
  exportingNow.current = exporting !== undefined;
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
  const found = deck ? deck.steps.findIndex((step) => step.id === place.stepId) : -1;
  const index = !deck ? -1 : found >= 0 ? found : Math.min(lastIndex.current, deck.steps.length - 1);
  if (index >= 0) lastIndex.current = index;
  const step = deck?.steps[index];
  const stepId = step?.id;
  useSyncExternalStore(store.subscribe, store.getSnapshot);
  const session = stepId && store.session({ projectId, sceneId, stepId });
  const notes = session ? session.document.speakerNotes : step?.document.speakerNotes;
  const stepCount = deck?.steps.length ?? 0;
  // The draft may belong to a scene the presentation has left since.
  const saveNotes = useCallback<SaveNotes>(async ({ sceneId: draftSceneId, stepId, before, notes }) => {
    const there = draftSceneId === sceneId && deck ? deck.steps.map((item) => item.id) : scenes.find((item) => item.id === draftSceneId)?.stepIds;
    if (!there?.includes(stepId)) return 'This step is no longer in the presentation.';
    const target = { projectId, sceneId: draftSceneId, stepId };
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
  }, [store, projectId, scenes, sceneId, deck]);

  const leave = useRef(onLeave);
  const lastShown = useRef<Place>(place);
  // Written during render on purpose: leaving must name the step on screen, even if it happens before any effect runs.
  leave.current = onLeave;
  if (stepId) lastShown.current = { sceneId, stepId };
  const exit = useCallback((message?: string) => leave.current(lastShown.current, message), []);

  // Also when the focused control goes, such as a scene's button once its scene is open.
  useEffect(() => { if (!root.current?.contains(document.activeElement) && !exportingNow.current) root.current?.focus(); }, [stepId]);
  useEffect(() => {
    const resize = () => setViewport(viewportNow());
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  useEffect(() => {
    if (!ownRead) return;
    if (!ownRead.deck) exit(isGone(ownRead.error) ? 'The scene you were presenting no longer exists.' : "Couldn't prepare the presentation.");
    else if (ownRead.deck.steps.length === 0) exit('The scene you were presenting has no steps left.');
  }, [ownRead, exit]);

  // The scenes past each end, live: the person or an agent can add, remove, rename or reorder them meanwhile.
  const previousScene = scenesBeyond(scenes, sceneId, 'previous').at(0);
  const nextScene = scenesBeyond(scenes, sceneId, 'next').at(0);
  // Another scene on its way: it is saved, read and drawn while this one stays on screen, and then it takes its place.
  const [opening, setOpening] = useState<Place & { direction: SceneDirection }>();
  const visit = useRef<{ direction: SceneDirection }>(undefined);
  const [problem, setProblem] = useState<{ text: string; remote: boolean }>();
  /** The scene last reached, for screen readers. */
  const [entered, setEntered] = useState('');
  const order = deck ? preparationOrder(index, stepCount, { previous: previousScene !== undefined, next: nextScene !== undefined }) : [];
  const wantedScenes = JSON.stringify([...new Set([
    sceneId, opening?.sceneId, order.includes(stepCount) && nextScene?.id, order.includes(-1) && previousScene?.id,
  ].filter(Boolean))]);
  useEffect(() => { want(JSON.parse(wantedScenes) as string[]); }, [want, wantedScenes]);
  /** The step at a position of this scene, or past its ends, in the scene next to it. Undefined until that scene is read. */
  const stepAt = (position: number): { deck: Deck; step: DeckStep } | undefined => {
    const beside = position < 0 ? previousScene : position >= stepCount ? nextScene : undefined;
    const from = beside ? isInvalid(reads[beside.id]?.error) ? undefined : reads[beside.id]?.deck : deck;
    const found = from && (beside ? entryStep(from, position < 0 ? 'previous' : 'next') : from.steps[position]);
    return found && { deck: from, step: found };
  };
  const near = order.flatMap((position) => stepAt(position) ?? []);

  // Which page should be on screen, and getting the neighbours ready. A layout effect, so a page already prepared
  // reaches the screen in the same frame as the key press.
  const viewed = useRef<string>(undefined);
  const wanted = useRef<string>(undefined);
  const shownNow = useRef<Shown>(undefined);
  useLayoutEffect(() => {
    if (!deck || !step) return;
    const target = opening && reads[opening.sceneId]?.deck;
    const entry = target && entryStep(target, opening.direction);
    if (opening && reads[opening.sceneId] && !entry) { visit.current = undefined; setOpening(undefined); }   // It went, or its steps did.
    if (target && entry && queue.peek(pageKey(target, entry, theme))) {
      // Ready: everything changes to the new scene before the next paint.
      visit.current = undefined;
      viewed.current = `${entry.id}/${theme}`;
      setOpening(undefined);
      moveTo({ sceneId: opening.sceneId, stepId: entry.id });
      setEntered(scenes.find((item) => item.id === opening.sceneId)?.name ?? '');
      return;
    }
    const identity = `${step.id}/${theme}`;
    const key = pageKey(deck, step, theme);
    if (viewed.current !== identity) { viewed.current = identity; wanted.current = key; queue.retry(key); }
    else if (shownNow.current?.identity !== identity) wanted.current = key;  // Not on screen yet: follow the newest version.
    const result = queue.peek(wanted.current!);
    if (result && shownNow.current?.result !== result) {
      const before = shownNow.current;
      const cut = before !== undefined && before.sceneId !== sceneId;
      shownNow.current = { identity, sceneId, result, cut: cut || (before?.identity === identity && before.cut), previous: cut ? undefined : before?.result.page ?? before?.previous };
      setShown(shownNow.current);
    }
    const jobs = [...(target && entry ? [{ deck: target, step: entry }] : []), ...near]
      .map((item) => ({ key: pageKey(item.deck, item.step, theme), run: () => renderPage(api, projectId, item.deck, item.step, theme) }));
    const onScreen = [shownNow.current?.result.page?.key, shownNow.current?.previous?.key].filter((value): value is string => value !== undefined);
    queue.want(jobs, onScreen);
  }, [api, projectId, scenes, reads, opening, deck, sceneId, step, index, theme, queue, progress, moveTo]);

  const ahead = useRef({ scenes, reads });
  ahead.current = { scenes, reads };
  /** Goes past an end of the scene, to the nearest scene that can be shown. One that should be there but can't be shown stops it, and says why. */
  const openScene = useCallback(async (direction: SceneDirection, remote: boolean) => {
    if (visit.current?.direction === direction) return;   // Already on its way.
    const mine = visit.current = { direction };
    const left = () => visit.current !== mine;
    const refuse = (text: string) => { visit.current = undefined; setProblem({ text, remote }); };
    setProblem(undefined);
    for (const scene of scenesBeyond(ahead.current.scenes, placeNow.current.sceneId, direction)) {
      const action = `open “${scene.name}”`;
      const unsaved = store.all().some(({ target, status }) => target.projectId === projectId && target.sceneId === scene.id && status !== 'saved');
      const blocked = await saveScene(store, projectId, scene, action);
      if (left()) return;
      if (blocked) { refuse(blocked); return; }
      // Read ahead, it opens at once, even with the service away. Work saved just now is not in what was read.
      const known = ahead.current.reads[scene.id];
      const { deck: target, error } = known?.deck && !unsaved && !isInvalid(known.error) ? { deck: known.deck } : await read(scene.id);
      if (left()) return;
      if (error && !isGone(error)) { refuse(`Can't ${action}: ${isInvalid(error) ? "its files aren't valid" : "its steps couldn't be read"}.`); return; }
      const entry = target && entryStep(target, direction);
      if (!entry) continue;   // Deleted, or emptied, since the list was read.
      setOpening({ sceneId: scene.id, stepId: entry.id, direction });
      return;
    }
    visit.current = undefined;
  }, [store, projectId, read]);

  const act = useCallback((action: StepMove, held = false, remote = false) => {
    if (!deck) return;
    const found = deck.steps.findIndex((item) => item.id === placeNow.current.stepId);
    const from = found < 0 ? index : found;
    const to = moveIndex(action, from, deck.steps.length);
    if (to === from) {
      // A key held down stops at the end of the scene: going on takes another press.
      if (!held && (action === 'next' || action === 'previous')) void openScene(action, remote);
      return;
    }
    visit.current = undefined;
    setOpening(undefined);
    setProblem(undefined);
    moveTo({ sceneId, stepId: deck.steps[to].id });
  }, [deck, index, sceneId, moveTo, openScene]);
  const nextStep = deck?.steps[index + 1];
  const following = deck && stepAt(index + 1);
  const preview = following && queue.peek(pageKey(following.deck, following.step, theme));
  /** The scene past each end, while on that end: what its button says. */
  const previousName = deck && index === 0 ? previousScene?.name : undefined;
  const nextName = deck && index === stepCount - 1 ? nextScene?.name : undefined;
  const nextUnread = nextScene !== undefined && nextName !== undefined && !following && reads[nextScene.id]?.error !== undefined;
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
  const last = useRef<{ sceneId?: string; stepId?: string; camera: string; frame?: typeof frame }>({ camera: '' });
  // A layout effect: a scene reached by a cut is painted in its own frame from the start.
  useLayoutEffect(() => {
    if (!stepId) return;
    const before = last.current;
    last.current = { sceneId, stepId, camera: cameraSignature, frame };
    home.current = stepCamera ? cameraZoom(stepCamera, frame, viewport) : NO_ZOOM;
    // Another scene has another frame: nothing glides between them, and a zoom made by hand belongs to the one left.
    if (before.sceneId !== undefined && before.sceneId !== sceneId) { setMotion('none'); setZoom(home.current); return; }
    const resized = before.frame !== undefined && before.frame !== frame;
    if (!stepCamera && !before.camera && !resized) return;
    if (keepsPrevious && before.stepId !== stepId && before.camera === cameraSignature && !resized) return;
    setMotion(before.stepId === undefined || (resized && before.stepId === stepId) ? 'none' : 'camera');
    setZoom(home.current);
    // stepCamera is read through its signature, so a new object with the same box does not move the view. keepsPrevious
    // matters only on arriving at a step, when the effect runs anyway.
  }, [sceneId, stepId, cameraSignature, frame, viewport]);
  const view = useCallback((action: ViewAction) => {
    if (action === 'zoomReset') { setMotion('zoom'); setZoom(home.current); return; }
    const size = viewportNow();
    const around = pointer.current ?? { x: size.width / 2, y: size.height / 2 };
    setMotion('zoom');
    setZoom((current) => zoomViewAt(current, current.scale + (action === 'zoomIn' ? VIEW_ZOOM_STEP : -VIEW_ZOOM_STEP), around));
  }, []);
  const snapshot = useMemo<PresenterSnapshot>(() => ({
    scene: sceneName, theme, startedAt,
    current: step && { sceneId, id: step.id, number: index + 1, count: stepCount, title: step.document.title, notes },
    audience: {
      viewport, zoom, motion, failed: shown?.result.failed,
      picture: current && { key: current.key, image: current.image, paper: current.paper, rect: frameOf(current, viewport) },
    },
    next: (nextStep || nextName !== undefined) && {
      scene: nextName, title: following?.step.document.title, failed: preview?.failed || nextUnread,
      picture: preview?.page && { key: preview.page.key, image: preview.page.image, paper: preview.page.paper },
    } || undefined,
    scenes: { previous: previousName, next: nextName },
    problem: problem?.text,
  }), [sceneName, theme, startedAt, sceneId, step, index, stepCount, notes, nextStep, following?.step, preview, previousName, nextName, nextUnread, problem, current, shown?.result.failed, viewport, zoom, motion]);
  const presenter = usePresenter(snapshot, (action, held) => act(action, held, true), saveNotes);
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
      if (action === 'exit') exit(); else act(action, event.repeat);
    };
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  }, [act, exit, view, presenterOpen]);

  // Current on top, then the one it fades over, then the neighbours waiting underneath, already painted.
  const pages = new Map<string, { page: Page; state: 'current' | 'previous' | 'ready' }>();
  for (const item of near) {
    const page = queue.peek(pageKey(item.deck, item.step, theme))?.page;
    if (page) pages.set(page.key, { page, state: 'ready' });
  }
  if (shown?.previous) pages.set(shown.previous.key, { page: shown.previous, state: 'previous' });
  if (current) pages.set(current.key, { page: current, state: 'current' });

  const control = (action: StepMove) => () => act(action);
  const zoomed = zoom.scale !== 1 || zoom.x !== 0 || zoom.y !== 0;
  return <div
    ref={root} className="present" role="dialog" aria-modal="true" aria-label="Presentation" tabIndex={-1} data-idle={cursorHidden} data-laser={holding || undefined} data-pan-ready={panReady || undefined} data-panning={panning || undefined}
    style={{ '--laser-cursor': laserCursor(theme) } as React.CSSProperties}
    onPointerDown={holdLaser} onPointerUp={dropLaser} onPointerCancel={dropLaser} onLostPointerCapture={dropLaser}
  >
    <div className="present__paper" style={{ background: current?.paper }} />
    {/* The zoom magnifies the pages only: the frame and the pager stay as they are. */}
    <div className="present__stage" data-zoomed={zoomed || undefined} data-motion={motion} data-cut={shown?.cut || undefined} style={zoomed ? { transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})` } : undefined}>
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
        <button type="button" className="present__export" aria-haspopup="dialog" onClick={() => setExporting({ id: sceneId, name: sceneName, stepIds: deck?.steps.map((item) => item.id) ?? [] })}>
          <Download className="i" aria-hidden="true" />Export…
        </button>
        <button type="button" className="present__exit" onClick={() => exit()}>
          <X className="i" aria-hidden="true" />Exit<kbd>Esc</kbd>
        </button>
      </div>
    </div>
    <div className="present__aside">
      {/* A refusal of the presenter window's is told there, not to the audience. */}
      {problem && !problem.remote ? <p className="present__notice" role="alert">{problem.text}
        <button type="button" className="icon-btn" aria-label="Dismiss notice" onClick={() => setProblem(undefined)}>×</button>
      </p> : presenter.error && <p className="present__notice" role="alert">{presenter.error}</p>}
      {!presenter.active && snapshot.current && <section hidden={!rehearsing} ref={rehearsal} className="present__rehearsal" aria-label="Rehearsal notes" tabIndex={rehearsing ? 0 : -1} aria-keyshortcuts="N">
        <PresentNotes heading={<>Rehearsal notes <kbd>N</kbd></>} scene={sceneName} step={snapshot.current} save={saveNotes} />
      </section>}
    </div>
    <p className="visually-hidden" role="status">{entered && `Scene: ${entered}`}</p>
    {/* The foot: the pager in the middle and, at the ends of the scene, the way to the scenes beside it. What does not fit beside them is left out. */}
    <div className="present__foot">
      <div className="present__side present__side--start">
        {previousName !== undefined && <SceneButton direction="previous" name={previousName} className="present__scene" onClick={control('previous')} />}
        <p className="present__title">{step?.document.title}</p>
      </div>
      {stepCount > 0 && <div className="indicator" data-many={stepCount > MANY_TICKS || undefined}>
        <button type="button" className="indicator__btn" aria-label="First step" title="First step (Home)" disabled={index === 0} onClick={control('first')}><ChevronFirst className="i" aria-hidden="true" /></button>
        <button type="button" className="indicator__btn" aria-label="Previous step" title="Previous step (←)" disabled={index === 0} onClick={control('previous')}><ChevronLeft className="i" aria-hidden="true" /></button>
        <span className="indicator__where" role="status" aria-label={`Step ${index + 1} of ${stepCount}`}>
          {stepCount <= MAX_TICKS && <span className="indicator__ticks" aria-hidden="true">{deck!.steps.map((item, position) => <i key={item.id} className={position === index ? 'on' : undefined} />)}</span>}
          <span aria-hidden="true">{pad(index + 1)} / {pad(stepCount)}</span>
        </span>
        <button type="button" className="indicator__btn" aria-label="Next step" title="Next step (→)" disabled={index === stepCount - 1} onClick={control('next')}><ChevronRight className="i" aria-hidden="true" /></button>
        <button type="button" className="indicator__btn" aria-label="Last step" title="Last step (End)" disabled={index === stepCount - 1} onClick={control('last')}><ChevronLast className="i" aria-hidden="true" /></button>
      </div>}
      <div className="present__side present__side--end">
        {nextName !== undefined && <SceneButton direction="next" name={nextName} className="present__scene" onClick={control('next')} />}
        <p className="present__hint" aria-hidden="true" title="Pinch or use Ctrl/Cmd + wheel to zoom. Pan with two fingers, the wheel or Space + drag.">← → steps · hold: laser · + − zoom{!presenter.active && ' · N rehearsal notes'}{zoomed && zoom !== home.current ? ` · ${Math.round(zoom.scale * 100)}%, 0 resets` : ''}</p>
      </div>
    </div>
    {exporting && <ExportDialog api={api} projectId={projectId} scene={exporting}
      prepare={() => saveScene(store, projectId, scenes.find((item) => item.id === exporting.id) ?? exporting, 'export')}
      overPresent onClose={() => { setExporting(undefined); setTimeout(() => root.current?.focus()); }} />}
  </div>;
}

const frameOf = (page: Page, viewport: Viewport) => anchorRect(page.anchor, presentationFrame(page.content, viewport));
