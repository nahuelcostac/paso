import { useEffect, type RefObject } from 'react';
import { isPresentControl } from './use-camera-gestures';
import type { PresenterPointer } from './presenter-channel';

/** Send at most one position per frame while the presenter window is open. */
export function usePresenterPointer(root: RefObject<HTMLDivElement | null>, enabled: boolean, idle: boolean, publish: (pointer: PresenterPointer) => void) {
  useEffect(() => {
    const surface = root.current;
    if (!enabled || !surface) return;
    let position: { x: number; y: number } | null = null;
    let frame = 0;
    let visible = false;
    const clear = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      position = null;
      if (visible) { visible = false; publish(null); }
    };
    const track = (event: PointerEvent) => {
      if (event.isPrimary === false) return;
      const x = event.clientX / window.innerWidth;
      const y = event.clientY / window.innerHeight;
      if (isPresentControl(event.target) || x < 0 || x >= 1 || y < 0 || y >= 1) { clear(); return; }
      position = { x, y };
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        if (position) {
          visible = true;
          publish({ ...position, laser: surface.dataset.laser === 'true' });
        }
      });
    };
    surface.addEventListener('pointermove', track);
    surface.addEventListener('pointerdown', track);
    surface.addEventListener('pointerup', track);
    surface.addEventListener('pointerleave', clear);
    surface.addEventListener('pointercancel', clear);
    window.addEventListener('blur', clear);
    window.addEventListener('resize', clear);
    return () => {
      surface.removeEventListener('pointermove', track);
      surface.removeEventListener('pointerdown', track);
      surface.removeEventListener('pointerup', track);
      surface.removeEventListener('pointerleave', clear);
      surface.removeEventListener('pointercancel', clear);
      window.removeEventListener('blur', clear);
      window.removeEventListener('resize', clear);
      clear();
    };
  }, [root, enabled, publish]);
  useEffect(() => { if (enabled && idle) publish(null); }, [enabled, idle, publish]);
}
