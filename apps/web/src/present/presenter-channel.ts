import type { Theme } from '../editor/thumbnails';
import type { Rect, Viewport, Zoom } from './framing';
import type { PresentAction } from './navigation';

export type StepMove = Exclude<PresentAction, 'exit'>;
/** Pointer position as a fraction of the audience viewport. */
export type PresenterPointer = { x: number; y: number; laser: boolean } | null;
/** Each stroke's SVG outline, in audience viewport pixels, as drawn in Present. */
export type LaserPaths = ReadonlyArray<readonly [stroke: number, outline: string]>;
export type PresenterPicture = { key: string; image: Blob; paper: string };
export type AudiencePreview = {
  viewport: Viewport;
  zoom: Zoom;
  motion: 'none' | 'zoom' | 'camera';
  picture?: PresenterPicture & { rect: Rect };
  failed?: boolean;
};
export type PresenterSnapshot = {
  scene: string;
  theme: Theme;
  startedAt: number;
  current?: { number: number; count: number; title?: string; notes?: string };
  audience?: AudiencePreview;
  next?: { title?: string; picture?: PresenterPicture; failed?: boolean };
};

const SESSION = /^#presenter=([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/;
export const presenterSession = (hash: string) => SESSION.exec(hash)?.[1];
export const presenterHash = (id: string) => `#presenter=${id}`;
const port = (id: string) => new BroadcastChannel(`paso-presenter/${id}`);

/** Present owns the current step. The presenter sends the same navigation actions as the audience controls. */
export function connectAudience(id: string, snapshot: () => PresenterSnapshot, move: (action: StepMove) => void, detached: () => void) {
  const channel = port(id);
  const publish = () => channel.postMessage({ type: 'state', snapshot: snapshot() });
  let pointer: PresenterPointer = null;
  let laser: LaserPaths = [];
  const point = (next: PresenterPointer) => {
    pointer = next;
    channel.postMessage({ type: 'pointer', pointer });
  };
  const drawLaser = (paths: LaserPaths) => {
    laser = paths;
    channel.postMessage({ type: 'laser', paths });
  };
  channel.onmessage = ({ data }) => {
    if (data?.type === 'ready') { publish(); point(pointer); drawLaser(laser); }
    if (data?.type === 'detach') detached();
    if (data?.type === 'move' && (data.action === 'next' || data.action === 'previous' || data.action === 'first' || data.action === 'last')) move(data.action);
  };
  return {
    publish,
    point,
    drawLaser,
    close() { channel.postMessage({ type: 'end' }); channel.close(); },
  };
}

export function connectPresenter(id: string, receive: {
  update: (snapshot: PresenterSnapshot) => void;
  end: () => void;
  point: (pointer: PresenterPointer) => void;
  drawLaser: (paths: LaserPaths) => void;
}) {
  const channel = port(id);
  channel.onmessage = ({ data }) => {
    if (data?.type === 'state') receive.update(data.snapshot);
    if (data?.type === 'pointer') receive.point(data.pointer);
    if (data?.type === 'laser') receive.drawLaser(data.paths);
    if (data?.type === 'end') receive.end();
  };
  channel.postMessage({ type: 'ready' });
  return {
    move(action: StepMove) { channel.postMessage({ type: 'move', action }); },
    detach() { channel.postMessage({ type: 'detach' }); },
    close() { channel.close(); },
  };
}
