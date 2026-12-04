import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { PREVIOUS_CAMERA, resolveStepCamera, validateProjectTree, type Scene, type Step } from '@paso/shared';
import { demoSource } from '../scripts/demo-source.mjs';
import type { DemoDeck } from './deck';

const site = join(import.meta.dirname, '..');
const root = join(site, '../..');
// A Windows checkout has CRLF line endings.
const read = (path: string) => readFileSync(join(site, path), 'utf8').replace(/\r\n/g, '\n');
const json = <T>(path: string) => JSON.parse(read(path)) as T;
const slugs = readdirSync(join(site, 'demo'), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();

function tree(slug: string) {
  const project = json<{ sceneIds: string[] }>(`demo/${slug}/project.json`);
  const scenes = project.sceneIds.map((sceneId) => {
    const scene = json<Scene>(`demo/${slug}/scenes/${sceneId}/scene.json`);
    return { scene, steps: scene.stepIds.map((id) => json<Step>(`demo/${slug}/scenes/${sceneId}/steps/${id}.json`)) };
  });
  return validateProjectTree({ project, scenes });
}

describe('the demo scenes', () => {
  it('are the three scenes, two of them on the page', () => {
    expect(slugs).toEqual(['batteries', 'ecg', 'model-vs-agent']);
    const main = read('src/main.ts');
    expect(main).toContain("decks/model-vs-agent.json");
    expect(main).toContain("decks/batteries.json");
    // The ECG is the end of the next task's walkthrough: in the repository, not yet on the page.
    expect(main).not.toContain('ecg');
    expect(read('index.html')).not.toContain('ecg');
  });

  for (const slug of slugs) {
    describe(slug, () => {
      const project = tree(slug);
      const [{ scene, steps }] = project.scenes;
      const deck = json<DemoDeck>(`src/decks/${slug}.json`);

      it('is a valid Paso project with one scene, its images in it and no deleted elements', () => {
        expect(project.scenes).toHaveLength(1);
        for (const step of steps) {
          expect(step.elements.some((element) => element.isDeleted)).toBe(false);
          for (const file of Object.values(step.files)) expect(existsSync(join(site, 'demo', slug, file.path)), file.path).toBe(true);
        }
      });

      it('was drawn from these files with this Excalidraw (run the render after changing them)', async () => {
        expect(deck.source).toBe(await demoSource(join(site, 'demo', slug)));
        expect(deck.name).toBe(scene.name);
        expect(deck.steps.map(({ id, title }) => ({ id, title }))).toEqual(steps.map(({ id, title }) => ({ id, title })));
        deck.steps.forEach((step, index) => {
          const kept = resolveStepCamera(steps, index);
          expect(step.camera).toEqual(kept?.camera ?? null);
          expect(step.keepsPrevious).toBe(steps[index].camera === PREVIOUS_CAMERA);
          expect(step.text.length).toBeGreaterThan(0);
        });
      });

      it('has a drawing of every step in both themes, and nothing else', () => {
        const drawings = readdirSync(join(site, 'public/demo', slug)).sort();
        expect(drawings).toEqual(steps.flatMap((step) => [`${step.id}.dark.svg`, `${step.id}.light.svg`]).sort());
        for (const name of drawings) {
          const svg = read(`public/demo/${slug}/${name}`);
          expect(svg.startsWith('<svg')).toBe(true);
          // An image can't load anything: fonts and pictures are inside the file.
          expect(svg).not.toMatch(/(?:href|src)="(?!data:|#)/);
          expect(svg).not.toMatch(/url\((?!["']?(?:data:|#))/);
          expect(svg).toContain('@font-face');
        }
      });
    });
  }

  it('are in English: the translated scene keeps no Spanish words', () => {
    const words = JSON.stringify(tree('model-vs-agent').scenes[0].steps.map((step) => [step.title, step.speakerNotes, step.elements.map((element) => element.text)]));
    for (const spanish of ['contexto', 'modelo', 'herramienta', 'resultado', 'siguiente', 'ventana', 'agente', 'bucle']) expect(words.toLowerCase()).not.toContain(spanish);
  });
});

describe('the page', () => {
  const html = read('index.html');

  it('loads nothing from another site', () => {
    const loads = [...html.matchAll(/<(?:script|link|img|source)\b[^>]*?(?:src|href)="([^"]+)"/g)].filter(([tag]) => !/rel="(?:canonical|alternate)"/.test(tag)).map(([, url]) => url);
    expect(loads.length).toBeGreaterThan(0);
    for (const url of loads) expect(url).not.toMatch(/^(?:https?:)?\/\//);
    expect(read('src/site.css')).not.toMatch(/url\(["']?(?:https?:)?\/\//);
    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/\sstyle="/);
  });

  it('links the downloads to the latest release, the source and the licence', () => {
    for (const platform of ['mac', 'windows']) {
      expect(html).toMatch(new RegExp(`href="https://github.com/nahuelcostac/paso/releases/latest" data-platform="${platform}"`));
    }
    expect(html).toContain('>Source on GitHub<');
    expect(html).toContain('href="https://github.com/nahuelcostac/paso/blob/main/LICENSE"');
    expect(html).toContain('Designed and built by Nahuel Costa');
  });

  it('has a share image and a summary for language models', () => {
    expect(html).toContain('<meta property="og:image" content="https://nahuelcostac.github.io/paso/og.png" />');
    const png = readFileSync(join(site, 'public/og.png'));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    expect(read('public/llms.txt')).toMatch(/^# Paso\n\n> /);
  });
});

describe('the record of how the ECG was drawn', () => {
  type Call = { tool: string; arguments: Record<string, unknown> & { revision?: string }; result: { revision: string } };
  const record = json<{ setup: { method: string; path: string; body: { id: string; name: string } }; calls: Call[] }>('demo/ecg-tool-calls.json');
  const token = randomBytes(32).toString('base64url');
  let home: string;
  let service: ChildProcess;
  let client: Client;

  it('uses only board tools, and each write follows from an earlier one', () => {
    expect(record.setup).toEqual({ method: 'POST', path: '/api/projects', body: { id: 'ecg', name: 'ECG' }, note: expect.any(String) });
    const seen = new Set<string>();
    for (const call of record.calls) {
      expect(['create_scene', 'create_step', 'duplicate_step', 'update_step', 'add_elements', 'update_elements', 'delete_elements']).toContain(call.tool);
      expect(call.arguments.projectId).toBe('ecg');
      if (call.arguments.revision !== undefined) expect(seen.has(call.arguments.revision), call.tool).toBe(true);
      seen.add(call.result.revision);
    }
  });

  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), 'paso-site-ecg-'));
    service = spawn(process.execPath, [join(root, 'apps/server/dist/cli.js')], { cwd: home, stdio: ['ignore', 'pipe', 'pipe'], env: {
      PATH: process.env.PATH, PASO_PORT: '0', PASO_SESSION_TOKEN: token, PASO_DATA_DIR: join(home, 'projects'), PASO_RUNS_DIR: join(home, 'runs'),
      PASO_WORKSPACES_PATH: join(home, 'workspaces.json'), PASO_AGENT_SESSIONS_PATH: join(home, 'sessions'), PASO_AGENT_WORKDIR: join(home, 'workdir'),
      PASO_CLIENTS_PATH: join(home, 'clients.json'), PASO_DISCOVERY_FILE: join(home, 'service.json'),
    } });
    let logs = '';
    const url = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`The service did not start: ${logs}`)), 10_000);
      service.stderr!.on('data', (bytes) => { logs += bytes.toString(); });
      service.stdout!.on('data', (bytes) => {
        logs += bytes.toString();
        const match = /Paso listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(logs);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
    });
    const made = await fetch(`${url}${record.setup.path}`, { method: record.setup.method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(record.setup.body) });
    expect(made.status).toBe(201);
    client = new Client({ name: 'paso-site-test', version: '1.0.0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(root, 'apps/mcp/dist/cli.js')], cwd: home, stderr: 'ignore',
      env: { PATH: process.env.PATH ?? '', PASO_SERVICE_URL: url, PASO_SESSION_TOKEN: token } }));
  }, 20_000);

  afterAll(async () => {
    await client?.close();
    if (service && service.exitCode === null && service.signalCode === null) { const closed = once(service, 'exit'); service.kill('SIGTERM'); await closed; }
    if (home) await rm(home, { recursive: true, force: true });
  });

  it('replays through the board tools into the scene on the page', async () => {
    const revisions = new Map<string, string>();
    for (const { tool, arguments: args, result } of record.calls) {
      const sent = args.revision === undefined ? args : { ...args, revision: revisions.get(args.revision) };
      const reply = await client.callTool({ name: tool, arguments: sent }) as CallToolResult;
      const text = (reply.content[0] as { text: string }).text;
      expect(reply.isError, `${tool}: ${text}`).not.toBe(true);
      revisions.set(result.revision, JSON.parse(text).revision);
    }
    // Labels and formulas get new IDs from the service on each run; everything else is the same drawing.
    const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
    const comparable = (step: Step) => JSON.stringify({
      ...step, revision: undefined, createdAt: undefined, updatedAt: undefined,
      elements: step.elements.filter((element) => !element.isDeleted).map((element) => ({ ...element, seed: undefined, versionNonce: undefined, updated: undefined, version: undefined })),
      files: Object.fromEntries(Object.entries(step.files).map(([id, { path, mimeType }]) => [id, { path, mimeType }])),
    }).replace(uuid, 'id');
    const expected = tree('ecg').scenes[0];
    const scene = JSON.parse(((await client.callTool({ name: 'read_scene', arguments: { projectId: 'ecg', sceneId: expected.scene.id } }) as CallToolResult).content[0] as { text: string }).text);
    expect(scene.document?.stepIds ?? scene.scene?.stepIds ?? scene.steps?.map((step: { id: string }) => step.id)).toEqual(expected.scene.stepIds);
    for (const step of expected.steps) {
      const stored = JSON.parse(readFileSync(join(home, 'projects/ecg/scenes', expected.scene.id, 'steps', `${step.id}.json`), 'utf8')) as Step;
      expect(comparable(stored), step.id).toBe(comparable(step));
    }
  }, 60_000);
});
