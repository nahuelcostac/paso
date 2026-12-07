import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { dataDirectory as serviceDataDirectory } from '@paso/server';
import { dataDirectory, discoveryFile } from './discovery.js';
import { configuration } from './api.js';

/**
 * The board MCP server as an outside harness starts it: with an agent's credential and nothing else but where Paso
 * writes its address. The compiled service and MCP server run for real, against temporary data.
 */
const root = resolve(import.meta.dirname, '../../..');
const entry = join(root, 'apps/mcp/dist/cli.js');
const token = randomBytes(32).toString('base64url');
let testRoot: string;
let discovery: string;
let service: ChildProcess | undefined;
let url: string;

async function startService() {
  let logs = '';
  const child = spawn(process.execPath, [join(root, 'apps/server/dist/cli.js')], { cwd: tmpdir(), stdio: ['ignore', 'pipe', 'pipe'], env: {
    ...process.env, PASO_PORT: '0', PASO_DATA_DIR: join(testRoot, 'projects'), PASO_RUNS_DIR: join(testRoot, 'runs'), PASO_SESSION_TOKEN: token,
    PASO_DISCOVERY_FILE: '', PASO_CLIENTS_PATH: join(testRoot, 'clients.json'),
    PASO_WORKSPACES_PATH: join(testRoot, 'workspaces.json'), PASO_HARNESS_REGISTRY_PATH: join(testRoot, 'harnesses.json'),
    PASO_AGENT_WORKDIR: join(testRoot, 'agent-workspace'), PASO_AGENT_SESSIONS_PATH: join(testRoot, 'agent-sessions.json'),
  } });
  service = child;
  child.stderr!.on('data', (bytes) => { logs += bytes.toString(); });
  url = await new Promise<string>((done, reject) => {
    const timer = setTimeout(() => reject(new Error(`Compiled service startup timed out. ${logs}`)), 10_000);
    child.stdout!.on('data', (bytes) => {
      logs += bytes.toString();
      const match = /Paso listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(logs);
      if (match) { clearTimeout(timer); done(match[1]); }
    });
  });
}
async function stopService(signal: 'SIGTERM' | 'SIGKILL' = 'SIGTERM') {
  if (service?.pid && service.exitCode === null && service.signalCode === null) {
    const exited = once(service, 'exit');
    service.kill(signal);
    await exited;
  }
  service = undefined;
}
async function app<T = { error?: { code: string } }>(path: string, method = 'GET', body?: unknown, revision?: string): Promise<T> {
  const response = await fetch(`${url}${path}`, { method, headers: {
    Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(revision ? { 'If-Match': `"${revision}"` } : {}),
  }, body: body ? JSON.stringify(body) : undefined });
  return (response.status === 204 ? null : await response.json()) as T;
}
/** What Settings gives: a credential, and how to start this MCP server. */
async function credential(name: string) {
  return app<{ client: { id: string }; token: string; setup: { command: string; args: string[]; env: Record<string, string> } }>('/api/clients', 'POST', { name });
}
async function connect(clientToken: string, env: Record<string, string> = { PASO_DISCOVERY_FILE: discovery }) {
  // As a harness starts it: no session token and no service address in its environment.
  const transport = new StdioClientTransport({ command: process.execPath, args: [entry], cwd: tmpdir(), stderr: 'pipe', env: { PATH: process.env.PATH ?? '', HOME: homedir(), PASO_CLIENT_TOKEN: clientToken, ...env } });
  const client = new Client({ name: 'outside-harness-test', version: '1.0.0' });
  await client.connect(transport);
  return { client, transport, close: async () => { await client.close(); await transport.close(); } };
}
async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  return await client.callTool({ name, arguments: args }) as CallToolResult;
}
async function value<T>(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await call(client, name, args);
  expect(result.isError, JSON.stringify(result)).not.toBe(true);
  return JSON.parse((result.content[0] as { text: string }).text) as T;
}
const text = (result: CallToolResult) => (result.content[0] as { text: string }).text;
async function waitFor<T>(read: () => Promise<T | undefined>, what: string) {
  const end = Date.now() + 10_000;
  for (;;) {
    const found = await read();
    if (found) return found;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 50));
  }
}

beforeAll(async () => {
  testRoot = await mkdtemp(join(tmpdir(), 'paso-outside-mcp-'));
  discovery = join(testRoot, 'service.json');
  await startService();
  await app('/api/projects', 'POST', { id: 'physics', name: 'Física' });
  await app('/api/projects/physics/scenes', 'POST', { id: 'forces', name: 'Forces' });
  await app('/api/projects/physics/scenes/forces/steps', 'POST', { id: 'forces-1', title: 'Gravity' });
}, 20_000);
afterAll(async () => {
  await stopService();
  if (testRoot) await rm(testRoot, { recursive: true, force: true });
});

