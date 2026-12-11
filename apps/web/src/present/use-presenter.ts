import { useCallback, useEffect, useRef, useState } from 'react';
import { nativePresenter } from '../lib/desktop';
import { connectAudience, presenterHash, type PresenterPointer, type PresenterSnapshot, type SaveNotes, type StepMove } from './presenter-channel';

type Connection = {
  id: string;
  channel: ReturnType<typeof connectAudience>;
  laserPaths: Map<number, string>;
  laserFrame?: number;
  show: () => Promise<boolean>;
  close: () => void;
};

export function usePresenter(snapshot: PresenterSnapshot, move: (action: StepMove) => void, saveNotes: SaveNotes) {
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string>();
  const connection = useRef<Connection>(undefined);
  const latest = useRef({ snapshot, move, saveNotes });
  latest.current = { snapshot, move, saveNotes };

  const disconnect = useCallback(() => {
    const current = connection.current;
    connection.current = undefined;
    if (current?.laserFrame) cancelAnimationFrame(current.laserFrame);
    current?.channel.close();
    current?.close();
  }, []);
  useEffect(() => {
    window.addEventListener('pagehide', disconnect);
    return () => { window.removeEventListener('pagehide', disconnect); disconnect(); };
  }, [disconnect]);
  useEffect(() => { connection.current?.channel.publish(); }, [snapshot]);

  const open = async () => {
    setError(undefined);
    if (!connection.current) {
      try {
        const id = crypto.randomUUID();
        const desktop = nativePresenter();
        let popup: Window | null = null;
        const closed = () => {
          if (connection.current?.id !== id) return;
          disconnect();
          setActive(false);
        };
        const channel = connectAudience(id, () => latest.current.snapshot, (action) => latest.current.move(action), closed, (edit) => latest.current.saveNotes(edit));
        const stopWatching = desktop?.onClose((closedId) => { if (closedId === id) closed(); });
        connection.current = {
          id,
          channel,
          laserPaths: new Map(),
          show: async () => {
            if (desktop) return desktop.open(id);
            if (!popup || popup.closed) {
              const url = new URL(window.location.href);
              url.hash = presenterHash(id);
              popup = window.open(url.href, `paso-presenter-${id}`, 'popup,width=1000,height=740');
              return Boolean(popup);
            }
            popup.focus();
            return true;
          },
          close: () => {
            stopWatching?.();
            if (desktop) void desktop.close(id).catch(() => {});
            else popup?.close();
          },
        };
        setActive(true);
      } catch {
        setError("Couldn't start presenter view.");
        return;
      }
    }
    const current = connection.current;
    try { if (await current.show()) return; } catch { /* The desktop window or browser popup could not open. */ }
    if (connection.current !== current) return;
    disconnect();
    setActive(false);
    setError('Couldn’t open presenter view. Allow pop-up windows if you’re using a browser.');
  };
  // During the click that opens a popup, the browser may leave fullscreen. Keep the audience in Present.
  const isOpen = useCallback(() => Boolean(connection.current), []);
  const point = useCallback((pointer: PresenterPointer) => connection.current?.channel.point(pointer), []);
  const trace = useCallback((stroke: number, outline: string) => {
    const current = connection.current;
    if (!current || (current.laserPaths.get(stroke) ?? '') === outline) return;
    if (outline) current.laserPaths.set(stroke, outline);
    else current.laserPaths.delete(stroke);
    // Send all outlines together after the audience has drawn this frame.
    if (!current.laserFrame) current.laserFrame = requestAnimationFrame(() => {
      current.laserFrame = undefined;
      current.channel.drawLaser([...current.laserPaths]);
    });
  }, []);
  return { active, isOpen, error, open, point, trace };
}
