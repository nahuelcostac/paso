// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PREVIOUS_CAMERA, type Step } from '@paso/shared';
import { SLIDE_VIEW, slideRegion } from '../../web/src/export/slides';
import { cameraMotion, drawingUrl, placeStep, PLAYER_VIEW, type DemoDeck } from './deck';

const site = join(import.meta.dirname, '..');
const deck = (slug: string) => JSON.parse(readFileSync(join(site, 'src/decks', `${slug}.json`), 'utf8')) as DemoDeck;
/** The demo scene's own steps, as the export reads them: cameras as stored, "previous" included. */
function sceneSteps(slug: string): Step[] {
  const folder = join(site, 'demo', slug);
  const project = JSON.parse(readFileSync(join(folder, 'project.json'), 'utf8'));
  const scene = JSON.parse(readFileSync(join(folder, 'scenes', project.sceneIds[0], 'scene.json'), 'utf8'));
  return scene.stepIds.map((id: string) => JSON.parse(readFileSync(join(folder, 'scenes', scene.id, 'steps', `${id}.json`), 'utf8')));
}
/** The part of the drawing the player shows, worked back from where it puts the drawing and how it zooms the stage. */
function shownRegion(demo: DemoDeck, index: number, viewport = PLAYER_VIEW) {
  const { rect, zoom } = placeStep(demo, index, viewport);
  const [left, top, right] = demo.anchor;
  const unit = rect.width / (right - left);
  return {
    x: left + ((-zoom.x / zoom.scale) - rect.left) / unit,
    y: top + ((-zoom.y / zoom.scale) - rect.top) / unit,
    width: viewport.width / zoom.scale / unit,
    height: viewport.height / zoom.scale / unit,
  };
}

describe('the demo player', () => {
  it('stands for the screen the export frames each slide in', () => {
    expect(PLAYER_VIEW).toEqual(SLIDE_VIEW);
  });

  for (const slug of ['model-vs-agent', 'batteries', 'ecg']) {
    it(`shows each step of ${slug} exactly as Present and the export show it`, () => {
      const demo = deck(slug);
      const steps = sceneSteps(slug);
      expect(demo.steps.map((step) => step.id)).toEqual(steps.map((step) => step.id));
      const exported = { content: demo.content, steps: steps.map((document) => ({ document })) };
      for (const viewport of [PLAYER_VIEW, { width: 390, height: 700 }, { width: 2560, height: 1080 }]) {
        demo.steps.forEach((_, index) => {
          const shown = shownRegion(demo, index, viewport);
          const slide = slideRegion(exported, index, viewport);
          for (const key of ['x', 'y', 'width', 'height'] as const) expect(shown[key]).toBeCloseTo(slide[key], 6);
        });
      }
    });
  }

  it('uses cameras, including ones kept from the step before', () => {
    const steps = sceneSteps('batteries');
    expect(steps.some((step) => step.camera === PREVIOUS_CAMERA)).toBe(true);
    expect(deck('batteries').steps.some((step) => step.keepsPrevious && step.camera)).toBe(true);
  });
});

describe('moving between steps', () => {
  const box = { x: 0, y: 0, width: 100, height: 60 };
  const steps = [null, box, box, { ...box, x: 50 }, null].map((camera, index) => ({ id: `s${index}`, title: '', paper: '#fff', camera, keepsPrevious: false, text: '' }));
  const demo = { steps };

  it('starts in place and stays still on the same step', () => {
    expect(cameraMotion(demo, undefined, 3)).toBe('none');
    expect(cameraMotion(demo, 2, 2)).toBe('none');
  });
  it('does not move between steps that show the same part', () => {
    expect(cameraMotion(demo, 1, 2)).toBe('none');
    expect(cameraMotion(demo, 2, 1)).toBe('none');
  });
  it('glides when the part shown changes, in either direction and across several steps', () => {
    expect(cameraMotion(demo, 0, 1)).toBe('camera');
    expect(cameraMotion(demo, 2, 3)).toBe('camera');
    expect(cameraMotion(demo, 3, 4)).toBe('camera');
    expect(cameraMotion(demo, 4, 0)).toBe('none');
    expect(cameraMotion(demo, 4, 1)).toBe('camera');
  });
});

describe('drawing URLs', () => {
  it('sit under the base path, one per step and theme', () => {
    expect(drawingUrl('/paso/', 'batteries', 'b1-cell', 'dark')).toBe('/paso/demo/batteries/b1-cell.dark.svg');
    expect(drawingUrl('/', 'x', 'a b', 'light')).toBe('/demo/x/a%20b.light.svg');
  });
});