describe('the board MCP server started by an outside harness', () => {
  it('finds Paso through its file, offers the tools to ask without IDs, and works as one undoable session', async () => {
    const { token: clientToken, setup } = await credential('Claude Code');
    // The service's CLI was given a data folder that is not the default one, so the configuration names its file.
    expect(setup).toMatchObject({ command: process.execPath, args: [entry], env: { PASO_DISCOVERY_FILE: discovery } });
    const agent = await connect(clientToken, setup.env);
    try {
      const { tools } = await agent.client.listTools();
      expect(tools.map((tool) => tool.name).sort()).toEqual(['list_projects', 'read_project', 'read_scene', 'read_step', 'create_scene', 'create_step', 'duplicate_step', 'update_step', 'delete_step', 'add_elements', 'update_elements', 'delete_elements', 'get_step_image', 'get_open_board', 'create_loose_diagram'].sort());
      expect(tools.every((tool) => tool.inputSchema.additionalProperties === false)).toBe(true);

      // What the person has open, as the app reports it.
      expect(await value(agent.client, 'get_open_board')).toMatchObject({ open: null });
      await app('/api/view', 'PUT', { projectId: 'physics', sceneId: 'forces', stepId: 'forces-1' });
      expect(await value(agent.client, 'get_open_board')).toEqual({ open: expect.objectContaining({ projectName: 'Física', sceneName: 'Forces', stepNumber: 1, stepTitle: 'Gravity' }) });

      // A scene in a project named the way the person names it, with several steps.
      const scene = await value<{ projectId: string; document: { id: string } }>(agent.client, 'create_scene', { projectName: 'física', name: 'Torque' });
      expect(scene.projectId).toBe('physics');
      const first = await value<{ document: { id: string }; revision: string }>(agent.client, 'create_step', { projectId: 'physics', sceneId: scene.document.id, title: 'Lever' });
      await value(agent.client, 'add_elements', { projectId: 'physics', sceneId: scene.document.id, stepId: first.document.id, revision: first.revision, elements: [
        { type: 'rectangle', id: 'beam', x: 0, y: 0, label: 'Beam' }, { type: 'ellipse', id: 'pivot', x: 300, y: 0, label: 'Pivot' },
        { type: 'arrow', id: 'beam-pivot', fromId: 'beam', toId: 'pivot' },
      ] });
      const read = await value<{ revision: string }>(agent.client, 'read_step', { projectId: 'physics', sceneId: scene.document.id, stepId: first.document.id });
      await value(agent.client, 'duplicate_step', { projectId: 'physics', sceneId: scene.document.id, stepId: first.document.id, revision: read.revision, title: 'Force' });
      expect(text(await call(agent.client, 'create_scene', { projectName: 'Chemistry', name: 'x' }))).toContain('PROJECT_NOT_FOUND');
      expect(text(await call(agent.client, 'create_scene', { name: 'x' }))).toContain('INVALID_INPUT');

      const [running] = (await app<{ runs: Array<{ id: string; status: string; label: string }> }>('/api/projects/physics/runs')).runs;
      expect(running).toMatchObject({ status: 'running', label: expect.stringMatching(/^external:.+:Claude Code$/) });
    } finally { await agent.close(); }

    // The harness let go of the server: the session ends at once, and one undo takes back everything it did.
    const finished = await waitFor(async () => {
      const { runs } = await app<{ runs: Array<{ id: string; status: string; changes: { createdScenes: unknown[]; createdSteps: unknown[] } }> }>('/api/projects/physics/runs');
      return runs[0]?.status === 'finished' ? runs[0] : undefined;
    }, 'the session to end');
    expect(finished.changes.createdScenes).toHaveLength(1);
    expect(finished.changes.createdSteps).toHaveLength(2);
    const { plan } = await app<{ plan: { confirmationToken: string } }>(`/api/projects/physics/runs/${finished.id}/undo`);
    await app(`/api/projects/physics/runs/${finished.id}/undo`, 'POST', { confirm: plan.confirmationToken });
    expect((await app<{ document: { sceneIds: string[] } }>('/api/projects/physics')).document.sceneIds).toEqual(['forces']);
  }, 30_000);

  it('creates a loose diagram, ready to draw in', async () => {
    const { token: clientToken } = await credential('Codex');
    const agent = await connect(clientToken);
    try {
      const loose = await value<{ projectId: string; sceneId: string; stepId: string; revision: string }>(agent.client, 'create_loose_diagram', { name: 'Napkin sketch' });
      expect(loose.projectId).toBe('_loose');
      await value(agent.client, 'add_elements', { projectId: '_loose', sceneId: loose.sceneId, stepId: loose.stepId, revision: loose.revision, elements: [{ type: 'text', id: 'hello', x: 0, y: 0, text: 'Hello' }] });
      expect((await app<{ document: { name: string } }>(`/api/projects/_loose/scenes/${loose.sceneId}`)).document.name).toBe('Napkin sketch');
    } finally { await agent.close(); }
  }, 20_000);

  it('can do nothing else, and nothing after its credential is revoked', async () => {
    const { client, token: clientToken } = await credential('Cursor');
    const agent = await connect(clientToken);
    try {
      // Outside the tools: a raw request with the same credential is refused by the service.
      const raw = await fetch(`${url}/api/projects`, { method: 'POST', headers: { Authorization: `Bearer ${clientToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Not allowed' }) });
      expect(raw.status).toBe(403);
      expect((await value<{ projects: unknown[] }>(agent.client, 'list_projects')).projects).toHaveLength(1);
      await app(`/api/clients/${client.id}`, 'DELETE');
      const refused = await call(agent.client, 'create_step', { projectId: 'physics', sceneId: 'forces' });
      expect(refused.isError).toBe(true);
      expect(text(refused)).toContain("UNAUTHORIZED. Paso doesn't accept this agent's credential");
      expect(text(refused)).not.toContain(clientToken);
    } finally { await agent.close(); }
  }, 20_000);

  it('rejects tools promptly after an abrupt shutdown and follows Paso to its next port', async () => {
    const { token: clientToken } = await credential('agy');
    const agent = await connect(clientToken);
    let staleConnections = 0;
    const oldPort = createServer((socket) => { staleConnections += 1; socket.destroy(); });
    try {
      expect((await value<{ projects: unknown[] }>(agent.client, 'list_projects')).projects).toHaveLength(1);
      const before = url;
      const published = await readFile(discovery, 'utf8');
      await stopService('SIGKILL');
      expect(await readFile(discovery, 'utf8')).toBe(published);

      // Reuse the old port to check that MCP ignores the stale address and give Paso a different port on restart.
      oldPort.listen(Number(new URL(before).port), '127.0.0.1');
      await once(oldPort, 'listening');
      for (const [name, args] of [['list_projects', {}], ['get_open_board', {}], ['create_scene', { projectName: 'Física', name: 'x' }], ['create_loose_diagram', { name: 'x' }]] as const) {
        const started = Date.now();
        const result = await call(agent.client, name, args);
        expect(result.isError).toBe(true);
        expect(text(result)).toContain('PASO_NOT_RUNNING. Open Paso to use its board tools.');
        expect(Date.now() - started).toBeLessThan(2000);
      }
      await startService();
      expect(url).not.toBe(before);
      expect(JSON.parse(await readFile(discovery, 'utf8'))).toMatchObject({ url });
      expect((await value<{ projects: unknown[] }>(agent.client, 'list_projects')).projects).toHaveLength(1);
      expect(staleConnections).toBe(0);
    } finally {
      await new Promise<void>((done) => { oldPort.close(() => done()); });
      await agent.close();
    }
  }, 30_000);

  // Node terminates child processes abruptly on Windows even when asked to send SIGTERM.
  it.skipIf(process.platform === 'win32')('removes the discovery file on a clean CLI shutdown', async () => {
    const { token: clientToken } = await credential('Clean shutdown');
    const agent = await connect(clientToken);
    try {
      expect(existsSync(discovery)).toBe(true);
      await stopService();
      expect(existsSync(discovery)).toBe(false);
      const result = await call(agent.client, 'list_projects');
      expect(result.isError).toBe(true);
      expect(text(result)).toContain('PASO_NOT_RUNNING. Open Paso to use its board tools.');
    } finally { await agent.close(); }
  }, 20_000);

  it('refuses a malformed credential before starting, and agrees with the service on the default file', () => {
    expect(() => configuration({ PASO_CLIENT_TOKEN: 'paso-client.short' })).toThrow('not a Paso agent credential');
    expect(() => configuration({ PASO_CLIENT_TOKEN: `paso-client.${'a'.repeat(16)}.${'b'.repeat(43)}`, PASO_SESSION_TOKEN: 'x'.repeat(32) })).toThrow('not both');
    const config = configuration({ PASO_CLIENT_TOKEN: `paso-client.${'a'.repeat(16)}.${'b'.repeat(43)}` });
    expect(config).toMatchObject({ discoveryFile: discoveryFile({}) });
    expect(config.serviceUrl).toBeUndefined();
    for (const platform of ['darwin', 'win32', 'linux'] as const) {
      for (const env of [{}, { APPDATA: 'C:\\Users\\a\\AppData\\Roaming', XDG_DATA_HOME: '/x/share' }, { PASO_DATA_DIR: '/data/projects' }]) {
        expect(dataDirectory({ platform, env, home: '/home/a' })).toBe(serviceDataDirectory({ platform, env, home: '/home/a' }));
      }
    }
  });
});
