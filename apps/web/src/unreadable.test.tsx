// @vitest-environment jsdom
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startServer } from '@paso/server';
import { App } from './App';
import type { Draft, Recovery } from './editor/step-store';
import type { ClientConfig } from './lib/api';

// jsdom has no canvas: Excalidraw is a stand-in whose “Draw” button edits the step the way its onChange would.
vi.mock('./editor/StepCanvas', () => import('./editor/canvas-stand-in'));
vi.mock('./editor/use-thumbnails', () => ({ useThumbnails: () => ({ svgs: {}, titles: {} }) }));
vi.setConfig({ testTimeout: 30_000 });
const memory = (): Recovery => { const drafts = new Map<string, Draft>(); return { read: async (key) => drafts.get(key), write: async (key, draft) => { drafts.set(key, structuredClone(draft)); }, remove: async (key) => { drafts.delete(key); } }; };

/** Loose diagrams and scenes whose files aren't valid, against a real local service on a temporary data folder. */
type Service = Awaited<ReturnType<typeof startServer>>;
const token = 'unreadable-web-test-session-token-with-32-chars';
let service: Service;
let testRoot: string;
let dataDir: string;
let config: ClientConfig;
const patience = { timeout: 5000 };

async function call(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${service.url}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return response.status === 204 ? null : response.json();
}
const element = (id: string) => ({ id, type: 'rectangle', version: 1, versionNonce: 1, isDeleted: false });
/** A scene with two steps, made through the API. */
const seedScene = async (projectId: string, id: string, name: string) => {
  await call(`/api/projects/${projectId}/scenes`, 'POST', { id, name });
  for (const step of ['one', 'two']) await call(`/api/projects/${projectId}/scenes/${id}/steps`, 'POST', { id: `${id}-${step}`, elements: [element('comb_t')] });
};
/** What a script writing straight to disk might do: two elements with the same ID in one step. */
const breakStep = async (folder: string, sceneId: string) => {
  const file = join(dataDir, folder, 'scenes', sceneId, 'steps', `${sceneId}-two.json`);
  const step = JSON.parse(await readFile(file, 'utf8'));
  step.elements = [element('comb_t'), element('comb_t')];
  await writeFile(file, `${JSON.stringify(step, null, 2)}\n`);
};
const sidebar = () => screen.getByRole('complementary', { name: 'Projects and diagrams' });

beforeEach(async () => {
  testRoot = await mkdtemp(join(tmpdir(), 'paso-web-unreadable-'));
  dataDir = join(testRoot, 'projects');
  await mkdir(dataDir);
  window.history.replaceState(null, '', '/');
  window.localStorage.clear();
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  service = await startServer({ dataDir, port: 0, sessionToken: token, allowedOrigins: [window.location.origin], pollIntervalMs: 100,
    harnessDetection: { searchPaths: [], loginShell: false } });
  config = { baseUrl: service.url, token };
});
afterEach(async () => {
  cleanup();
  await service.close();
  await rm(testRoot, { recursive: true, force: true });
});

describe('files that are not valid, in the sidebar', () => {
  it('lists the other loose diagrams, which open, and marks the broken one with its reason', async () => {
    const user = userEvent.setup();
    await seedScene('_loose', 'alpha', 'Alfa');
    await seedScene('_loose', 'broken', 'Mezcla rota');
    await seedScene('_loose', 'gamma', 'Gamma');
    await breakStep('.loose', 'broken');
    render(<App config={config} recovery={memory()} />);

    const section = await within(sidebar()).findByRole('region', { name: 'Loose diagrams' }, patience);
    const list = within(section).getByRole('list', { name: 'Loose diagrams' });
    await within(list).findByRole('button', { name: /^Mezcla rota ?, loose diagram, can't be opened: Step 2: Duplicate element ID "comb_t" within a step\.$/ }, patience);
    expect([...list.querySelectorAll('.project__name')].map((name) => name.textContent)).toEqual(['Alfa', 'Gamma', 'Mezcla rota']);
    const broken = within(list).getByRole('button', { name: /^Mezcla rota ?, / });
    expect(broken.closest('.project')).toHaveClass('project--error');
    expect(broken).not.toHaveAttribute('aria-current');

    // A click says why, and opens nothing.
    const before = window.location.hash;
    await user.click(broken);
    const notice = await within(sidebar()).findByRole('alert');
    expect(notice).toHaveTextContent('“Mezcla rota” can\'t be opened: its files aren\'t valid. Step 2: Duplicate element ID "comb_t" within a step.');
    expect(window.location.hash).toBe(before);

    // The others open.
    await user.click(within(list).getByRole('button', { name: /^Gamma ?, loose diagram/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Gamma' }, patience)).toBeInTheDocument();
    await waitFor(() => expect(window.location.hash).toMatch(/^#\/_loose\/canvas\/gamma\/gamma-one$/), patience);
  });

  it('says so in the loose diagrams\' section when their own project file is broken, and keeps the projects', async () => {
    await call('/api/projects', 'POST', { id: 'p', name: 'Proyecto' });
    await seedScene('_loose', 'alpha', 'Alfa');
    await writeFile(join(dataDir, '.loose', 'project.json'), '{ not json');
    render(<App config={config} recovery={memory()} />);

    const section = await within(sidebar()).findByRole('region', { name: 'Loose diagrams' }, patience);
    expect(within(section).getByRole('button', { name: /^Can't be read ?: the loose diagrams' files aren't valid\./ })).toBeInTheDocument();
    expect(within(sidebar()).getByRole('button', { name: /^Proyecto/ })).toBeInTheDocument();
  });

  it('opens a project with a broken scene and marks only that scene', async () => {
    const user = userEvent.setup();
    await call('/api/projects', 'POST', { id: 'p', name: 'Proyecto' });
    await seedScene('p', 'first', 'Primera');
    await seedScene('p', 'second', 'Segunda');
    await breakStep('p', 'second');
    render(<App config={config} recovery={memory()} />);

    const project = await within(sidebar()).findByRole('button', { name: /^Proyecto/ }, patience);
    expect(project.closest('.project')).not.toHaveClass('project--error');
    // The app opens the only project, unfolded.
    const scenes = await within(sidebar()).findByRole('list', { name: 'Scenes of Proyecto' }, patience);
    expect(await within(scenes).findByRole('button', { name: 'Scene 1: Primera' }, patience)).toBeInTheDocument();
    const broken = await within(scenes).findByRole('button', { name: /^Segunda ?, scene, can't be opened: Step 2: Duplicate element ID/ }, patience);
    await user.click(broken);
    expect(await within(sidebar()).findByRole('alert')).toHaveTextContent('“Segunda” can\'t be opened');
    expect(await screen.findByRole('heading', { level: 1, name: 'Proyecto' }, patience)).toBeInTheDocument();
  });
});
