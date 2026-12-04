// @vitest-environment jsdom
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startServer } from '@paso/server';
import { App } from './App';
import type { Draft, Recovery } from './editor/step-store';
import type { AgentSetup, ClientConfig, ExternalSession, RunSummary } from './lib/api';
import { harnessConfigs } from './lib/agent-config';
import { outsideAt, outsideRun } from './components/OutsideAgent';

vi.mock('./editor/StepCanvas', () => import('./editor/canvas-stand-in'));
vi.mock('./editor/use-thumbnails', () => ({ useThumbnails: () => ({ svgs: {}, titles: {} }) }));
vi.setConfig({ testTimeout: 30_000 });
const memory = (): Recovery => { const drafts = new Map<string, Draft>(); return { read: async (key) => drafts.get(key), write: async (key, draft) => { drafts.set(key, structuredClone(draft)); }, remove: async (key) => { drafts.delete(key); } }; };

const unix: AgentSetup = {
  command: '/Applications/Paso.app/Contents/MacOS/Paso', args: ['/Applications/Paso.app/Contents/Resources/app/mcp/cli.mjs'],
  env: { ELECTRON_RUN_AS_NODE: '1' }, built: true, discoverable: true, movable: false, platform: 'darwin',
};
const secret = 'paso-client.abcdefghijklmnop.' + 'x'.repeat(43);

describe('the configuration Settings gives for each harness', () => {
  it('starts the installed MCP with the credential, quoted for the shell', () => {
    const configs = harnessConfigs({ ...unix, args: ['/Users/ana maría/Paso/mcp/cli.mjs'] }, secret);
    expect(configs.map((config) => config.id)).toEqual(['claude', 'codex', 'cursor', 'agy', 'other']);
    const text = (id: string, index = 0) => configs.find((config) => config.id === id)!.snippets[index].text;
    expect(text('claude')).toBe(
      `claude mcp add --scope user paso -e PASO_CLIENT_TOKEN=${secret} -e ELECTRON_RUN_AS_NODE=1 -- /Applications/Paso.app/Contents/MacOS/Paso '/Users/ana maría/Paso/mcp/cli.mjs'`,
    );
    expect(text('codex')).toBe(
      `codex mcp add paso --env PASO_CLIENT_TOKEN=${secret} --env ELECTRON_RUN_AS_NODE=1 -- /Applications/Paso.app/Contents/MacOS/Paso '/Users/ana maría/Paso/mcp/cli.mjs'`,
    );
    expect(text('codex', 1)).toBe([
      '[mcp_servers.paso]',
      'command = "/Applications/Paso.app/Contents/MacOS/Paso"',
      'args = ["/Users/ana maría/Paso/mcp/cli.mjs"]',
      `env = { PASO_CLIENT_TOKEN = "${secret}", ELECTRON_RUN_AS_NODE = "1" }`,
    ].join('\n'));
    // Antigravity reads its options before the server's name.
    expect(text('agy')).toMatch(/^agy mcp add --env PASO_CLIENT_TOKEN=\S+ --env ELECTRON_RUN_AS_NODE=1 paso \/Applications/);
    expect(JSON.parse(text('cursor'))).toEqual({ mcpServers: { paso: {
      command: '/Applications/Paso.app/Contents/MacOS/Paso', args: ['/Users/ana maría/Paso/mcp/cli.mjs'],
      env: { PASO_CLIENT_TOKEN: secret, ELECTRON_RUN_AS_NODE: '1' },
    } } });
    expect(configs.find((config) => config.id === 'cursor')!.snippets[0].where).toContain('~/.cursor/mcp.json');
    expect(JSON.parse(text('other'))).toEqual(JSON.parse(text('cursor')).mcpServers.paso);
  });

  it('quotes for Windows and names Windows paths there, and carries a discovery file that is not the default', () => {
    const configs = harnessConfigs({
      command: 'C:\\Users\\Ana\\AppData\\Local\\Programs\\Paso\\Paso.exe', args: ['C:\\Users\\Ana\\AppData\\Local\\Programs\\Paso\\resources\\app\\mcp\\cli.mjs'],
      env: { ELECTRON_RUN_AS_NODE: '1', PASO_DISCOVERY_FILE: 'D:\\Mis datos\\service.json' }, built: true, discoverable: true, movable: false, platform: 'win32',
    }, secret);
    const claude = configs.find((config) => config.id === 'claude')!.snippets[0].text;
    expect(claude).toContain('-e "PASO_DISCOVERY_FILE=D:\\Mis datos\\service.json"');
    expect(claude).toContain('-- C:\\Users\\Ana\\AppData\\Local\\Programs\\Paso\\Paso.exe C:\\Users');
    expect(configs.find((config) => config.id === 'codex')!.snippets[1].where).toBe('Or add it to %USERPROFILE%\\.codex\\config.toml');
  });
});

