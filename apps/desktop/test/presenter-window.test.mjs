import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { presenterBounds, registerPresenterBridge } from '../lib/presenter-window.mjs';

const first = { id: 1, workArea: { x: 0, y: 27, width: 1440, height: 900 } };
const second = { id: 2, workArea: { x: -900, y: 40, width: 900, height: 700 } };
const screens = (displays = [first, second], audience = first) => ({
  getDisplayMatching: vi.fn(() => audience),
  getAllDisplays: vi.fn(() => displays),
});

it('centres the native presenter on the other display and fits its work area', () => {
  const screen = screens();
  expect(presenterBounds(screen, first.workArea)).toEqual(second.workArea);
  expect(screen.getDisplayMatching).toHaveBeenCalledWith(first.workArea);
  expect(presenterBounds(screens([first, second], second), second.workArea)).toEqual({ x: 180, y: 77, width: 1080, height: 800 });
  expect(presenterBounds(screens([first]), first.workArea)).toEqual({ x: 180, y: 77, width: 1080, height: 800 });
});

it('opens one sandboxed presenter from the audience page and closes it with the audience', async () => {
  const sessions = new Map();
  const ipcMain = { handle: (name, callback) => sessions.set(name, callback) };
  const audience = Object.assign(new EventEmitter(), {
    getBounds: () => first.workArea, isDestroyed: vi.fn(() => false), webContents: { send: vi.fn() },
  });
  const windows = [];
  class BrowserWindow extends EventEmitter {
    constructor(options) { super(); this.options = options; windows.push(this); }
    webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {} });
    loadURL = vi.fn(async () => {});
    show = vi.fn();
    focus = vi.fn();
    destroy = vi.fn(() => this.emit('closed'));
    isDestroyed = () => this.destroy.mock.calls.length > 0;
    isMinimized = () => false;
  }
  registerPresenterBridge({ ipcMain, BrowserWindow, screen: screens(), audience, trusted: (event) => event === 'audience' });
  const open = sessions.get('paso-open-presenter');
  const close = sessions.get('paso-close-presenter');
  const id = 'aabbccdd-0000-0000-0000-000000000001';
  expect(await open('other', id)).toBe(false);
  expect(await open('audience', 'https://other.invalid/')).toBe(false);
  expect(await open('audience', id)).toBe(true);
  expect(windows[0].options).toMatchObject({ ...second.workArea, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  expect(windows[0].loadURL).toHaveBeenCalledWith(`paso://app/#presenter=${id}`);
  expect(await open('audience', id)).toBe(true);
  expect(windows).toHaveLength(1);
  close('other', id);
  close('audience', 'another session');
  expect(windows[0].destroy).not.toHaveBeenCalled();
  close('audience', id);
  expect(audience.webContents.send).toHaveBeenCalledWith('paso-presenter-closed', id);
  expect(await open('audience', id)).toBe(true);
  expect(windows).toHaveLength(2);
  audience.isDestroyed.mockReturnValue(true);
  audience.emit('closed');
  expect(windows[1].destroy).toHaveBeenCalledOnce();
  expect(audience.webContents.send).toHaveBeenCalledOnce();
});
