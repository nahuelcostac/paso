import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { validateProjectTree, type Step } from '@paso/shared';
import { formatBytes } from '../../../web/src/lib/format';
import { agentSource } from '../../scripts/demo-source.mjs';
import { agentRuns, readProject, readRecord, replay } from '../../scripts/replay.mjs';
import { PAGE_ES } from '../i18n-es';
import { SCENARIOS, SCENARIOS_ES, scenariosFor } from './content';
import { boardAfter, plan, runLength, type Timeline } from './run';

const site = join(import.meta.dirname, '../..');
// A Windows checkout has CRLF line endings.
const read = (path: string) => readFileSync(join(site, path), 'utf8').replace(/\r\n/g, '\n');
const json = <T>(path: string) => JSON.parse(read(path)) as T;
const timeline = (id: string) => json<Timeline>(`src/agent/timelines/${id}.json`);
const BOARD_TOOLS = ['read_scene', 'read_step', 'create_scene', 'create_step', 'duplicate_step', 'update_step', 'add_elements', 'update_elements', 'delete_elements'];
/** A stored step, without what changes on every run: revisions, times, seeds and the IDs the service gives labels and formulas. */
const comparable = (step: Step) => JSON.stringify({
  ...step, revision: undefined, createdAt: undefined, updatedAt: undefined,
  elements: step.elements.filter((element) => !element.isDeleted).map((element) => ({ ...element, seed: undefined, versionNonce: undefined, updated: undefined, version: undefined })),
  files: Object.fromEntries(Object.entries(step.files).map(([id, { path, mimeType }]) => [id, { path, mimeType }])),
}).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'id');

