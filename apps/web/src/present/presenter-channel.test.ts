import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { connectAudience, connectPresenter, presenterHash, presenterSession, type PresenterSnapshot } from './presenter-channel';

it('syncs two windows with the audience as the single source of the current step', async () => {
  const id = randomUUID();
  expect(presenterSession(presenterHash(id))).toBe(id);
  expect(presenterSession('#/project/canvas/scene/step')).toBeUndefined();
  let number = 1;
  const image = new Blob(['<svg/>'], { type: 'image/svg+xml' });
  const snapshot = (): PresenterSnapshot => ({
    scene: 'Example', theme: 'dark', startedAt: 1,
    current: { number, count: 2, notes: number === 1 ? 'First\nline' : 'Second' },
    next: number === 1 ? { image, title: 'The result' } : undefined,
  });
  const update = vi.fn<(state: PresenterSnapshot) => void>();
  const ended = vi.fn();
  const detached = vi.fn();
  const audience = connectAudience(id, snapshot, (move) => {
    if (move === 'previous') number = 1;
    audience.publish();
  }, detached);
  const presenter = connectPresenter(id, update, ended);
  const other = connectPresenter(randomUUID(), vi.fn(() => { throw new Error('Unrelated window received notes'); }), vi.fn());
  try {
    await vi.waitFor(() => expect(update).toHaveBeenLastCalledWith(snapshot()));
    expect(await update.mock.lastCall?.[0].next?.image?.text()).toBe('<svg/>');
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
