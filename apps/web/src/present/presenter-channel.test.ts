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
    current: { sceneId: 'scene-1', id: `step-${number}`, number, count: 2, notes: number === 1 ? 'First\nline' : 'Second' },
    next: number === 1 ? { picture: { key: 'next', image, paper: '#fff' }, title: 'The result' } : undefined,
  });
  const update = vi.fn<(state: PresenterSnapshot) => void>();
  const point = vi.fn<(value: PresenterPointer) => void>();
  const drawLaser = vi.fn<(paths: LaserPaths) => void>();
  const ended = vi.fn();
  const detached = vi.fn();
  const save = vi.fn(async () => undefined);
  const moves: Array<[string, boolean]> = [];
  const audience = connectAudience(id, snapshot, (move, held) => {
    moves.push([move, held]);
    if (move === 'previous') number = 1;
    audience.publish();
  }, detached, save);
  const first: LaserPaths = [[1, 'M12,30 Q15,40 20,45 T24,50 Z']];
  const second: LaserPaths = [...first, [2, 'M46,81 Q41,62 40,56 T35,51 Z']];
  audience.point({ x: 0.25, y: 0.5 });
  audience.drawLaser(first);
  const presenter = connectPresenter(id, { update, end: ended, point, drawLaser });
  const other = connectPresenter(randomUUID(), {
    update: vi.fn(() => { throw new Error('Unrelated window received notes'); }),
    end: vi.fn(), point: vi.fn(), drawLaser: vi.fn(),
  });
  try {
    await vi.waitFor(() => expect(update).toHaveBeenLastCalledWith(snapshot()));
    expect(await update.mock.lastCall?.[0].next?.picture?.image.text()).toBe('<svg/>');
    await vi.waitFor(() => expect(point).toHaveBeenLastCalledWith({ x: 0.25, y: 0.5 }));
    audience.point({ x: 0.75, y: 0.25 });
    await vi.waitFor(() => expect(point).toHaveBeenLastCalledWith({ x: 0.75, y: 0.25 }));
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
    const edit = { sceneId: 'scene-1', stepId: 'step-1', before: 'First\nline', notes: 'Updated\nnotes' };
    expect(await presenter.saveNotes(edit)).toBeUndefined();
    expect(save).toHaveBeenCalledExactlyOnceWith(edit);
    presenter.move('previous');
    await vi.waitFor(() => expect(update.mock.lastCall?.[0].current?.number).toBe(1));
    // A key held down says so: the audience does not leave the scene for it.
    presenter.move('next', true);
    await vi.waitFor(() => expect(moves).toEqual([['previous', false], ['next', true]]));
    presenter.detach();
    await vi.waitFor(() => expect(detached).toHaveBeenCalledOnce());
    audience.close();
    await vi.waitFor(() => expect(ended).toHaveBeenCalledOnce());
  } finally {
    presenter.close();
    other.close();
  }
});
