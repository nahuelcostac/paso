import { useEffect, useRef } from 'react';
import { LaserPointer } from '@excalidraw/laser-pointer';
import { LASER_COLOR, laserPath, newLaser } from './laser-trail';

export { LASER_FADE_MS, laserCursor } from './laser-trail';

/**
 * The laser of one press, from `start`: it draws while the pointer is held and, once released (`held` false), fades
 * away like the Canvas's. Each press gets its own, so one still fading stays while a new one starts.
 */
export function Laser({ start, held = true, onTrace }: {
  start?: { x: number; y: number }; held?: boolean; onTrace?: (outline: string) => void;
}) {
  const path = useRef<SVGPathElement>(null);
  const trail = useRef<LaserPointer>(undefined);
  const frame = useRef(0);
  const trace = useRef(onTrace);
  trace.current = onTrace;
  const draw = useRef(() => {});
  draw.current = () => {
    const outline = trail.current ? laserPath(trail.current.getStrokeOutline()) : '';
    path.current?.setAttribute('d', outline);
    trace.current?.(outline);
    // Keep going while something is still on screen.
    frame.current = outline || held ? requestAnimationFrame(() => draw.current()) : 0;
  };
  const wake = () => { if (!frame.current) frame.current = requestAnimationFrame(() => draw.current()); };

  useEffect(() => {
    const laser = newLaser();
    trail.current = laser;
    if (start) laser.addPoint([start.x, start.y, performance.now()]);
    wake();
    return () => { cancelAnimationFrame(frame.current); frame.current = 0; trace.current?.(''); };
    // The start is where this press began: read once.
  }, []);
  useEffect(() => {
    const laser = trail.current;
    if (!laser) return;
    if (!held) {
      laser.close();
      laser.options.keepHead = false;
      wake();
      return;
    }
    const move = (event: PointerEvent) => { laser.addPoint([event.clientX, event.clientY, performance.now()]); wake(); };
    window.addEventListener('pointermove', move);
    return () => window.removeEventListener('pointermove', move);
  }, [held]);

  return <svg className="laser" aria-hidden="true"><path ref={path} fill={LASER_COLOR} /></svg>;
}
