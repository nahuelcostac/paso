/* eslint-disable @typescript-eslint/no-require-imports */
const { contextBridge, ipcRenderer } = require('electron');
// The session token, and the event stream's address: the page is at paso://app, the service on a loopback port.
const session = ipcRenderer.sendSync('paso-session') ?? {};
contextBridge.exposeInMainWorld('pasoDesktop', {
  // macOS draws the window's buttons over the page, at the top of the activity bar: the page leaves them room.
  windowControls: process.platform === 'darwin' ? 'mac' : undefined,
  token: session.token,
  events: session.events,
  // “New workspace…” with the system's folder dialog. Resolves to the picked folder, or null when cancelled.
  chooseFolder: (near) => ipcRenderer.invoke('paso-choose-folder', typeof near === 'string' ? near : undefined),
  // “Export…” with the system's save dialog. Only the bytes, a suggested name and the kind cross over; the main
  // process checks them and writes only where the person chose. Resolves to that path, or null when cancelled.
  saveFile: (file) => ipcRenderer.invoke('paso-save-file', file && typeof file === 'object' ? { name: file.name, kind: file.kind, data: file.data } : undefined),
  openPresenter: (id) => ipcRenderer.invoke('paso-open-presenter', typeof id === 'string' ? id : undefined),
  closePresenter: (id) => ipcRenderer.invoke('paso-close-presenter', typeof id === 'string' ? id : undefined),
  onPresenterClosed: (listener) => {
    const closed = (_event, id) => listener(id);
    ipcRenderer.on('paso-presenter-closed', closed);
    return () => ipcRenderer.removeListener('paso-presenter-closed', closed);
  },
});