describe('which outside agent the open board shows', () => {
  const run = (over: Partial<RunSummary>): RunSummary => ({
    id: 'run-1', projectId: 'p', status: 'finished', label: 'external:c1c1c1c1c1c1c1c1:Claude Code', startedAt: '2026-12-04T10:00:00.000Z',
    changes: { createdScenes: [{ id: 's1', currentStatus: 'present' }], createdSteps: [{ id: 'a', sceneId: 's1', currentStatus: 'present' }], modifiedSteps: [], orderChanged: { project: true, sceneIds: [] } },
    ...over,
  } as unknown as RunSummary);

  it('finds a session on the project, or on the loose diagram that is open', () => {
    const sessions: ExternalSession[] = [{ id: 'e1', clientId: 'c1', name: 'Codex', projectId: '_loose', sceneId: 'd2', startedAt: '', lastActiveAt: '', runs: [{ projectId: '_loose', runId: 'r' }] }];
    expect(outsideAt(sessions, '_loose')?.id).toBe('e1');
    expect(outsideAt(sessions, '_loose', 'd1')).toBeUndefined();
    expect(outsideAt(sessions, '_loose', 'd2')?.id).toBe('e1');
    expect(outsideAt(sessions, 'p')).toBeUndefined();
    // An agent that has only read is not working there, wherever it reads.
    const reading: ExternalSession[] = [{ ...sessions[0], projectId: 'p', sceneId: 's', runs: [] }];
    expect(outsideAt(reading, 'p')).toBeUndefined();
    // One that changed this project and now reads another is still at work here.
    expect(outsideAt([{ ...sessions[0], projectId: 'q', runs: [{ projectId: 'p', runId: 'r' }] }], 'p')?.id).toBe('e1');
  });

  it('offers to undo only an outside agent\'s last run that was not closed, and in a loose diagram only one that touched it', () => {
    expect(outsideRun([run({})], [])?.id).toBe('run-1');
    expect(outsideRun([run({})], ['run-1'])).toBeUndefined();
    expect(outsideRun([run({ label: 'Draw a cell' })], [])).toBeUndefined();
    expect(outsideRun([run({})], [], 's1')?.id).toBe('run-1');
    expect(outsideRun([run({})], [], 'other')).toBeUndefined();
  });
});

/** Settings › “Connect an agent…” and the outside agent's notice, against a real service on a temporary data folder. */
type Service = Awaited<ReturnType<typeof startServer>>;
const token = 'connect-web-test-session-token-with-32-chars';
const patience = { timeout: 5000 };
let service: Service;
let testRoot: string;
let config: ClientConfig;

async function call(path: string, method = 'GET', body?: unknown, bearer = token, session?: string) {
  const response = await fetch(`${service.url}${path}`, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json', ...(session ? { 'X-Paso-Client-Session': session } : {}) },
  });
  return { status: response.status, body: response.status === 204 ? null : await response.json() };
}

beforeEach(async () => {
  testRoot = await mkdtemp(join(tmpdir(), 'paso-web-connect-'));
  await mkdir(join(testRoot, 'projects'));
  window.history.replaceState(null, '', '/');
  window.localStorage.clear();
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  service = await startServer({
    dataDir: join(testRoot, 'projects'), port: 0, sessionToken: token, allowedOrigins: [window.location.origin], pollIntervalMs: 100,
    discoveryPath: join(testRoot, 'service.json'), harnessDetection: { searchPaths: [], loginShell: false },
  });
  config = { baseUrl: service.url, token };
});
afterEach(async () => {
  cleanup();
  await service.close();
  await rm(testRoot, { recursive: true, force: true });
});

