import { APP_URL } from './app-origin.mjs';
import { focusWindow } from './app-shell.mjs';

const SESSION_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

/** Present stays on the display where it started. Give the notes a different display when one is available. */
export function presenterBounds(screen, audienceBounds) {
  const audience = screen.getDisplayMatching(audienceBounds);
  const display = screen.getAllDisplays().find(({ id }) => id !== audience.id) ?? audience;
  const area = display.workArea;
  const width = Math.min(1080, area.width);
  const height = Math.min(800, area.height);
  return {
    x: area.x + Math.round((area.width - width) / 2),
    y: area.y + Math.round((area.height - height) / 2),
    width, height,
  };
}

/** Only the main Paso page may open this window, and only at the fixed presenter URL. */
export function registerPresenterBridge({ ipcMain, BrowserWindow, screen, audience, trusted }) {
  let presenter;
  let session;
  const close = () => {
    if (presenter && !presenter.isDestroyed()) presenter.destroy();
  };
  audience.once('closed', close);
  ipcMain.handle('paso-open-presenter', async (event, id) => {
    if (!trusted(event) || typeof id !== 'string' || !SESSION_ID.test(id)) return false;
    if (presenter && !presenter.isDestroyed() && id === session) { focusWindow(presenter); return true; }
    close();
    const window = new BrowserWindow({
      ...presenterBounds(screen, audience.getBounds()),
      title: 'Presenter view',
      show: false,
      fullscreenable: false,
      autoHideMenuBar: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    presenter = window;
    session = id;
    window.once('closed', () => {
      if (!audience.isDestroyed()) audience.webContents.send('paso-presenter-closed', id);
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (navigation) => navigation.preventDefault());
    window.webContents.once('render-process-gone', () => { if (!window.isDestroyed()) window.destroy(); });
    try {
      await window.loadURL(`${APP_URL}#presenter=${id}`);
      focusWindow(window);
      return !window.isDestroyed();
    } catch {
      if (!window.isDestroyed()) window.destroy();
      return false;
    }
  });
  ipcMain.handle('paso-close-presenter', (event, id) => {
    if (trusted(event) && id === session) close();
  });
}
