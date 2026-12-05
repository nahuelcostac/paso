// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LASER_FADE_MS, laserCursor } from '../../web/src/present/laser-trail';
import { mountLaser } from './laser';

/** A pointer event: jsdom has no PointerEvent, so a mouse event with the pointer's fields. */
function press(target: Element, type: string, x: number, y: number, extra: { button?: number; isPrimary?: boolean; pointerId?: number } = {}) {
  const event = new MouseEvent(type, { bubbles: true, button: extra.button ?? 0, clientX: x, clientY: y });
  Object.defineProperties(event, { pointerId: { value: extra.pointerId ?? 1 }, isPrimary: { value: extra.isPrimary ?? true } });
  target.dispatchEvent(event);
}

afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

describe("the player's laser", () => {
  it('draws a red trail while the pointer is held, and it fades after the release, as in Present', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    const surface = document.createElement('div');
    document.body.append(surface);
    const laser = mountLaser(surface, () => 'dark');
    expect(surface.style.getPropertyValue('--laser-cursor')).toBe(laserCursor('dark'));
    const svg = surface.querySelector('svg.laser')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');

    press(surface, 'pointerdown', 10, 10);
    for (let x = 20; x <= 200; x += 20) { await vi.advanceTimersByTimeAsync(16); press(surface, 'pointermove', x, 10 + x / 4); }
    await vi.advanceTimersByTimeAsync(16);
    const path = svg.querySelector('path')!;
    expect(path.getAttribute('fill')).toBe('red');
    expect(path.getAttribute('d')).toMatch(/^M/);
    press(surface, 'pointerup', 200, 60);
    expect(laser.drawing).toBe(1);
    await vi.advanceTimersByTimeAsync(LASER_FADE_MS + 100);
    expect(laser.drawing).toBe(0);
    expect(svg.querySelector('path')).toBeNull();
  });

  it('leaves a press on a button to the button, and a second finger alone', () => {
    const surface = document.createElement('div');
    const button = document.createElement('button');
    surface.append(button);
    document.body.append(surface);
    const laser = mountLaser(surface, () => 'light');
    press(button, 'pointerdown', 5, 5);
    press(surface, 'pointerdown', 5, 5, { isPrimary: false, pointerId: 2 });
    press(surface, 'pointerdown', 5, 5, { button: 2 });
    expect(laser.drawing).toBe(0);
  });
});
