import { resolveStepCamera, type Step } from '@paso/shared';
import type { ApiClient } from '../lib/api';
import type { Bounds } from '../editor/thumbnail-bounds';
import type { Theme } from '../editor/thumbnails';
import { cameraZoom, NO_ZOOM, presentationFrame, type Viewport } from '../present/framing';
import { drawStep, loadDeck, type Deck } from '../present/pages';
import { buildPdf, compressRgb, rgbOf, type PdfPage } from './pdf';
import { buildPptx, type PptxSlide } from './pptx';

export type ExportFormat = 'pptx' | 'pdf';
export const EXPORT_FORMATS: Record<ExportFormat, { extension: string; mimeType: string }> = {
  pptx: { extension: 'pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
  pdf: { extension: 'pdf', mimeType: 'application/pdf' },
};

/**
 * The screen a slide stands for: 16:10, framed as Present frames a screen this size. Each slide is drawn at twice
 * this, 3200 × 2000 pixels, sharp on a 4K projector and on a retina laptop.
 */
export const SLIDE_VIEW: Viewport = { width: 1600, height: 1000 };
export const SLIDE_PIXELS: Viewport = { width: SLIDE_VIEW.width * 2, height: SLIDE_VIEW.height * 2 };

/** A rectangle of the drawing, in canvas units. */
export type Region = { x: number; y: number; width: number; height: number };

/**
 * The part of the drawing a slide shows: what Present shows on a 16:10 screen for that step. The scene's one framing
 * (the union of all its steps), zoomed to the step's camera, or to the camera it keeps from the step before.
 */
export function slideRegion(deck: Pick<Deck, 'content'> & { steps: ReadonlyArray<{ document: Pick<Step, 'camera'> }> }, index: number, viewport: Viewport = SLIDE_VIEW): Region {
  const frame = presentationFrame(deck.content, viewport);
  const camera = resolveStepCamera(deck.steps.map((step) => step.document), index)?.camera;
  const zoom = camera ? cameraZoom(camera, frame, viewport) : NO_ZOOM;
  // Present puts a world point at (x * frame.scale + frame.offsetX) * zoom.scale + zoom.x on screen.
  const scale = frame.scale * zoom.scale;
  return {
    x: (-zoom.x / zoom.scale - frame.offsetX) / frame.scale,
    y: (-zoom.y / zoom.scale - frame.offsetY) / frame.scale,
    width: viewport.width / scale,
    height: viewport.height / scale,
  };
}

/**
 * Points the step's SVG at the slide's region and gives it the slide's size in pixels, so the browser draws it once,
 * sharp, at the size it is shown. As in Present, the whole SVG maps onto the deck's anchor.
 */
export function frameSvg(svg: SVGSVGElement, anchor: Bounds, region: Region, pixels: Viewport) {
  const box = (svg.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
  const [boxX, boxY, boxWidth, boxHeight] = box.length === 4 && box.every(Number.isFinite) ? box : [0, 0, anchor[2] - anchor[0], anchor[3] - anchor[1]];
  const sx = boxWidth / (anchor[2] - anchor[0]), sy = boxHeight / (anchor[3] - anchor[1]);
  svg.setAttribute('viewBox', [boxX + (region.x - anchor[0]) * sx, boxY + (region.y - anchor[1]) * sy, region.width * sx, region.height * sy].join(' '));
  svg.setAttribute('width', String(pixels.width));
  svg.setAttribute('height', String(pixels.height));
  svg.setAttribute('preserveAspectRatio', 'none');
}

type Rgba = [number, number, number, number];

/** A CSS colour as 0–255 channels and 0–1 alpha: hex, rgb() and rgba(), and `transparent`. Undefined otherwise. */
export function parseColor(css: string): Rgba | undefined {
  const value = css.trim().toLowerCase();
  if (value === 'transparent') return [0, 0, 0, 0];
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(value)?.[1];
  if (hex) {
    const digits = hex.length <= 4 ? [...hex].map((digit) => digit + digit) : hex.match(/../g)!;
    const [r, g, b, a = 'ff'] = digits;
    return [parseInt(r, 16), parseInt(g, 16), parseInt(b, 16), parseInt(a, 16) / 255];
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(value);
  if (rgb) {
    const alpha = rgb[4] === undefined ? 1 : rgb[4].endsWith('%') ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4]);
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), Math.min(1, Math.max(0, alpha))];
  }
  return undefined;
}

/** What `invert(93%) hue-rotate(180deg)`, the dark theme's filter (`--thumb-filter`), does to an sRGB colour. */
export function darkFilter([r, g, b]: [number, number, number]): [number, number, number] {
  const [ir, ig, ib] = [r, g, b].map((channel) => 0.93 - 0.86 * (channel / 255));
  // The Filter Effects spec's hue-rotate matrix, at 180°.
  const out = [
    -0.574 * ir + 1.43 * ig + 0.144 * ib,
    0.426 * ir + 0.43 * ig + 0.144 * ib,
    0.426 * ir + 1.43 * ig - 0.856 * ib,
  ];
  return out.map((channel) => Math.round(Math.min(1, Math.max(0, channel)) * 255)) as [number, number, number];
}

