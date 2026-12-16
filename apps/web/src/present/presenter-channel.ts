import { MAX_SPEAKER_NOTES_LENGTH } from '@paso/shared';
import type { Theme } from '../editor/thumbnails';
import type { Rect, Viewport, Zoom } from './framing';
import type { PresentAction } from './navigation';

export type StepMove = Exclude<PresentAction, 'exit'>;
/** A move from either window. `held` is a key held down: it never leaves the scene. */
export type MoveTo = (action: StepMove, held: boolean) => void;
/** A draft belongs to the step it started on, even if the presentation has moved past it, or on to another scene. */
export type NotesEdit = { sceneId: string; stepId: string; before: string; notes: string };
export type SaveNotes = (edit: NotesEdit) => Promise<string | undefined>;
/** Pointer position as a fraction of the audience viewport. */
export type PresenterPointer = { x: number; y: number } | null;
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
  current?: { sceneId: string; id: string; number: number; count: number; title?: string; notes?: string };
  audience?: AudiencePreview;
  /** What follows. `scene` is the name of the next scene when the step belongs to it. */
  next?: { scene?: string; title?: string; picture?: PresenterPicture; failed?: boolean };
  /** At an end of the scene, the name of the scene past it. */
  scenes?: { previous?: string; next?: string };
  /** Why the presentation could not go on to another scene. */
  problem?: string;
};

const SESSION = /^#presenter=([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/;
export const presenterSession = (hash: string) => SESSION.exec(hash)?.[1];
export const presenterHash = (id: string) => `#presenter=${id}`;
const port = (id: string) => new BroadcastChannel(`paso-presenter/${id}`);

/** Present owns the current step. The presenter sends the same navigation actions as the audience controls. */
export function connectAudience(id: string, snapshot: () => PresenterSnapshot, move: MoveTo, detached: () => void, saveNotes: SaveNotes) {
  const channel = port(id);
  let closed = false;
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
    if (data?.type === 'move' && (data.action === 'next' || data.action === 'previous' || data.action === 'first' || data.action === 'last')) move(data.action, data.held === true);
    if (data?.type === 'save-notes' && typeof data.request === 'string') {
      const { request, edit } = data;
      const reply = (error?: string) => { if (!closed) channel.postMessage({ type: 'notes-result', request, error }); };
      if (typeof edit?.sceneId !== 'string' || typeof edit.stepId !== 'string' || typeof edit.before !== 'string' || typeof edit.notes !== 'string' || edit.notes.length > MAX_SPEAKER_NOTES_LENGTH) {
        reply("Couldn't save the notes. Check the 20,000 character limit.");
      } else void saveNotes(edit).then(reply, () => reply("Couldn't save the notes. Try again."));
    }
  };
  return {
    publish,
    point,
    drawLaser,
    close() { closed = true; channel.postMessage({ type: 'end' }); channel.close(); },
  };
}

export function connectPresenter(id: string, receive: {
  update: (snapshot: PresenterSnapshot) => void;
  end: () => void;
  point: (pointer: PresenterPointer) => void;
  drawLaser: (paths: LaserPaths) => void;
}) {
  const channel = port(id);
  const pending = new Map<string, (error?: string) => void>();
  channel.onmessage = ({ data }) => {
    if (data?.type === 'state') receive.update(data.snapshot);
    if (data?.type === 'pointer') receive.point(data.pointer);
    if (data?.type === 'laser') receive.drawLaser(data.paths);
    if (data?.type === 'notes-result') {
      pending.get(data.request)?.(data.error);
      pending.delete(data.request);
    }
    if (data?.type === 'end') receive.end();
  };
  channel.postMessage({ type: 'ready' });
  return {
    move(action: StepMove, held = false) { channel.postMessage({ type: 'move', action, held }); },
    saveNotes(edit: NotesEdit) {
      const request = crypto.randomUUID();
      return new Promise<string | undefined>((resolve) => {
        const timer = setTimeout(() => {
          pending.delete(request);
          resolve('No save confirmation. Check the notes and try again.');
        }, 15_000);
        pending.set(request, (error) => { clearTimeout(timer); resolve(error); });
        channel.postMessage({ type: 'save-notes', request, edit });
      });
    },
    detach() { channel.postMessage({ type: 'detach' }); },
    close() {
      for (const resolve of pending.values()) resolve('The presenter window closed.');
      pending.clear();
      channel.close();
    },
  };
}
