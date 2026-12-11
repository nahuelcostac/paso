import type { Theme } from '../editor/thumbnails';
import type { PresentAction } from './navigation';

export type StepMove = Exclude<PresentAction, 'exit'>;
export type PresenterSnapshot = {
  scene: string;
  theme: Theme;
  startedAt: number;
  current?: { number: number; count: number; title?: string; notes?: string };
  next?: { title?: string; image?: Blob; paper?: string; failed?: boolean };
};

const SESSION = /^#presenter=([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/;
export const presenterSession = (hash: string) => SESSION.exec(hash)?.[1];
export const presenterHash = (id: string) => `#presenter=${id}`;
const port = (id: string) => new BroadcastChannel(`paso-presenter/${id}`);

/** Present owns the current step. The presenter sends the same navigation actions as the audience controls. */
export function connectAudience(id: string, snapshot: () => PresenterSnapshot, move: (action: StepMove) => void, detached: () => void) {
  const channel = port(id);
  const publish = () => channel.postMessage({ type: 'state', snapshot: snapshot() });
  channel.onmessage = ({ data }) => {
    if (data?.type === 'ready') publish();
    if (data?.type === 'detach') detached();
    if (data?.type === 'move' && (data.action === 'next' || data.action === 'previous' || data.action === 'first' || data.action === 'last')) move(data.action);
  };
  return {
    publish,
    close() { channel.postMessage({ type: 'end' }); channel.close(); },
  };
}

export function connectPresenter(id: string, update: (snapshot: PresenterSnapshot) => void, end: () => void) {
  const channel = port(id);
  channel.onmessage = ({ data }) => {
    if (data?.type === 'state') update(data.snapshot);
    if (data?.type === 'end') end();
  };
  channel.postMessage({ type: 'ready' });
  return {
    move(action: StepMove) { channel.postMessage({ type: 'move', action }); },
    detach() { channel.postMessage({ type: 'detach' }); },
    close() { channel.close(); },
  };
}