/**
 * The step's canvas colour as the slide's paper. In the dark theme it goes through the filter its drawing goes
 * through, as in Present, so white comes out as the dark paper. A see-through colour sits on white first.
 */
export function paperColor(css: string, theme: Theme, normalize: (css: string) => string = (value) => value): string {
  const [r, g, b, a] = parseColor(css) ?? parseColor(normalize(css)) ?? [255, 255, 255, 1];
  const flat = [r, g, b].map((channel) => Math.round(channel * a + 255 * (1 - a))) as [number, number, number];
  const [fr, fg, fb] = theme === 'dark' ? darkFilter(flat) : flat;
  return `#${[fr, fg, fb].map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

/** The speaker notes of a step's slide: its name, then any notes it has. */
export function stepNotes(step: Pick<Step, 'title' | 'speakerNotes'>, index: number) {
  const title = step.title?.trim() || `Step ${index + 1}`;
  const notes = step.speakerNotes?.trim();
  return notes ? `${title}\n\n${notes}` : title;
}

/** A file name from the scene's name, safe on macOS, Windows and Linux. */
export function exportFileName(sceneName: string, format: ExportFormat) {
  const base = sceneName
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.-]+|[\s.]+$/g, '')
    .slice(0, 120)
    .trim();
  const reserved = /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(base);
  return `${base && !reserved ? base : 'Scene'}.${EXPORT_FORMATS[format].extension}`;
}

/** The browser's own reading of a colour name, through a canvas. */
function browserColor(css: string) {
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return css;
  context.fillStyle = '#ffffff';
  context.fillStyle = css;
  return String(context.fillStyle);
}

/** Paints the paper, then the step's SVG over it, at the slide's size. */
async function rasterize(svg: SVGSVGElement, paper: string, pixels: Viewport) {
  const url = URL.createObjectURL(new Blob([svg.outerHTML], { type: 'image/svg+xml' }));
  try {
    const image = new Image(pixels.width, pixels.height);
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = pixels.width;
    canvas.height = pixels.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error("This browser can't draw the slides.");
    context.fillStyle = paper;
    context.fillRect(0, 0, pixels.width, pixels.height);
    context.drawImage(image, 0, 0, pixels.width, pixels.height);
    return { canvas, context };
  } finally { URL.revokeObjectURL(url); }
}

const png = (canvas: HTMLCanvasElement) => new Promise<Uint8Array>((resolve, reject) => canvas.toBlob((blob) => {
  if (!blob) { reject(new Error("Couldn't encode a slide.")); return; }
  blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer)), reject);
}, 'image/png'));

export type ExportProgress = { done: number; total: number };

/**
 * The scene as a presentation file: one slide or page per step, in the scene's order, each framed as Present frames
 * it on a 16:10 screen and drawn in the chosen theme. Reads the steps from the service, so save them first.
 */
export async function exportScene({ api, projectId, sceneId, sceneName, format, theme, signal, onProgress }: {
  api: ApiClient; projectId: string; sceneId: string; sceneName: string; format: ExportFormat; theme: Theme;
  signal?: AbortSignal; onProgress?: (progress: ExportProgress) => void;
}): Promise<{ bytes: Uint8Array; fileName: string; mimeType: string }> {
  const deck = await loadDeck(api, projectId, sceneId);
  const total = deck.steps.length;
  if (total === 0) throw new Error('This scene has no steps to export.');
  const pages: PdfPage[] = [];
  const slides: PptxSlide[] = [];
  for (const [index, step] of deck.steps.entries()) {
    signal?.throwIfAborted();
    onProgress?.({ done: index, total });
    const { svg, paper } = await drawStep(api, projectId, deck, step, theme);
    frameSvg(svg, deck.anchor, slideRegion(deck, index), SLIDE_PIXELS);
    const { canvas, context } = await rasterize(svg, paperColor(paper, theme, browserColor), SLIDE_PIXELS);
    if (format === 'pdf') {
      const pixels = context.getImageData(0, 0, SLIDE_PIXELS.width, SLIDE_PIXELS.height).data;
      pages.push({ ...SLIDE_PIXELS, picture: compressRgb(rgbOf(pixels), SLIDE_PIXELS.width, SLIDE_PIXELS.height), title: step.document.title?.trim() || `Step ${index + 1}` });
    } else slides.push({ png: await png(canvas), notes: stepNotes(step.document, index) });
    // Let the slide's pixels go now, not when the whole scene is done.
    canvas.width = canvas.height = 0;
    // Give the page a frame to show the progress.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  signal?.throwIfAborted();
  onProgress?.({ done: total, total });
  const bytes = format === 'pdf' ? buildPdf({ title: sceneName, pages }) : buildPptx({ title: sceneName, slides });
  return { bytes, fileName: exportFileName(sceneName, format), mimeType: EXPORT_FORMATS[format].mimeType };
}