describe('the agent demo', () => {
  it('has the four requests of the task in each language, each with a recorded run', () => {
    const ids = ['scratch', 'steps', 'file', 'image'];
    expect(SCENARIOS.map((scenario) => scenario.id)).toEqual(ids);
    expect(SCENARIOS_ES.map((scenario) => scenario.id)).toEqual(ids);
    for (const lang of ['en', 'es'] as const) expect(agentRuns.filter((run) => run.lang === lang).map((run) => run.scenario)).toEqual(ids);
    expect(read('index.html').match(/name="agent-request" value="(\w+)"/g)?.map((input) => input.split('"')[3])).toEqual(ids);
    expect(read('index.html')).toContain('A recorded demo: no model runs on this page');
    expect(PAGE_ES['agent.note']).toContain('Una demo grabada: en esta página no se ejecuta ningún modelo');
    // The options on the page are the requests' names, in both languages.
    expect(SCENARIOS.map((scenario) => scenario.label)).toEqual(ids.map((id) => read('index.html').match(new RegExp(`value="${id}"[^>]*/><span[^>]*>([^<]+)<`))?.[1]));
    expect(SCENARIOS_ES.map((scenario) => scenario.label)).toEqual(ids.map((id) => PAGE_ES[`agent.req.${id}`]));
  });

  it('plays the same run in Spanish, with only the words changed', async () => {
    for (const run of agentRuns.filter((item) => item.lang === 'es')) {
      const english = agentRuns.find((item) => item.lang === 'en' && item.scenario === run.scenario)!;
      const shape = (record: { calls: Array<{ tool: string; arguments: Record<string, unknown> }> }) => record.calls.map(({ tool, arguments: args }) => ({
        tool, stepId: args.stepId, sceneId: args.sceneId, ids: (args.elements as Array<{ id?: string }> | undefined)?.map((element) => element.id) ?? args.ids,
      }));
      expect(shape(await readRecord(run.calls)), run.id).toEqual(shape(await readRecord(english.calls)));
      // The same beats, so the agent's words fall between the same calls.
      const beats = (lang: 'en' | 'es') => scenariosFor(lang).find((item) => item.id === run.scenario)!.script.map((entry) => 'say' in entry ? 'say' : entry.calls);
      expect(beats('es'), run.id).toEqual(beats('en'));
    }
  });

  for (const run of agentRuns) {
    describe(run.id, () => {
      const scenario = scenariosFor(run.lang).find((item) => item.id === run.scenario)!;
      const record = json<{ start?: string; setup?: unknown; calls: Array<{ tool: string; arguments: Record<string, unknown> & { revision?: string }; result: { revision?: string } }> }>(run.calls);
      const recorded = timeline(run.id);

      it('plays every call of its record, at a pace a visitor can watch', () => {
        const beats = plan(scenario, recorded);
        expect(beats.filter((beat) => beat.kind === 'call')).toHaveLength(record.calls.length);
        expect(beats[beats.length - 1]).toMatchObject({ kind: 'say' });
        expect(runLength(beats)).toBeGreaterThan(5_000);
        expect(runLength(beats)).toBeLessThan(45_000);
      });

      it('was recorded with board tools only, each write following from an earlier call', () => {
        const seen = new Set<string>();
        for (const call of record.calls) {
          expect(BOARD_TOOLS).toContain(call.tool);
          if (call.arguments.revision !== undefined) expect(seen.has(call.arguments.revision), call.tool).toBe(true);
          if (call.result.revision) seen.add(call.result.revision);
        }
        // A new scene needs a project to put it in: one request to the service, as the app makes one.
        expect(Boolean(record.setup) !== Boolean(record.start)).toBe(true);
      });

      it('was drawn from this record (run render:agent after changing it)', async () => {
        expect(recorded.source).toBe(await agentSource(run.calls));
        expect(recorded.calls.map((call) => call.tool)).toEqual(record.calls.map((call) => call.tool));
      });

      it('starts from its scene and ends with the scene in the repository', async () => {
        const start = record.start ? await readProject(join(site, record.start)) : undefined;
        expect(recorded.start.steps.map((step) => step.id)).toEqual(start?.scenes[0].steps.map((step) => step.id) ?? []);
        const result = await readProject(join(site, run.result));
        const tree = validateProjectTree(result);
        expect(tree.scenes).toHaveLength(1);
        const [{ scene, steps }] = tree.scenes;
        const end = boardAfter(recorded, recorded.calls.length);
        expect(end.scene).toBe(scene.name);
        expect(end.steps.map(({ id, title }) => ({ id, title }))).toEqual(steps.map(({ id, title }) => ({ id: id, title: title ?? '' })));
        for (const step of steps) {
          expect(step.elements.some((element) => element.isDeleted)).toBe(false);
          for (const file of Object.values(step.files)) expect(existsSync(join(site, run.result, file.path)), file.path).toBe(true);
        }
      });

      it('has every drawing it shows, in both themes, and no other', () => {
        const boards = [recorded.start, ...recorded.calls.flatMap((call) => call.board ? [call.board] : [])];
        const layers = new Set(boards.flatMap((board) => board.steps.flatMap((step) => step.layers)));
        for (const layer of layers) {
          expect(layer).toMatch(/^(agent|demo)\/[\w-]+\/[\w-]+$/);
          for (const theme of ['light', 'dark']) {
            const svg = read(`public/${layer}.${theme}.svg`);
            expect(svg.startsWith('<svg')).toBe(true);
            // A drawing can't load anything: fonts and pictures are inside the file.
            expect(svg).not.toMatch(/(?:href|src)="(?!data:|#)/);
            expect(svg).not.toMatch(/url\((?!["']?(?:data:|#))/);
          }
        }
        const own = [...layers].filter((layer) => layer.startsWith(`agent/${run.id}/`)).flatMap((layer) => [`${layer.split('/')[2]}.dark.svg`, `${layer.split('/')[2]}.light.svg`]);
        expect(readdirSync(join(site, 'public/agent', run.id)).sort()).toEqual(own.sort());
      });

      it('lands each change on a step the run shows', () => {
        recorded.calls.forEach((call, index) => {
          if (!call.board || !call.stepId) return;
          expect(call.board.steps.map((step) => step.id), `call ${index + 1}`).toContain(call.stepId);
        });
      });
    });
  }

  for (const [lang, folder] of [['en', 'batteries'], ['es', 'batteries-es']] as const) {
    it(`attaches the steps it changes, as the scene numbers and names them (${lang})`, async () => {
      const steps = scenariosFor(lang).find((scenario) => scenario.id === 'steps')!;
      const { scenes: [{ scene, steps: stored }] } = await readProject(join(site, `demo/${folder}`));
      expect(steps.target).toEqual({ number: 1, name: scene.name });
      for (const item of steps.attachments) {
        if (item.kind !== 'step') throw new Error('Only steps are attached to this request');
        expect(item.scene).toBe(scene.name);
        expect(stored[item.number - 1]).toMatchObject({ id: item.stepId, title: item.title });
      }
      // Only the attached steps change: the other six are the same files.
      const changed = new Set(steps.attachments.map((item) => item.kind === 'step' && item.stepId));
      for (const step of stored) {
        const path = `scenes/${scene.id}/steps/${step.id}.json`;
        expect(read(`agent/${folder}/${path}`) === read(`demo/${folder}/${path}`), step.id).toBe(!changed.has(step.id));
      }
    });

    it(`attaches a small handout and a small photo that ship with the site (${lang})`, () => {
      const handout = scenariosFor(lang).find((scenario) => scenario.id === 'file')!.attachments[0];
      const photo = scenariosFor(lang).find((scenario) => scenario.id === 'image')!.attachments[0];
      if (handout.kind !== 'document' || photo.kind !== 'image') throw new Error('Wrong attachments');
      const pdf = readFileSync(join(site, 'public', handout.href));
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(handout.size).toBe(formatBytes(statSync(join(site, 'public', handout.href)).size));
      const jpeg = readFileSync(join(site, 'public', photo.src));
      expect([jpeg[0], jpeg[1], jpeg[2]]).toEqual([0xff, 0xd8, 0xff]);
      for (const file of [pdf, jpeg]) expect(file.length).toBeLessThan(100 * 1024);
      expect(handout.name).toBe(handout.href.split('/').pop());
      expect(photo.name).toBe(photo.src.split('/').pop());
    });
  }
});

describe('the recorded runs', () => {
  for (const run of agentRuns) {
    it(`${run.id} replays through the board tools into the scene in ${run.result}`, async () => {
      const record = await readRecord(run.calls);
      const { folder, close } = await replay(record);
      try {
        const expected = await readProject(join(site, run.result));
        const made = await readProject(folder);
        expect(made.project.sceneIds).toEqual(expected.project.sceneIds);
        const [want] = expected.scenes;
        const [got] = made.scenes;
        expect(got.scene.stepIds).toEqual(want.scene.stepIds);
        want.steps.forEach((step, index) => expect(comparable(got.steps[index]), step.id).toBe(comparable(step)));
      } finally { await close(); }
    }, 60_000);
  }
});
