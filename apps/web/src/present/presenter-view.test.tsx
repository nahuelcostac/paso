// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { NO_ZOOM } from './framing';
import { laserCursor } from './laser-trail';
import { connectPresenter, type PresenterSnapshot } from './presenter-channel';
import PresenterView from './PresenterView';

vi.mock('./presenter-channel', () => ({
  connectPresenter: vi.fn(() => ({ move: vi.fn(), saveNotes: vi.fn(), detach: vi.fn(), close: vi.fn() })),
}));
afterEach(cleanup);

it('draws the audience cursor at its hotspot, to scale, with the matching theme', () => {
  const snapshot: PresenterSnapshot = {
    scene: 'Example', theme: 'light', startedAt: Date.now(),
    current: { id: 'step-1', number: 1, count: 2 },
    audience: { viewport: { width: 1600, height: 1000 }, zoom: NO_ZOOM, motion: 'none' },
  };
  const { container } = render(<PresenterView session="present-test" />);
  const receive = vi.mocked(connectPresenter).mock.lastCall![1];
  const cursor = () => container.querySelector<HTMLImageElement>('.presenter__pointer');
  act(() => {
    receive.update(snapshot);
    receive.point({ x: 0.25, y: 0.5 });
  });
  expect(cursor()?.src).toBe(laserCursor('light').split('"')[1]);
  expect(cursor()?.style.left).toBe('25%');
  expect(cursor()?.style.top).toBe('50%');
  expect(parseFloat(cursor()!.style.width)).toBeCloseTo(1.75);
  expect(parseFloat(cursor()!.style.height)).toBeCloseTo(2.8);
  act(() => {
    receive.drawLaser([[1, 'M12,30 Q15,40 20,45 T24,50 Z']]);
    receive.update({ ...snapshot, theme: 'dark', audience: { ...snapshot.audience!, viewport: { width: 800, height: 500 } } });
  });
  expect(cursor()?.src).toBe(laserCursor('dark').split('"')[1]);
  expect(parseFloat(cursor()!.style.width)).toBeCloseTo(3.5);
  expect(parseFloat(cursor()!.style.height)).toBeCloseTo(5.6);
  expect(container.querySelector('.laser path')?.getAttribute('d')).toMatch(/^M12,30/);
  act(() => receive.point(null));
  expect(cursor()).toBeNull();
});

it('keeps an open draft assigned to its step while the audience advances', async () => {
  const snapshot: PresenterSnapshot = {
    scene: 'Example', theme: 'light', startedAt: Date.now(),
    current: { id: 'step-1', number: 1, count: 2, notes: 'Original' },
  };
  render(<PresenterView session="present-test" />);
  const receive = vi.mocked(connectPresenter).mock.lastCall![1];
  const channel = vi.mocked(connectPresenter).mock.results.at(-1)!.value;
  act(() => receive.update(snapshot));
  fireEvent.click(screen.getByRole('button', { name: 'Edit notes' }));
  const field = screen.getByRole('textbox', { name: 'Speaker notes for step 1' });
  fireEvent.change(field, { target: { value: 'New notes' } });
  fireEvent.keyDown(field, { key: 'ArrowRight' });
  expect(channel.move).not.toHaveBeenCalled();
  act(() => receive.update({ ...snapshot, current: { id: 'step-2', number: 2, count: 2, notes: 'Step two' } }));
  expect((field as HTMLTextAreaElement).value).toBe('New notes');
  fireEvent.click(screen.getByRole('button', { name: 'Save notes' }));
  expect(channel.saveNotes).toHaveBeenCalledExactlyOnceWith({ stepId: 'step-1', before: 'Original', notes: 'New notes' });
  await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
  expect(screen.getByText('Step two')).toBeDefined();
});
