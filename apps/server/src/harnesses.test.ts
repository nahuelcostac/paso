import { realpathSync } from 'node:fs';
import { copyFile, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startServer } from './server.js';
import { detectHarness } from './harnesses.js';
import { fakePath, windows, writeLauncher } from './agent/testing/launcher.js';

const token = 'test-session-token-with-at-least-32-characters';
let root: string;
let service: Awaited<ReturnType<typeof startServer>>;
const fake = (id: string, script: string) => writeLauncher(fakePath(join(root, 'bin', id)), script);
async function start() { service = await startServer({ dataDir: join(root, 'projects'), port: 0, sessionToken: token, harnessDetection: { searchPaths: [join(root, 'bin')], loginShell: false, timeoutMs: 750 } }); }
async function api(path: string, method = 'GET', payload?: unknown, authenticated = true) {
  const res = await fetch(service.url + path, { method, headers: { ...(authenticated ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: payload === undefined ? undefined : JSON.stringify(payload) });
  return { status: res.status, data: res.status === 204 ? null : await res.json() };
}
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'paso harness ')); await mkdir(join(root, 'bin')); await start(); });
afterEach(async () => { vi.unstubAllEnvs(); await service.close(); await rm(root, { recursive: true, force: true }); });
describe('harness detection and registry', () => {
  it('detects executables and handles missing, signed out, malformed and timed-out commands', async () => {
    await fake('claude', `
      if (process.argv[2] === '--version') console.log('Claude 1.2.3');
      else { console.log('{"loggedIn":false}'); process.exitCode = 1; }`);
    await fake('codex', `
      if (process.argv[2] === '--version') console.log('invalid');
      else { console.error('Not logged in'); process.exitCode = 1; }`);
    let result = await api('/api/harnesses/detect');
    expect(result.data.harnesses).toMatchObject([
      { id: 'claude', found: true, version: '1.2.3', session: 'signed_out', message: expect.any(String) },
      { id: 'codex', found: true, version: null, session: 'signed_out' },
      { id: 'agy', found: false, path: null, session: 'unknown', message: expect.any(String) },
    ]);
    await fake('agy', 'setInterval(() => {}, 1000)');
    const started = Date.now(); result = await api('/api/harnesses/detect');
    expect(Date.now() - started).toBeLessThan(3000);
    expect(result.data.harnesses[2]).toMatchObject({ found: true, version: null, session: 'unknown' });
  });
  it('adds, persists, removes and rejects unknown or missing harnesses under authentication', async () => {
    await fake('agy', "console.log('1.5.3')");
    expect((await api('/api/harnesses', 'POST', { id: 'agy' }, false)).status).toBe(401);
    expect((await api('/api/harnesses/detect', 'GET', undefined, false)).status).toBe(401);
    expect((await api('/api/harnesses/agy', 'DELETE', undefined, false)).status).toBe(401);
    expect((await api('/api/harnesses', 'GET', undefined, false)).status).toBe(401);
    expect((await api('/api/harnesses', 'POST', { id: 'other' })).status).toBe(400);
    expect((await api('/api/harnesses', 'POST', { id: 'claude' })).status).toBe(422);
    expect((await api('/api/harnesses', 'POST', { id: 'agy' })).status).toBe(201);
    await service.close(); await start();
    expect((await api('/api/harnesses')).data.harnesses).toMatchObject([{ id: 'agy', version: '1.5.3' }]);
    expect((await api('/api/harnesses/agy', 'DELETE')).status).toBe(204);
    expect((await api('/api/harnesses')).data.harnesses).toEqual([]);
  });
  it('finds a fake executable with a minimal PATH', async () => {
    const path = await fake('agy', "console.log('1.5.3')");
    vi.stubEnv('PATH', windows ? `"${join(root, 'bin')}"` : join(root, 'bin'));
    vi.stubEnv('HOME', root);
    // An executable is reported by its real path, links resolved: on macOS the temporary folder under /var is a link
    // to /private/var. A Windows npm shim keeps its own path, because npm finds its entry beside it.
    expect(await detectHarness('agy', { loginShell: false })).toMatchObject({ found: true, path: windows ? path : realpathSync(path), version: '1.5.3' });
  });
  // POSIX only: Windows reports a shim by its own path, and making a link there needs extra privileges.
  it.runIf(!windows)('reports the real path when PATH reaches the executable through a link', async () => {
    const path = await fake('agy', "console.log('1.5.3')");
    const linked = join(root, 'linked bin');
    await symlink(join(root, 'bin'), linked);
    vi.stubEnv('PATH', linked);
    vi.stubEnv('HOME', root);
    const found = await detectHarness('agy', { loginShell: false });
    expect(found).toMatchObject({ found: true, path: realpathSync(path), version: '1.5.3' });
    expect(found.path).not.toContain('linked bin');
  });
  it('keeps the service responsive while a detection is waiting', async () => {
    await fake('agy', 'setInterval(() => {}, 1000)');
    const pending = api('/api/harnesses/detect');
    expect((await api('/api/health')).status).toBe(200);
    await pending;
  });
  it.runIf(windows)('finds an npm global shim outside PATH and prefers an exe in the same directory', async () => {
    const appData = join(root, 'roaming');
    const npm = join(appData, 'npm');
    await mkdir(npm, { recursive: true });
    vi.stubEnv('APPDATA', appData);
    vi.stubEnv('PATH', join(root, 'bin'));
    const path = await writeLauncher(join(npm, 'agy.cmd'), "console.log('1.5.16')");
    expect(await detectHarness('agy')).toMatchObject({ path, found: true, version: '1.5.16' });
    await copyFile(process.execPath, join(npm, 'agy.exe'));
    expect(await detectHarness('agy')).toMatchObject({ path: join(npm, 'agy.exe'), found: true, version: process.versions.node });
  });
  it.runIf(windows)('does not run arbitrary cmd scripts', async () => {
    await writeFile(join(root, 'bin', 'agy.cmd'), '@echo 1.5.16');
    expect(await detectHarness('agy', { searchPaths: [join(root, 'bin')] })).toMatchObject({ found: false });
  });
  it.runIf(!windows)('runs the POSIX login shell detached with no controlling terminal', async () => {
    const agyPath = await fake('agy', "console.log('1.5.31')");
    const report = join(root, 'shell-check.json');
    const shellPath = await writeLauncher(join(root, 'fake-shell'), `
      import { openSync, closeSync, readFileSync, writeFileSync } from 'node:fs';
      let hasTty = true;
      try { const fd = openSync('/dev/tty', 'r'); closeSync(fd); } catch { hasTty = false; }
      let sessionLeader = null;
      if (process.platform === 'linux') {
        const stat = readFileSync('/proc/self/stat', 'utf8');
        const rest = stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\\s+/);
        sessionLeader = Number(rest[3]) === process.pid;
      }
      writeFileSync(${JSON.stringify(report)}, JSON.stringify({ argv: process.argv.slice(2), hasTty, sessionLeader }));
      console.log(${JSON.stringify(agyPath)});
    `);
    vi.stubEnv('SHELL', shellPath);
    const found = await detectHarness('agy', { searchPaths: [], loginShell: true });
    expect(found).toMatchObject({ found: true, path: realpathSync(agyPath), version: '1.5.31' });
    const info = JSON.parse(await readFile(report, 'utf8'));
    expect(info.argv).toEqual(['-ilc', 'command -v agy']);
    expect(info.hasTty).toBe(false);
    if (process.platform === 'linux') expect(info.sessionLeader).toBe(true);
  });
});