const openConnect = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(within(screen.getByRole('toolbar', { name: 'Workspace controls' })).getByRole('button', { name: 'Settings' }));
  await user.click(within(await screen.findByRole('menu', { name: 'Settings' })).getByRole('menuitem', { name: 'Connect an agent…' }));
  return screen.findByRole('dialog', { name: 'Connect an agent' }, patience);
};

describe('Settings › Connect an agent…', () => {
  it('creates a named credential, shows its configuration once, and renames and revokes it', async () => {
    const user = userEvent.setup();
    await call('/api/projects', 'POST', { id: 'p', name: 'Física' });
    render(<App config={config} recovery={memory()} />);
    await screen.findByRole('button', { name: /^Física/ }, patience);
    const dialog = within(await openConnect(user));
    expect(await dialog.findByText('No agent is connected yet.', {}, patience)).toBeInTheDocument();

    await user.type(dialog.getByLabelText('New agent'), 'Claude Code en el portátil');
    await user.click(dialog.getByRole('button', { name: 'Connect' }));
    expect(await dialog.findByRole('heading', { name: 'Set up “Claude Code en el portátil”' }, patience)).toBeInTheDocument();
    const command = dialog.getByLabelText('Claude Code command').textContent!;
    const credential = /PASO_CLIENT_TOKEN=(paso-client\.[\w-]{16}\.[\w-]{43})/.exec(command)?.[1];
    expect(credential).toBeDefined();
    expect(command).toMatch(/^claude mcp add --scope user paso /);
    // A discovery file other than the default one goes with it.
    expect(command).toContain(`PASO_DISCOVERY_FILE=${join(testRoot, 'service.json')}`);
    expect(dialog.getByText(/This is the only time the credential is shown/)).toBeInTheDocument();

    // The credential works for the board tools, and for nothing else.
    expect((await call('/api/projects', 'GET', undefined, credential)).status).toBe(200);
    expect((await call('/api/clients', 'GET', undefined, credential)).status).toBe(403);

    // The harness chosen is remembered.
    await user.click(dialog.getByRole('radio', { name: 'Codex' }));
    expect(dialog.getByLabelText('Codex command')).toHaveTextContent(/^codex mcp add paso --env PASO_CLIENT_TOKEN=/);
    expect(dialog.getByLabelText('Codex configuration')).toHaveTextContent('[mcp_servers.paso]');
    expect(window.localStorage.getItem('paso.connect-harness')).toBe('codex');

    // Done: the credential is gone from the screen, and the agent is listed.
    await user.click(dialog.getByRole('button', { name: 'Done' }));
    expect(screen.queryByText(credential!)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain(credential);
    const list = within(dialog.getByRole('region', { name: 'Connected agents' }));
    expect(list.getByText('Claude Code en el portátil')).toBeInTheDocument();
    expect(list.getByText(/^Added .* · not used yet$/)).toBeInTheDocument();

    // A name that is taken is said, and the row stays in rename.
    await user.type(dialog.getByLabelText('New agent'), 'Codex');
    await user.click(dialog.getByRole('button', { name: 'Connect' }));
    await user.click(await dialog.findByRole('button', { name: 'Done' }, patience));
    await user.click(list.getByRole('button', { name: 'Rename Claude Code en el portátil' }));
    const field = list.getByLabelText('New name for Claude Code en el portátil');
    await user.clear(field);
    await user.type(field, 'codex{Enter}');
    expect(await list.findByRole('alert', {}, patience)).toHaveTextContent(/already/i);
    await user.clear(field);
    await user.type(field, 'Claude Code{Enter}');
    await waitFor(() => expect(list.getByText('Claude Code')).toBeInTheDocument(), patience);
    expect((await call('/api/clients')).body.clients.map((client: { name: string }) => client.name).sort()).toEqual(['Claude Code', 'Codex']);

    // Revoking asks first; then the credential no longer works.
    await user.click(list.getByRole('button', { name: 'Revoke Claude Code' }));
    const confirm = within(list.getByRole('group', { name: 'Revoke Claude Code' }));
    expect(confirm.getByText(/It can no longer use your boards/)).toBeInTheDocument();
    await user.click(confirm.getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(list.queryByText('Claude Code')).not.toBeInTheDocument(), patience);
    expect((await call('/api/projects', 'GET', undefined, credential)).status).toBe(401);
    expect(list.getByText('Codex')).toBeInTheDocument();
  });
});

describe('an outside agent on the open board', () => {
  it('reports what is open, shows the agent at work, and undoes its session in one action', async () => {
    const user = userEvent.setup();
    await call('/api/projects', 'POST', { id: 'p', name: 'Física' });
    await call('/api/projects/p/scenes', 'POST', { id: 'intro', name: 'Introducción' });
    await call('/api/projects/p/scenes/intro/steps', 'POST', { id: 'intro-1' });
    const { body: { token: credential } } = await call('/api/clients', 'POST', { name: 'Codex' });
    window.history.replaceState(null, '', '#/p/canvas/intro/intro-1');
    render(<App config={config} recovery={memory()} />);
    await screen.findByTestId('canvas', {}, patience);

    // The open board, as an outside agent reads it.
    await waitFor(async () => expect((await call('/api/view', 'GET', undefined, credential)).body).toMatchObject({
      open: { kind: 'project', projectId: 'p', projectName: 'Física', sceneId: 'intro', sceneName: 'Introducción', sceneNumber: 1, stepId: 'intro-1', stepNumber: 1, stepCount: 1 },
    }), patience);

    // While it only reads, it is not shown as working.
    expect((await call('/api/projects/p/scenes/intro/steps/intro-1', 'GET', undefined, credential, 'session-1')).status).toBe(200);
    await waitFor(async () => expect((await call('/api/external-sessions')).body.sessions).toContainEqual(expect.objectContaining({ projectId: 'p', stepId: 'intro-1', runs: [] })), patience);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(screen.queryByRole('status', { name: /Outside agent/ })).not.toBeInTheDocument();

    // It creates a scene with two steps: the board shows who is working, and where.
    const created = await call('/api/projects/p/scenes', 'POST', { id: 'ondas', name: 'Ondas' }, credential, 'session-1');
    expect(created.status).toBe(201);
    await call('/api/projects/p/scenes/ondas/steps', 'POST', { id: 'ondas-1' }, credential, 'session-1');
    await call('/api/projects/p/scenes/ondas/steps', 'POST', { id: 'ondas-2' }, credential, 'session-1');
    const working = await screen.findByRole('status', { name: 'Outside agent working' }, patience);
    // Its scene arrives with the project's next refresh.
    await waitFor(() => expect(working).toHaveTextContent('“Codex” is working on Ondas'), patience);
    expect(within(working).getByRole('button', { name: 'Go to step 2 of scene 2' })).toBeInTheDocument();

    // “Finish” ends its session; what it did can be undone in one action.
    await user.click(within(working).getByRole('button', { name: 'Finish' }));
    const done = await screen.findByRole('status', { name: 'Outside agent finished' }, patience);
    expect(done).toHaveTextContent('“Codex” made 3 changes');
    await user.click(within(done).getByRole('button', { name: 'Undo' }));
    const undo = within(await screen.findByRole('alertdialog', { name: 'Undo this run?' }, patience));
    await user.click(undo.getByRole('button', { name: 'Undo run' }));
    await waitFor(async () => expect((await call('/api/projects/p')).body.document.sceneIds).toEqual(['intro']), patience);
    await waitFor(() => expect(screen.queryByRole('status', { name: 'Outside agent finished' })).not.toBeInTheDocument(), patience);

    // A second session's notice can be closed without undoing.
    await call('/api/projects/p/scenes/intro/steps', 'POST', { id: 'intro-2' }, credential, 'session-2');
    await call('/api/client-session', 'DELETE', undefined, credential, 'session-2');
    const notice = await screen.findByRole('status', { name: 'Outside agent finished' }, patience);
    expect(notice).toHaveTextContent('“Codex” made 1 change');
    await user.click(within(notice).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('status', { name: /Outside agent/ })).not.toBeInTheDocument();
    expect((await call('/api/projects/p/scenes/intro')).body.document.stepIds).toEqual(['intro-1', 'intro-2']);
  });
});
