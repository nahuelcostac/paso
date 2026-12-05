import { LASER_COLOR, laserCursor, laserPath, newLaser } from '../../web/src/present/laser-trail';

type Trail = { laser: ReturnType<typeof newLaser>; path: SVGPathElement; pointerId: number; held: boolean };
const SVG = 'http://www.w3.org/2000/svg';

/**
 * Present's laser on a surface of the page: holding the pointer draws a red trail that fades after the release, with
 * the same trail, options and cursor as the app (apps/web/src/present/laser-trail.ts). A press on a button is the
 * button's. Each press is its own trail, so one still fading stays while the next one draws.
 */
export function mountLaser(surface: HTMLElement, theme: () => 'light' | 'dark') {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'laser');
  svg.setAttribute('aria-hidden', 'true');
  surface.append(svg);
  const trails: Trail[] = [];
  let frame = 0;

  const showCursor = () => surface.style.setProperty('--laser-cursor', laserCursor(theme()));
  showCursor();

  function draw() {
    frame = 0;
    for (const trail of [...trails]) {
      const outline = laserPath(trail.laser.getStrokeOutline());
      trail.path.setAttribute('d', outline);
      if (!outline && !trail.held) { trail.path.remove(); trails.splice(trails.indexOf(trail), 1); }
    }
    // Keep going while something is still on screen.
    if (trails.length) frame = requestAnimationFrame(draw);
  }
  const wake = () => { if (!frame) frame = requestAnimationFrame(draw); };
  const point = (event: PointerEvent): [number, number, number] => {
    const box = surface.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top, performance.now()];
  };

  surface.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !event.isPrimary || (event.target instanceof Element && event.target.closest('button, a'))) return;
    const laser = newLaser();
    laser.addPoint(point(event));
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('fill', LASER_COLOR);
    svg.append(path);
    trails.push({ laser, path, pointerId: event.pointerId, held: true });
    try { surface.setPointerCapture(event.pointerId); } catch { /* it still follows the pointer over the surface */ }
    wake();
  });
  surface.addEventListener('pointermove', (event) => {
    for (const trail of trails) if (trail.held && trail.pointerId === event.pointerId) { trail.laser.addPoint(point(event)); wake(); }
  });
  const release = (event: PointerEvent) => {
    for (const trail of trails) {
      if (!trail.held || trail.pointerId !== event.pointerId) continue;
      trail.held = false;
      trail.laser.close();
      trail.laser.options.keepHead = false;
      wake();
    }
  };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) surface.addEventListener(type, release);

  return { showCursor, get drawing() { return trails.length; } };
}
