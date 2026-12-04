import { describe, expect, it } from 'vitest';
import { chosenPath, MAX_BYTES, registerSaveBridge, safeName, SAVE_FILE, saveDialogOptions, saveRequest } from '../lib/save-bridge.mjs';

const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);

function setup({ trusted = true, result = { canceled: false, filePath: '/Users/ana/Clases/Fotosíntesis.pdf' } } = {}) {
  const handlers = new Map();
  const calls = [];
  const written = [];
  let release;
  const dialog = {
    showSaveDialog: (...args) => {
      calls.push(args);
      return result === 'wait' ? new Promise((resolve) => { release = resolve; }) : Promise.resolve(result);
    },
  };
  const window = { id: 1 };
  registerSaveBridge({
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) }, dialog, trusted: () => trusted, parent: () => window,
    writeFile: async (path, data) => { written.push([path, data]); },
  });
  return { save: (request) => handlers.get(SAVE_FILE)({}, request), calls, written, window, release: (value) => release(value) };
}

describe('the save bridge', () => {
  it('asks where to save on the window, then writes the bytes there', async () => {
    const bridge = setup();
    await expect(bridge.save({ name: 'Fotosíntesis.pdf', kind: 'pdf', data: bytes })).resolves.toBe('/Users/ana/Clases/Fotosíntesis.pdf');
    const [parent, options] = bridge.calls[0];
    expect(parent).toBe(bridge.window);
    expect(options).toEqual(saveDialogOptions({ kind: 'pdf', name: 'Fotosíntesis.pdf' }));
    expect(options.defaultPath).toBe('Fotosíntesis.pdf');
    expect(options.filters).toEqual([{ name: 'PDF', extensions: ['pdf'] }]);
    expect(bridge.written).toEqual([['/Users/ana/Clases/Fotosíntesis.pdf', bytes]]);
  });

  it('adds the extension the person left out', async () => {
    const bridge = setup({ result: { canceled: false, filePath: '/Users/ana/Charla' } });
    await expect(bridge.save({ name: 'Charla.pptx', kind: 'pptx', data: bytes.buffer })).resolves.toBe('/Users/ana/Charla.pptx');
    expect(bridge.written[0][0]).toBe('/Users/ana/Charla.pptx');
    expect(bridge.written[0][1]).toEqual(bytes);
  });

  it('writes nothing when the person cancels', async () => {
    for (const result of [{ canceled: true, filePath: '' }, { canceled: false, filePath: '' }, { canceled: false }, null]) {
      const bridge = setup({ result });
      await expect(bridge.save({ name: 'A.pdf', kind: 'pdf', data: bytes })).resolves.toBeNull();
      expect(bridge.written).toHaveLength(0);
    }
  });

  it('refuses a page that is not the app, before any dialog opens', async () => {
    const bridge = setup({ trusted: false });
    await expect(bridge.save({ name: 'A.pdf', kind: 'pdf', data: bytes })).rejects.toThrow('Not allowed.');
    expect(bridge.calls).toHaveLength(0);
  });

  it('refuses anything but a PDF or PowerPoint file with contents', async () => {
    const wrong = [undefined, null, 'file', { name: 'A.exe', kind: 'exe', data: bytes }, { name: 'A', kind: 'toString', data: bytes }, { name: '', kind: 'pdf', data: bytes },
      { name: 7, kind: 'pdf', data: bytes }, { name: 'A', kind: 'pdf', data: 'text' }, { name: 'A', kind: 'pdf', data: [1, 2] }, { name: 'A', kind: 'pdf', data: new Uint8Array() }];
    for (const request of wrong) {
      const bridge = setup();
      await expect(bridge.save(request)).rejects.toThrow(TypeError);
      expect(bridge.calls).toHaveLength(0);
    }
    expect(() => saveRequest({ name: 'A', kind: 'pdf', data: { byteLength: MAX_BYTES + 1 } })).toThrow(TypeError);
  });

  it('suggests a file name, never a path', () => {
    expect(safeName('../../etc/passwd.pdf', 'pdf')).toBe('passwd.pdf');
    expect(safeName('C:\\Users\\x\\Tema 1.pptx', 'pptx')).toBe('Tema 1.pptx');
    expect(safeName('Tema: 1/2?', 'pdf')).toBe('2-.pdf');
    expect(safeName('Fotosíntesis', 'pdf')).toBe('Fotosíntesis.pdf');
    expect(safeName('...', 'pdf')).toBe('Scene.pdf');
    expect(safeName('a\0b.pdf', 'pdf')).toBe('a-b.pdf');
  });

  it('keeps to one dialog at a time', async () => {
    const bridge = setup({ result: 'wait' });
    const first = bridge.save({ name: 'A.pdf', kind: 'pdf', data: bytes });
    await expect(bridge.save({ name: 'B.pdf', kind: 'pdf', data: bytes })).resolves.toBeNull();
    bridge.release({ canceled: false, filePath: '/tmp/A.pdf' });
    await expect(first).resolves.toBe('/tmp/A.pdf');
    expect(bridge.calls).toHaveLength(1);
  });

  it('reads only a well-formed dialog result', () => {
    expect(chosenPath({ canceled: false, filePath: '/a/b.PDF' }, 'pdf')).toBe('/a/b.PDF');
    expect(chosenPath({ canceled: false, filePath: '/a/b.pdf' }, 'pptx')).toBe('/a/b.pdf.pptx');
    expect(chosenPath({ canceled: false, filePath: '/a/\0b' }, 'pdf')).toBeNull();
    expect(chosenPath({ canceled: false, filePath: 42 }, 'pdf')).toBeNull();
  });
});
