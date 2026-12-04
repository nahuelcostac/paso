/**
 * The native save dialog behind “Export…”. The renderer hands over the file's bytes, a suggested name and its kind;
 * the main process asks the person where to put it and writes it only there. The renderer never names a path.
 *
 * This module does not import Electron so it can be tested in Node: `registerSaveBridge` gets what it needs.
 */
import { basename, extname } from 'node:path';

export const SAVE_FILE = 'paso-save-file';
/** A scene of a few hundred steps, as pictures, stays well under this. */
export const MAX_BYTES = 1024 * 1024 * 1024;
const MAX_NAME = 200;

export const KINDS = {
  pdf: { extension: 'pdf', filter: { name: 'PDF', extensions: ['pdf'] } },
  pptx: { extension: 'pptx', filter: { name: 'PowerPoint Presentation', extensions: ['pptx'] } },
};

/** A file name, never a path: separators and characters no system accepts become hyphens. */
export function safeName(name, extension) {
  const base = basename(String(name).replace(/\\/g, '/'))
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, '-')
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .slice(0, MAX_NAME);
  const stem = base.toLowerCase().endsWith(`.${extension}`) ? base.slice(0, -extension.length - 1) : base;
  return `${stem.trim() || 'Scene'}.${extension}`;
}

/**
 * Checks what the renderer sent: a known kind, a name, and the bytes as a typed array or buffer within the limit.
 * @returns {{ kind: keyof typeof KINDS, name: string, data: Uint8Array }}
 */
export function saveRequest(request) {
  if (!request || typeof request !== 'object') throw new TypeError('Expected a file to save.');
  const { kind, name, data } = request;
  if (!Object.hasOwn(KINDS, kind)) throw new TypeError('Only PDF and PowerPoint files can be saved.');
  if (typeof name !== 'string' || name.length === 0 || name.length > 4096) throw new TypeError('Expected a file name.');
  const bytes = data instanceof Uint8Array ? data : data instanceof ArrayBuffer ? new Uint8Array(data) : undefined;
  if (!bytes || bytes.byteLength === 0) throw new TypeError("Expected the file's contents.");
  if (bytes.byteLength > MAX_BYTES) throw new RangeError('The file is too large to save.');
  return { kind, name: safeName(name, KINDS[kind].extension), data: bytes };
}

/** The options for `dialog.showSaveDialog`. */
export function saveDialogOptions({ kind, name }) {
  return {
    title: 'Export',
    defaultPath: name,
    buttonLabel: 'Export',
    filters: [KINDS[kind].filter],
    properties: ['createDirectory', 'showOverwriteConfirmation'],
  };
}

/** The path the person chose, with the kind's extension, or null when they cancelled. */
export function chosenPath(result, kind) {
  if (!result || result.canceled || typeof result.filePath !== 'string' || result.filePath.length === 0 || result.filePath.includes('\0')) return null;
  const { extension } = KINDS[kind];
  return extname(result.filePath).toLowerCase() === `.${extension}` ? result.filePath : `${result.filePath}.${extension}`;
}

/**
 * Answers the renderer's request to save an exported file. Only the app's own page, in the main frame of its window,
 * may ask, and only one dialog is open at a time.
 * @param {{ ipcMain: import('electron').IpcMain, dialog: Pick<import('electron').Dialog, 'showSaveDialog'>, writeFile: (path: string, data: Uint8Array) => Promise<void>, trusted: (event: import('electron').IpcMainInvokeEvent) => boolean, parent: () => import('electron').BrowserWindow | undefined }} deps
 */
export function registerSaveBridge({ ipcMain, dialog, writeFile, trusted, parent }) {
  let open = false;
  const save = async (event, request) => {
    if (!trusted(event)) throw new Error('Not allowed.');
    const file = saveRequest(request);
    if (open) return null;
    open = true;
    try {
      const window = parent();
      const options = saveDialogOptions(file);
      const path = chosenPath(window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options), file.kind);
      if (!path) return null;
      await writeFile(path, file.data);
      return path;
    } finally { open = false; }
  };
  ipcMain.handle(SAVE_FILE, save);
  return save;
}
