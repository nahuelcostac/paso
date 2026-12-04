import type { StepCamera } from '@paso/shared';
import { anchorRect, cameraZoom, NO_ZOOM, presentationFrame, type Rect, type Viewport, type Zoom } from '../../web/src/present/framing';

type Bounds = [number, number, number, number];

/** One step of a demo scene, as `scripts/render-demo.mjs` wrote it next to its drawings. */
export type DemoStep = {
  id: string;
  title: string;
  /** The step's canvas colour. */
  paper: string;
  /** What Present shows on this step: its own camera, the one it keeps from the step before, or null for the whole scene. */
  camera: StepCamera | null;
  /** The step keeps the previous step's camera, so arriving on it from that camera does not move the view. */
  keepsPrevious: boolean;
  /** The words on the drawing, top to bottom, for screen readers. */
  text: string;
};

/** A demo scene: its steps, and the framing they share, the union of all their drawings. */
export type DemoDeck = { name: string; source: string; content: Bounds | null; anchor: Bounds; steps: DemoStep[] };

/**
 * The screen the player stands for: the 16:10 view the export frames each slide in (`SLIDE_VIEW` in
 * apps/web/src/export/slides.ts), scaled to the width of the page. In full screen the player uses the real screen,
 * as Present does.
 */
export const PLAYER_VIEW: Viewport = { width: 1600, height: 1000 };

/**
 * Where a step's drawing goes and how the stage is zoomed, in a view of this size: Present's own calculation
 * (`present/framing.ts`). Every step of a scene shares one frame, so what stays still between steps stays still on
 * screen, and a step with a camera zooms to it.
 */
export function placeStep(deck: Pick<DemoDeck, 'content' | 'anchor' | 'steps'>, index: number, viewport: Viewport): { rect: Rect; zoom: Zoom } {
  const frame = presentationFrame(deck.content, viewport);
  const camera = deck.steps[index]?.camera;
  return { rect: anchorRect(deck.anchor, frame), zoom: camera ? cameraZoom(camera, frame, viewport) : NO_ZOOM };
}

/**
 * How the view moves on reaching step `to` from step `from`, as in Present: the first view starts in place, a step that
 * keeps the camera it was reached from does not move, and any other change of camera glides.
 */
export function cameraMotion(deck: Pick<DemoDeck, 'steps'>, from: number | undefined, to: number): 'none' | 'camera' {
  if (from === undefined || from === to) return 'none';
  const before = JSON.stringify(deck.steps[from]?.camera ?? null);
  const after = JSON.stringify(deck.steps[to]?.camera ?? null);
  return before === after ? 'none' : 'camera';
}

/** The URL of a step's drawing in a theme. */
export const drawingUrl = (base: string, slug: string, stepId: string, theme: 'light' | 'dark') => `${base}demo/${slug}/${encodeURIComponent(stepId)}.${theme}.svg`;
