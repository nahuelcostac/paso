import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { connectAudience, connectPresenter, presenterHash, presenterSession, type LaserPaths, type PresenterPointer, type PresenterSnapshot } from './presenter-channel';

it('syncs two windows with the audience as the single source of the current step', async () => {
  const id = randomUUID();
  expect(presenterSession(presenterHash(id))).toBe(id);
  expect(presenterSession('#/project/canvas/scene/step')).toBeUndefined();
  let number = 1;
  const image = new Blob(['<svg/>'], { type: 'image/svg+xml' });
  const snapshot = (): PresenterSnapshot => ({
    scene: 'Example', theme: 'dark', startedAt: 1,
    current: { number, count: 2, notes: number === 1 ? 'First\nline' : 'Second' },
    next: number === 1 ? { picture: { key: 'next', image, paper: '#fff' }, title: 'The result' } : undefined,
  });
  const update = vi.fn<(state: PresenterSnapshot) => void>();
  const point = vi.fn<(value: PresenterPointer) => void>();
  const drawLaser = vi.fn<(paths: LaserPaths) => void>();
  const ended = vi.fn();
  const detached = vi.fn();
  const audience = connectAudience(id, snapshot, (move) => {
    if (move === 'previous') number = 1;
    audience.publish();
  }, detached);
  const first: LaserPaths = [[1, 'M12,30 Q15,40 20,45 T24,50 Z']];
  const second: LaserPaths = [...first, [2, 'M46,81 Q41,62 40,56 T35,51 Z']];
  audience.point({ x: 0.25, y: 0.5, laser: false });
  audience.drawLaser(first);
  const presenter = connectPresenter(id, { update, end: ended, point, drawLaser });
  const other = connectPresenter(randomUUID(), {
    update: vi.fn(() => { throw new Error('Unrelated window received notes'); }),
    end: vi.fn(), point: vi.fn(), drawLaser: vi.fn(),
  });
  try {
    await vi.waitFor(() => expect(update).toHaveBeenLastCalledWith(snapshot()));
    expect(await update.mock.lastCall?.[0].next?.picture?.image.text()).toBe('<svg/>');
    await vi.waitFor(() => expect(point).toHaveBeenLastCalledWith({ x: 0.25, y: 0.5, laser: false }));
    audience.point({ x: 0.75, y: 0.25, laser: true });
    await vi.waitFor(() => expect(point).toHaveBeenLastCalledWith({ x: 0.75, y: 0.25, laser: true }));
    audience.point(null);
    await vi.waitFor(() => expect(point).toHaveBeenLastCalledWith(null));
    expect(drawLaser).toHaveBeenLastCalledWith(first);
    audience.drawLaser(second);
    await vi.waitFor(() => expect(drawLaser).toHaveBeenLastCalledWith(second));
    audience.drawLaser([]);
    await vi.waitFor(() => expect(drawLaser).toHaveBeenLastCalledWith([]));
    expect(update).toHaveBeenCalledOnce();
    number = 2;
    audience.publish();
    await vi.waitFor(() => expect(update).toHaveBeenLastCalledWith(snapshot()));
    presenter.move('previous');
    await vi.waitFor(() => expect(update.mock.lastCall?.[0].current?.number).toBe(1));
    presenter.detach();
    await vi.waitFor(() => expect(detached).toHaveBeenCalledOnce());
    audience.close();
    await vi.waitFor(() => expect(ended).toHaveBeenCalledOnce());
  } finally {
    presenter.close();
    other.close();
  }
});
