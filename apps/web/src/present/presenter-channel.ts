import type { Theme } from '../editor/thumbnails';
import type { Rect, Viewport, Zoom } from './framing';
import type { PresentAction } from './navigation';

export type StepMove = Exclude<PresentAction, 'exit'>;
/** Pointer position as a fraction of the audience viewport. */
export type PresenterPointer = { x: number; y: number; laser: boolean } | null;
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
  const point = (next: PresenterPointer) => {
    pointer = next;
    channel.postMessage({ type: 'pointer', pointer });
  };
  channel.onmessage = ({ data }) => {
    if (data?.type === 'ready') { publish(); point(pointer); }
    if (data?.type === 'detach') detached();
    if (data?.type === 'move' && (data.action === 'next' || data.action === 'previous' || data.action === 'first' || data.action === 'last')) move(data.action);
  };
  return {
    publish,
    point,
    close() { channel.postMessage({ type: 'end' }); channel.close(); },
  };
}

export function connectPresenter(id: string, update: (snapshot: PresenterSnapshot) => void, end: () => void, point: (pointer: PresenterPointer) => void) {
  const channel = port(id);
  channel.onmessage = ({ data }) => {
    if (data?.type === 'state') update(data.snapshot);
    if (data?.type === 'pointer') point(data.pointer);
    if (data?.type === 'end') end();
  };
  channel.postMessage({ type: 'ready' });
  return {
    move(action: StepMove) { channel.postMessage({ type: 'move', action }); },
    detach() { channel.postMessage({ type: 'detach' }); },
    close() { channel.close(); },
  };
}
