import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { startServer, type StartServerOptions } from './server.js';
import { clientOperation } from './client-scope.js';
import { defaultDiscoveryPath, discoveryPath } from './discovery.js';
import { dataDirectory } from './data-directory.js';
import { parseExternalLabel } from './external.js';
import { fakePath, writeFixture } from './agent/testing/launcher.js';

type Service = Awaited<ReturnType<typeof startServer>>;
const token = 'outside-agents-test-token-with-at-least-32-characters';
let root: string;
let service: Service | undefined;
let options: StartServerOptions;
const sockets: WebSocket[] = [];

async function start(extra: Partial<StartServerOptions> = {}) {
  options = {
    dataDir: join(root, 'projects'), port: 0, sessionToken: token, runsDir: join(root, 'runs'),
    clientsPath: join(root, 'clients.json'), workspacesPath: join(root, 'workspaces.json'),
    harnessRegistryPath: join(root, 'harnesses.json'),
    harnessDetection: { searchPaths: [join(root, 'bin')], loginShell: false, timeoutMs: 1000 },
    agent: { workDir: join(root, 'agent-workspace'), sessionsPath: join(root, 'agent-sessions.json'), mcp: { entry: '/fake/mcp/cli.js' } },
    ...extra,
  };
  service = await startServer(options);
}
async function call(path: string, { method = 'GET', body, bearer = token, revision, headers = {} }: { method?: string; body?: unknown; bearer?: string; revision?: string; headers?: Record<string, string> } = {}) {
  const response = await fetch(service!.url + path, {
    method, headers: {
      Authorization: `Bearer ${bearer}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(revision ? { 'If-Match': `"${revision}"` } : {}), ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, data: text ? JSON.parse(text) : null };
}
const app = (path: string, method = 'GET', body?: unknown, revision?: string) => call(path, { method, body, revision });
/** An outside agent's request, as its MCP server makes it: its credential and its session's random ID. */
const outside = (credential: string, session = 'session-one') => (path: string, method = 'GET', body?: unknown, revision?: string) =>
  call(path, { method, body, revision, bearer: credential, headers: { 'X-Paso-Client-Session': session } });

async function connect(credential: string) {
  const created = await app('/api/clients', 'POST', { name: credential });
  expect(created.status).toBe(201);
  return created.data as { client: { id: string; name: string }; token: string; setup: Record<string, unknown> };
}
async function project(id = 'p', name = 'Physics') {
  await app('/api/projects', 'POST', { id, name });
  await app(`/api/projects/${id}/scenes`, 'POST', { id: `${id}-s`, name: 'Forces' });
  await app(`/api/projects/${id}/scenes/${id}-s/steps`, 'POST', { id: `${id}-t`, title: 'Start' });
}
function events() {
  const ws = new WebSocket(`${service!.url.replace('http', 'ws')}/api/events`, ['paso', `paso-token.${token}`]);
  sockets.push(ws);
  const messages: Array<{ type: string; sessions?: Array<{ name: string; projectId?: string; sceneId?: string; stepId?: string; runs: unknown[] }> }> = [];
  const emitter = new EventEmitter();
  ws.on('message', (bytes) => { const message = JSON.parse(bytes.toString()); messages.push(message); emitter.emit('message'); });
  const next = (predicate: (message: typeof messages[number]) => boolean) => new Promise<typeof messages[number]>((resolve, reject) => {
    const check = () => { const found = messages.find(predicate); if (found) { emitter.off('message', check); clearTimeout(timer); resolve(found); } };
    const timer = setTimeout(() => { emitter.off('message', check); reject(new Error('Expected event was not received.')); }, 5000);
    emitter.on('message', check);
    check();
  });
  return { ws, messages, next, ready: next((message) => message.type === 'ready') };
}
async function waitFor<T>(read: () => Promise<T | undefined> | T | undefined, what: string, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
const runs = async (projectId = 'p') => (await app(`/api/projects/${projectId}/runs`)).data.runs as Array<{ id: string; status: string; label?: string; changes: { createdScenes: unknown[]; createdSteps: unknown[]; modifiedSteps: unknown[] } }>;

beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'paso-outside-agents-')); });
afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.terminate();
  await service?.close();
  service = undefined;
  await rm(root, { recursive: true, force: true });
});

describe('outside agent credentials', () => {
  it('are named, shown once, kept hashed in an owner-only file, and survive a restart', async () => {
    await start();
    const { client, token: credential, setup } = await connect('Claude Code on my laptop');
    expect(credential).toMatch(/^paso-client\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{43}$/);
    expect(client).toMatchObject({ name: 'Claude Code on my laptop' });
    expect(setup).toMatchObject({ command: process.execPath, args: ['/fake/mcp/cli.js'] });
    const listed = await app('/api/clients');
    expect(listed.data.clients).toEqual([expect.objectContaining({ id: client.id, name: 'Claude Code on my laptop' })]);
    expect(JSON.stringify(listed.data)).not.toContain(credential.split('.')[2]);
    const file = await readFile(join(root, 'clients.json'), 'utf8');
    expect(file).not.toContain(credential.split('.')[2]);
    expect(file).toMatch(/"secretHash": "[a-f0-9]{64}"/);
    if (process.platform !== 'win32') expect((await stat(join(root, 'clients.json'))).mode & 0o777).toBe(0o600);
    expect((await call('/api/projects', { bearer: credential })).status).toBe(200);

    await service!.close();
    await start();
    expect((await call('/api/projects', { bearer: credential })).status).toBe(200);
    expect((await call('/api/projects', { bearer: `${credential.slice(0, -1)}${credential.endsWith('A') ? 'B' : 'A'}` })).status).toBe(401);
  });

  it('are renamed and revoked one by one, and a revoked one is refused at once', async () => {
    await start();
    const first = await connect('Codex');
    const second = await connect('Cursor');
    expect((await app('/api/clients', 'POST', { name: 'codex' })).data.error.code).toBe('NAME_TAKEN');
    expect((await app('/api/clients', 'POST', { name: '  ' })).status).toBe(400);
    expect((await app(`/api/clients/${first.client.id}`, 'PATCH', { name: 'Codex in the terminal' })).data.client.name).toBe('Codex in the terminal');
    expect((await app(`/api/clients/${first.client.id}`, 'PATCH', { name: 'Cursor' })).status).toBe(409);
    expect((await app(`/api/clients/${first.client.id}`, 'DELETE')).status).toBe(204);
    const refused = await call('/api/projects', { bearer: first.token });
    expect(refused).toMatchObject({ status: 401, data: { error: { code: 'UNAUTHORIZED' } } });
    expect((await call('/api/projects', { bearer: second.token })).status).toBe(200);
    expect((await app('/api/clients')).data.clients.map((client: { name: string }) => client.name)).toEqual(['Cursor']);
    expect((await app(`/api/clients/${first.client.id}`, 'DELETE')).status).toBe(404);
  });

  it('never replace a credentials file they cannot read', async () => {
    await writeFile(join(root, 'clients.json'), '{ broken');
    await start();
    expect((await app('/api/clients', 'POST', { name: 'Codex' })).data.error.code).toBe('CLIENTS_UNREADABLE');
    expect(await readFile(join(root, 'clients.json'), 'utf8')).toBe('{ broken');
  });
});

describe('what a credential may do', () => {
  it('allows exactly the routes the board tools call', () => {
    const allowed: Array<[string, string]> = [
      ['GET', '/api/health'], ['POST', '/api/formulas/render'], ['GET', '/api/view'], ['DELETE', '/api/client-session'],
      ['GET', '/api/projects'], ['GET', '/api/projects/p'], ['GET', '/api/projects/p/scenes'], ['POST', '/api/projects/p/scenes'],
      ['GET', '/api/projects/p/scenes/s'], ['GET', '/api/projects/p/scenes/s/steps'], ['POST', '/api/projects/p/scenes/s/steps'],
      ['GET', '/api/projects/p/scenes/s/steps/t'], ['PUT', '/api/projects/p/scenes/s/steps/t'], ['DELETE', '/api/projects/p/scenes/s/steps/t'],
      ['PUT', '/api/projects/p/scenes/s/steps/t/formulas'], ['POST', '/api/projects/p/scenes/s/steps/t/duplicate'], ['GET', '/api/projects/p/assets/a.png'],
    ];
    for (const [method, path] of allowed) expect(() => clientOperation(method, path.split('/').slice(1)), `${method} ${path}`).not.toThrow();
    const refused: Array<[string, string]> = [
      ['POST', '/api/projects'], ['PATCH', '/api/projects/p'], ['DELETE', '/api/projects/p'], ['POST', '/api/projects/p/reveal'],
      ['PUT', '/api/projects/p/scenes'], ['PATCH', '/api/projects/p/scenes/s'], ['DELETE', '/api/projects/p/scenes/s'],
      ['POST', '/api/projects/p/scenes/s/move'], ['PUT', '/api/projects/p/scenes/s/steps'], ['PUT', '/api/projects/p/assets/a.png'],
      ['DELETE', '/api/projects/p/assets/a.png'], ['GET', '/api/projects/p/runs'], ['POST', '/api/projects/p/runs'],
      ['POST', '/api/projects/p/runs/r/undo'], ['POST', '/api/projects/p/runs/r/finish'], ['PUT', '/api/view'],
      ['GET', '/api/harnesses'], ['POST', '/api/harnesses'], ['GET', '/api/harnesses/detect'], ['GET', '/api/agent/sessions'],
      ['POST', '/api/agent/sessions'], ['GET', '/api/workspaces'], ['PUT', '/api/workspaces/active'], ['GET', '/api/folders'],
      ['GET', '/api/clients'], ['POST', '/api/clients'], ['DELETE', '/api/clients/x'], ['GET', '/api/external-sessions'],
      ['POST', '/api/external-sessions/x/end'], ['GET', '/api/events'], ['GET', '/'], ['GET', '/api/unknown'],
    ];
    for (const [method, path] of refused) expect(() => clientOperation(method, path.split('/').slice(1)), `${method} ${path}`).toThrow("can only use Paso's board tools");
  });

  it('is enforced by the running service, the event stream included, while the app keeps the whole API', async () => {
    await start();
    await project();
    const { token: credential } = await connect('Claude Code');
    const agent = outside(credential);
    for (const [method, path, body] of [
      ['POST', '/api/projects', { name: 'New' }], ['DELETE', '/api/projects/p'], ['PATCH', '/api/projects/p/scenes/p-s', { name: 'x' }],
      ['GET', '/api/clients'], ['POST', '/api/clients', { name: 'Mine' }], ['GET', '/api/workspaces'], ['GET', '/api/harnesses'],
      ['POST', '/api/agent/sessions', { harness: 'claude', projectId: 'p' }], ['GET', '/api/projects/p/runs'], ['PUT', '/api/view', { projectId: 'p' }],
    ] as Array<[string, string, unknown?]>) {
      expect(await agent(path, method, body), `${method} ${path}`).toMatchObject({ status: 403, data: { error: { code: 'OUT_OF_SCOPE' } } });
    }
    expect((await app('/api/projects')).data.projects).toHaveLength(1);
    expect((await app('/api/clients')).status).toBe(200);
    // A credential never opens the event stream, and never works from a web page.
    const socket = new WebSocket(`${service!.url.replace('http', 'ws')}/api/events`, ['paso', `paso-token.${credential}`]);
    const refused = await new Promise<string>((resolve) => { socket.on('unexpected-response', (_request, response) => resolve(String(response.statusCode))); socket.on('error', () => resolve('error')); socket.on('open', () => resolve('open')); });
    expect(refused).not.toBe('open');
    socket.terminate();
    expect((await call('/api/projects', { bearer: credential, headers: { Origin: service!.url } })).status).toBe(401);
  });
});

describe("an outside agent's session", () => {
  it('opens one restore point on its first write, joins every later write, and undoes in one action', async () => {
    await start();
    await project();
    const { client, token: credential } = await connect('Claude Code');
    const agent = outside(credential);
    const stream = events();
    await stream.ready;
    expect((await agent('/api/projects/p')).status).toBe(200);
    expect(await runs()).toHaveLength(0);
    // It works without saying it is an agent: its writes are an agent's whatever it sends.
    const scene = await agent('/api/projects/p/scenes', 'POST', { id: 'mcp-scene', name: 'Torque' });
    expect(scene.status).toBe(201);
    for (const id of ['mcp-1', 'mcp-2', 'mcp-3']) expect((await agent('/api/projects/p/scenes/mcp-scene/steps', 'POST', { id, title: id })).status).toBe(201);
    const step = await agent('/api/projects/p/scenes/p-s/steps/p-t');
    expect((await agent('/api/projects/p/scenes/p-s/steps/p-t', 'PUT', { ...step.data.document, title: 'Changed' }, step.data.revision)).status).toBe(200);
    const open = await runs();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ status: 'running' });
    expect(parseExternalLabel(open[0].label)).toEqual({ clientId: client.id, name: 'Claude Code' });
    const working = await stream.next((message) => message.type === 'external' && message.sessions?.[0]?.stepId === 'p-t');
    expect(working.sessions![0]).toMatchObject({ name: 'Claude Code', projectId: 'p', sceneId: 'p-s', runs: [{ projectId: 'p', runId: open[0].id }] });
    expect((await app('/api/external-sessions')).data.sessions).toHaveLength(1);

    // Its MCP server stops: the session ends, its restore point closes.
    expect((await agent('/api/client-session', 'DELETE')).status).toBe(204);
    await stream.next((message) => message.type === 'external' && message.sessions?.length === 0);
    const [finished] = await runs();
    expect(finished).toMatchObject({ status: 'finished', changes: { createdScenes: [expect.objectContaining({ id: 'mcp-scene' })] } });
    expect(finished.changes.createdSteps).toHaveLength(3);
    expect(finished.changes.modifiedSteps).toHaveLength(1);

    const { plan } = (await app(`/api/projects/p/runs/${finished.id}/undo`)).data;
    expect((await app(`/api/projects/p/runs/${finished.id}/undo`, 'POST', { confirm: plan.confirmationToken })).status).toBe(200);
    expect((await app('/api/projects/p')).data.document.sceneIds).toEqual(['p-s']);
    expect((await app('/api/projects/p/scenes/p-s/steps/p-t')).data.document.title).toBe('Start');
  });

  it('ends after a while without requests, and when the person ends it', async () => {
    await start({ externalIdleMs: 300 });
    await project();
    const { token: credential } = await connect('Codex');
    const agent = outside(credential);
    await agent('/api/projects/p/scenes/p-s/steps', 'POST', { id: 'idle' });
    expect((await runs())[0].status).toBe('running');
    await waitFor(async () => (await runs())[0].status === 'finished', 'the idle session to end');
    expect((await app('/api/external-sessions')).data.sessions).toEqual([]);

    // A later write is a new session, with its own restore point. The app can end it now.
    await agent('/api/projects/p/scenes/p-s/steps', 'POST', { id: 'later' });
    const [session] = (await app('/api/external-sessions')).data.sessions as Array<{ id: string }>;
    expect((await app(`/api/external-sessions/${session.id}/end`, 'POST')).status).toBe(204);
    expect((await runs()).map((run) => run.status)).toEqual(['finished', 'finished']);
  });

  it('is refused where another agent works, and keeps the in-app agent out of its project', async () => {
    await mkdir(join(root, 'bin'), { recursive: true });
    await writeFixture(fakePath(join(root, 'bin', 'claude')), join(import.meta.dirname, 'agent', 'testing', 'fake-claude.mjs'), { FAKE_DIR: root });
    await start();
    await project();
    await project('q', 'Chemistry');
    const { token: credential } = await connect('Claude Code');
    const first = outside(credential, 'first-process');
    const second = outside(credential, 'second-process');
    expect((await first('/api/projects/p/scenes/p-s/steps', 'POST', {})).status).toBe(201);
    // Another process of the same agent is another session: it can't join someone else's restore point.
    const busy = await second('/api/projects/p/scenes/p-s/steps', 'POST', {});
    expect(busy).toMatchObject({ status: 409, data: { error: { code: 'PROJECT_BUSY' } } });
    expect(busy.data.error.message).toContain('Claude Code');
    expect((await second('/api/projects/q/scenes/q-s/steps', 'POST', {})).status).toBe(201);
    // Paso's own agent can't start on a project an outside agent is changing.
    const chat = await app('/api/agent/sessions', 'POST', { harness: 'claude', projectId: 'p' });
    expect(chat).toMatchObject({ status: 409, data: { error: { code: 'PROJECT_BUSY' } } });
    expect(chat.data.error.message).toContain('“Claude Code” is working on this project from outside Paso');
    // A restore point Paso's own agent holds refuses the outside agent.
    await first('/api/client-session', 'DELETE');
    await app('/api/projects/p/runs', 'POST', { label: 'claude:session' });
    expect((await first('/api/projects/p/scenes/p-s/steps', 'POST', {})).data.error.message).toContain("Paso's own agent");
  });

  it('closes when its credential is revoked, and its work stays undoable', async () => {
    await start();
    await project();
    const { client, token: credential } = await connect('Cursor');
    await outside(credential)('/api/projects/p/scenes/p-s/steps', 'POST', { id: 'x' });
    await app(`/api/clients/${client.id}`, 'DELETE');
    const [run] = await runs();
    expect(run.status).toBe('finished');
    expect((await outside(credential)('/api/projects/p/scenes/p-s/steps', 'POST', {})).status).toBe(401);
    const { plan } = (await app(`/api/projects/p/runs/${run.id}/undo`)).data;
    expect(plan.changes.stepsToDelete).toEqual([expect.objectContaining({ id: 'x' })]);
  });

  it('creates a loose diagram with a restore point, even the first one', async () => {
    await start();
    const { token: credential } = await connect('agy');
    const agent = outside(credential);
    expect((await agent('/api/projects/_loose/scenes', 'POST', { id: 'sketch', name: 'Sketch' })).status).toBe(201);
    await agent('/api/projects/_loose/scenes/sketch/steps', 'POST', {});
    await agent('/api/client-session', 'DELETE');
    const [run] = await runs('_loose');
    const { plan } = (await app(`/api/projects/_loose/runs/${run.id}/undo`)).data;
    expect(plan.changes.scenesToDelete).toEqual([expect.objectContaining({ id: 'sketch' })]);
    await app(`/api/projects/_loose/runs/${run.id}/undo`, 'POST', { confirm: plan.confirmationToken });
    expect((await app('/api/projects/_loose')).data.document.sceneIds).toEqual([]);
  });

  it('closes its restore points when the service stops', async () => {
    await start();
    await project();
    const { token: credential } = await connect('Codex');
    await outside(credential)('/api/projects/p/scenes/p-s/steps', 'POST', {});
    await service!.close();
    await start();
    expect((await runs())[0].status).toBe('finished');
  });
});

describe('the open board', () => {
  it('is what the app reports, with names, and nothing once no window is connected', async () => {
    await start();
    await project();
    const { token: credential } = await connect('Claude Code');
    const agent = outside(credential);
    expect((await agent('/api/view')).data).toMatchObject({ open: null });
    const window = events();
    await window.ready;
    expect((await app('/api/view', 'PUT', { projectId: 'p', sceneId: 'p-s', stepId: 'p-t' })).status).toBe(204);
    expect((await agent('/api/view')).data).toEqual({ open: {
      kind: 'project', projectId: 'p', projectName: 'Physics', sceneId: 'p-s', sceneName: 'Forces', sceneNumber: 1, stepCount: 1,
      stepId: 'p-t', stepNumber: 1, stepTitle: 'Start',
    } });
    expect((await app('/api/view', 'PUT', { projectId: '../x' })).status).toBe(400);
    window.ws.close();
    await waitFor(async () => (await agent('/api/view')).data.open === null, 'the view to be forgotten');
  });
});

describe('discovery', () => {
  it('publishes the address while the service runs, owner-only, with no token, and removes it on close', async () => {
    const file = discoveryPath(join(root, 'projects'));
    expect(file).toBe(join(root, 'service.json'));
    await start({ discoveryPath: file });
    const published = JSON.parse(await readFile(file, 'utf8'));
    expect(published).toMatchObject({ schemaVersion: 1, url: service!.url, pid: process.pid });
    expect(JSON.stringify(published)).not.toContain(token);
    if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o600);
    // Not the default place: the configuration Settings gives names the file.
    expect((await app('/api/clients')).data.setup.env).toEqual({ PASO_DISCOVERY_FILE: file });
    await service!.close();
    service = undefined;
    expect(existsSync(file)).toBe(false);
  });

  it("leaves another instance's file alone", async () => {
    const file = join(root, 'service.json');
    await start({ discoveryPath: file });
    const other = { schemaVersion: 1, url: 'http://127.0.0.1:1', pid: 1, startedAt: new Date().toISOString() };
    await writeFile(file, JSON.stringify(other));
    await service!.close();
    service = undefined;
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(other);
  });

  it('defaults to beside the default projects folder, whatever PASO_DATA_DIR the service has', () => {
    const home = join(root, 'home');
    const projects = dataDirectory({ home, env: {} });
    const expected = join(dirname(projects), 'service.json');
    expect(defaultDiscoveryPath({ home, env: {} })).toBe(expected);
    expect(defaultDiscoveryPath({ home, env: { PASO_DATA_DIR: join(root, 'elsewhere', 'projects') } })).toBe(expected);
  });

  it('gives the packaged app the Electron runtime it runs the MCP server with', async () => {
    await start({ agent: { mcp: { command: '/Applications/Paso.app/Contents/MacOS/Paso', entry: '/Applications/Paso.app/Contents/Resources/app/mcp/cli.mjs', electronRunAsNode: true } } });
    const { setup } = (await app('/api/clients')).data;
    expect(setup).toMatchObject({
      command: '/Applications/Paso.app/Contents/MacOS/Paso', args: ['/Applications/Paso.app/Contents/Resources/app/mcp/cli.mjs'],
      env: { ELECTRON_RUN_AS_NODE: '1' }, discoverable: false, movable: false,
    });
  });

  it('marks setup as movable when running from a Linux AppImage temporary mount', async () => {
    await start({ agent: { mcp: { command: '/tmp/.mount_Paso123456/paso', entry: '/tmp/.mount_Paso123456/resources/app/mcp/cli.mjs', electronRunAsNode: true } } });
    const { setup } = (await app('/api/clients')).data;
    expect(setup).toMatchObject({
      command: '/tmp/.mount_Paso123456/paso',
      movable: true,
    });
  });
});
