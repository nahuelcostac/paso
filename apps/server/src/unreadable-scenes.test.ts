import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startServer } from './server.js';

type Service = Awaited<ReturnType<typeof startServer>>;
const token = 'unreadable-scene-test-token-with-at-least-32-characters';
let root: string;
let dataDir: string;
let service: Service;
const loose = '/api/projects/_loose';

const start = async () => {
  service = await startServer({
    dataDir, workspacesPath: join(root, 'app', 'workspaces.json'), runsDir: join(root, 'app', 'runs'),
    port: 0, sessionToken: token, pollIntervalMs: 50, openFolder: async () => {},
    agent: { workDir: join(root, 'app', 'agent-workspace'), sessionsPath: join(root, 'app', 'agent-sessions.json') },
    harnessRegistryPath: join(root, 'app', 'harnesses.json'),
  });
};
async function api<T = any>(path: string, method = 'GET', input?: unknown, revision?: string) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const response = await fetch(`${service.url}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(revision ? { 'If-Match': `"${revision}"` } : {}) },
    body: input === undefined ? undefined : JSON.stringify(input),
  });
  return { status: response.status, data: (response.status === 204 ? null : await response.json()) as T };
}
const element = (id: string) => ({ id, type: 'rectangle', version: 1, versionNonce: 1, isDeleted: false });

/** A scene with two steps, made through the API, so it is valid. */
async function scene(projectPath: string, id: string, name: string) {
  expect((await api(`${projectPath}/scenes`, 'POST', { id, name })).status).toBe(201);
  for (const step of ['one', 'two']) {
    expect((await api(`${projectPath}/scenes/${id}/steps`, 'POST', { id: `${id}-${step}`, elements: [element('comb_t')] })).status).toBe(201);
  }
}
/** What a script writing straight to disk might do: the second step gets two elements with the same ID. */
async function breakStep(folder: string, sceneId: string) {
  const file = join(dataDir, folder, 'scenes', sceneId, 'steps', `${sceneId}-two.json`);
  const step = JSON.parse(await readFile(file, 'utf8'));
  step.elements = [element('comb_t'), element('comb_t')];
  await writeFile(file, `${JSON.stringify(step, null, 2)}\n`);
  return file;
}
const names = (scenes: Array<{ document: { name: string } }>) => scenes.map(({ document }) => document.name);

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'paso-unreadable-')));
  dataDir = join(root, 'app', 'projects');
  await start();
});
afterEach(async () => {
  await service.close();
  await rm(root, { recursive: true, force: true });
});

describe('a loose diagram whose files are not valid', () => {
  beforeEach(async () => {
    await scene(loose, 'alpha', 'Alfa');
    await scene(loose, 'broken', 'Roto');
    await scene(loose, 'gamma', 'Gamma');
  });

  it('is listed apart with its reason, and the other diagrams still list and open', async () => {
    await breakStep('.loose', 'broken');
    expect((await api(loose)).status).toBe(200);
    const listed = await api(`${loose}/scenes`);
    expect(listed.status).toBe(200);
    expect(names(listed.data.scenes)).toEqual(['Alfa', 'Gamma']);
    expect(listed.data.unreadable).toEqual([{ id: 'broken', name: 'Roto', message: 'Step 2: Duplicate element ID "comb_t" within a step.' }]);
    expect((await api(`${loose}/scenes/alpha`)).status).toBe(200);
    expect((await api(`${loose}/scenes/gamma/steps`)).data.steps).toHaveLength(2);
    expect((await api(`${loose}/scenes/gamma/steps/gamma-one`)).status).toBe(200);
  });

  it('cannot be opened, edited or moved, and its files are never rewritten', async () => {
    const file = await breakStep('.loose', 'broken');
    const before = await readFile(file, 'utf8');
    for (const [path, method, input] of [
      [`${loose}/scenes/broken`, 'GET', undefined],
      [`${loose}/scenes/broken/steps`, 'GET', undefined],
      [`${loose}/scenes/broken/steps/broken-one`, 'GET', undefined],
      [`${loose}/scenes/broken`, 'PATCH', { name: 'Arreglado' }],
      [`${loose}/scenes/broken/steps`, 'POST', {}],
      [`${loose}/scenes/broken`, 'DELETE', undefined],
    ] as const) {
      const answer = await api(path, method, input, 'any');
      expect(answer.status, `${method} ${path}`).toBe(422);
      expect(answer.data.error.code).toBe('SCENE_UNREADABLE');
      expect(answer.data.error.message).toContain('Duplicate element ID "comb_t"');
    }
    expect((await api('/api/projects', 'POST', { id: 'target', name: 'Proyecto' })).status).toBe(201);
    expect((await api(`${loose}/scenes/broken/move`, 'POST', { projectId: 'target' }, 'any')).status).toBe(422);
    expect(await readFile(file, 'utf8')).toBe(before);
    expect(existsSync(join(dataDir, 'target', 'scenes', 'broken'))).toBe(false);
  });

  it('keeps its place and its files while the other diagrams change', async () => {
    const file = await breakStep('.loose', 'broken');
    const before = await readFile(file, 'utf8');
    const sceneIds = async () => JSON.parse(await readFile(join(dataDir, '.loose', 'project.json'), 'utf8')).sceneIds as string[];

    // A new diagram, a saved step, a reorder that does not name it and a deleted diagram all leave it be.
    expect((await api(`${loose}/scenes`, 'POST', { id: 'delta', name: 'Delta' })).status).toBe(201);
    expect(await sceneIds()).toEqual(['alpha', 'broken', 'gamma', 'delta']);
    const step = (await api(`${loose}/scenes/alpha/steps/alpha-one`)).data;
    expect((await api(`${loose}/scenes/alpha/steps/alpha-one`, 'PUT', { ...step.document, title: 'Nuevo' }, step.revision)).status).toBe(200);
    const project = (await api(loose)).data;
    const reordered = await api(`${loose}/scenes`, 'PUT', { ids: ['delta', 'gamma', 'alpha'] }, project.revision);
    expect(reordered.status).toBe(200);
    expect(reordered.data.document.sceneIds).toEqual(['delta', 'gamma', 'alpha', 'broken']);
    const gamma = (await api(`${loose}/scenes/gamma`)).data;
    expect((await api(`${loose}/scenes/gamma`, 'DELETE', undefined, gamma.revision)).status).toBe(204);
    expect(await sceneIds()).toEqual(['delta', 'alpha', 'broken']);

    // A new diagram or step cannot take its IDs.
    expect((await api(`${loose}/scenes`, 'POST', { id: 'broken', name: 'Otro' })).status).toBe(409);
    expect((await api(`${loose}/scenes/alpha/steps`, 'POST', { id: 'broken-one' })).status).toBe(409);

    expect(await readFile(file, 'utf8')).toBe(before);
    expect(existsSync(join(dataDir, '.loose', 'scenes', 'broken', 'scene.json'))).toBe(true);
    expect(existsSync(join(dataDir, '.loose', 'scenes', 'broken', 'steps', 'broken-one.json'))).toBe(true);

    // Repaired by hand, it is back.
    const fixed = JSON.parse(before);
    fixed.elements = [element('comb_t')];
    await writeFile(file, `${JSON.stringify(fixed, null, 2)}\n`);
    const listed = await api(`${loose}/scenes`);
    expect(names(listed.data.scenes)).toEqual(['Delta', 'Alfa', 'Roto']);
    expect(listed.data.unreadable).toEqual([]);
  });

  it('reports a scene file that cannot be parsed, or a scene folder that is missing, by scene', async () => {
    await writeFile(join(dataDir, '.loose', 'scenes', 'broken', 'scene.json'), '{ not json');
    await rm(join(dataDir, '.loose', 'scenes', 'gamma'), { recursive: true });
    const listed = await api(`${loose}/scenes`);
    expect(listed.status).toBe(200);
    expect(names(listed.data.scenes)).toEqual(['Alfa']);
    expect(listed.data.unreadable.map(({ id }: { id: string }) => id)).toEqual(['broken', 'gamma']);
    expect(listed.data.unreadable[0].message).toMatch(/^scene\.json: /);
    expect(listed.data.unreadable[1]).toEqual({ id: 'gamma', message: 'The scene folder is missing.' });
  });

  it('marks the later of two scenes that clash with each other', async () => {
    const copy = JSON.parse(await readFile(join(dataDir, '.loose', 'scenes', 'alpha', 'steps', 'alpha-one.json'), 'utf8'));
    await writeFile(join(dataDir, '.loose', 'scenes', 'gamma', 'steps', 'alpha-one.json'), `${JSON.stringify(copy, null, 2)}\n`);
    const sceneFile = join(dataDir, '.loose', 'scenes', 'gamma', 'scene.json');
    const gamma = JSON.parse(await readFile(sceneFile, 'utf8'));
    gamma.stepIds.push('alpha-one');
    await writeFile(sceneFile, `${JSON.stringify(gamma, null, 2)}\n`);
    const listed = await api(`${loose}/scenes`);
    expect(names(listed.data.scenes)).toEqual(['Alfa', 'Roto']);
    expect(listed.data.unreadable).toEqual([{ id: 'gamma', name: 'Gamma', message: 'Clashes with another scene: Step 3: Duplicate document ID "alpha-one".' }]);
  });

  it('still makes the whole reserved project unreadable when its own project.json is broken', async () => {
    await writeFile(join(dataDir, '.loose', 'project.json'), '{ not json');
    expect((await api(loose)).status).toBe(422);
    expect((await api(`${loose}/scenes`)).data.error.code).toBe('INVALID_PROJECT');
  });
});

describe('a project with one scene whose files are not valid', () => {
  it('is listed and opens, with that scene marked instead of the whole project', async () => {
    expect((await api('/api/projects', 'POST', { id: 'p', name: 'Proyecto' })).status).toBe(201);
    await scene('/api/projects/p', 'first', 'Primera');
    await scene('/api/projects/p', 'second', 'Segunda');
    await breakStep('p', 'second');
    const projects = (await api('/api/projects')).data.projects;
    expect(projects).toHaveLength(1);
    expect(projects[0].error).toBeUndefined();
    expect(projects[0].document.sceneIds).toEqual(['first', 'second']);
    const listed = await api('/api/projects/p/scenes');
    expect(names(listed.data.scenes)).toEqual(['Primera']);
    expect(listed.data.unreadable).toEqual([{ id: 'second', name: 'Segunda', message: 'Step 2: Duplicate element ID "comb_t" within a step.' }]);
    expect((await api('/api/projects/p/scenes/first/steps')).status).toBe(200);
    expect((await api('/api/projects/p/scenes/second/steps')).status).toBe(422);
    // Renaming the project keeps the scene in its list.
    const project = (await api('/api/projects/p')).data;
    const renamed = await api('/api/projects/p', 'PATCH', { name: 'Renombrado' }, project.revision);
    expect(renamed.status).toBe(200);
    expect(renamed.data.document.sceneIds).toEqual(['first', 'second']);
  });
});
