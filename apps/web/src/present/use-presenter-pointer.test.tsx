// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { PresenterPointer } from './presenter-channel';
import { usePresenterPointer } from './use-presenter-pointer';

afterEach(cleanup);

it('relays the latest pointer position and laser state and clears it outside the drawing', async () => {
  const publish = vi.fn<(value: PresenterPointer) => void>();
  function Surface({ enabled = true, laser = false, idle = false }: { enabled?: boolean; laser?: boolean; idle?: boolean }) {
    const root = useRef<HTMLDivElement>(null);
    usePresenterPointer(root, enabled, idle, publish);
    return <div ref={root} data-testid="surface" data-laser={laser || undefined}><button type="button">Next</button></div>;
  }
  const { rerender } = render(<Surface />);
  const surface = screen.getByTestId('surface');
  const move = (target: Element, x: number, y: number) => fireEvent(target, new MouseEvent('pointermove', {
    bubbles: true, clientX: x * window.innerWidth, clientY: y * window.innerHeight,
  }));
  move(surface, 0.25, 0.5);
  move(surface, 0.5, 0.25);
  await vi.waitFor(() => expect(publish).toHaveBeenCalledExactlyOnceWith({ x: 0.5, y: 0.25, laser: false }));

  rerender(<Surface laser />);
  move(surface, 0.75, 0.5);
  await vi.waitFor(() => expect(publish).toHaveBeenLastCalledWith({ x: 0.75, y: 0.5, laser: true }));
  move(screen.getByRole('button'), 0.75, 0.5);
  expect(publish).toHaveBeenLastCalledWith(null);

  move(surface, 0.5, 0.5);
  await vi.waitFor(() => expect(publish).toHaveBeenLastCalledWith({ x: 0.5, y: 0.5, laser: true }));
  rerender(<Surface idle />);
  expect(publish).toHaveBeenLastCalledWith(null);
  fireEvent(window, new Event('blur'));
  expect(publish).toHaveBeenLastCalledWith(null);

  rerender(<Surface enabled={false} />);
  publish.mockClear();
  move(surface, 0.25, 0.5);
  await new Promise<void>((done) => requestAnimationFrame(() => done()));
  expect(publish).not.toHaveBeenCalled();
});
