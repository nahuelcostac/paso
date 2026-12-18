import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PREVIOUS_CAMERA, resolveStepCamera, validateProjectTree, type Scene, type Step } from '@paso/shared';
import { demoSource } from '../scripts/demo-source.mjs';
import type { DemoDeck } from './deck';

const site = join(import.meta.dirname, '..');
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
  it('are the two scenes of the player, in English and in Spanish', () => {
    expect(slugs).toEqual(['batteries', 'batteries-es', 'model-vs-agent', 'model-vs-agent-es']);
    const main = read('src/main.ts');
    for (const slug of ['model-vs-agent', 'batteries']) expect(main).toContain(`decks/${slug}.json`);
    for (const slug of ['model-vs-agent-es', 'batteries-es']) expect(read('src/es.ts')).toContain(`decks/${slug}.json`);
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

  for (const slug of ['model-vs-agent', 'batteries']) {
    it(`have ${slug} in Spanish: the same scene and drawing, with only the words changed`, () => {
      const [english] = tree(slug).scenes;
      const [spanish] = tree(`${slug}-es`).scenes;
      expect(spanish.scene.stepIds).toEqual(english.scene.stepIds);
      spanish.steps.forEach((step, index) => {
        const other = english.steps[index];
        expect(step.camera, step.id).toEqual(other.camera);
        expect(step.title, step.id).not.toBe(other.title);
        // Every element is still there, and only text moves or changes size: a shape keeps its place.
        expect(step.elements.map(({ id, type }) => ({ id, type })), step.id).toEqual(other.elements.map(({ id, type }) => ({ id, type })));
        step.elements.forEach((element, at) => { if (element.type !== 'text') expect([element.x, element.y], `${step.id} ${element.id}`).toEqual([other.elements[at].x, other.elements[at].y]); });
      });
      const words = JSON.stringify(spanish.steps.map((step) => [step.title, step.elements.map((element) => element.text)])).toLowerCase();
      for (const english of [' the ', ' and ', ' of ', 'electrons', 'charger', 'context window', 'the harness']) expect(words).not.toContain(english);
    });
  }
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

  it('links each download to its installer and keeps the source and licence links', () => {
    const installers = { mac: 'Paso-0.1.0-arm64.dmg', windows: 'Paso-Setup-0.1.0-x64.exe' };
    for (const [platform, installer] of Object.entries(installers)) {
      expect(html).toContain(`href="https://github.com/nahuelcostac/paso/releases/download/v0.1.0/${installer}" data-platform="${platform}"`);
    }
    expect(html).toContain('>Source on GitHub<');
    expect(html).toContain('href="https://github.com/nahuelcostac/paso/blob/main/LICENSE"');
    expect(html).toContain('By <a href="https://nahuelcosta.com">Nahuel Costa</a>');
  });

  it('names https://heypaso.com/ as its address, and nothing on the old one', () => {
    expect(html).toContain('<link rel="canonical" href="https://heypaso.com/" />');
    expect(html).toContain('<meta property="og:url" content="https://heypaso.com/" />');
    expect(html).toContain('<link rel="alternate" type="text/plain" href="/llms.txt"');
    expect(read('public/llms.txt')).toContain('[Website](https://heypaso.com/)');
    for (const file of ['index.html', 'public/llms.txt', 'README.md', '../../README.md']) {
      expect(read(file), file).not.toMatch(/github\.io|["(]\/paso\//);
    }
  });

  it('has a share image and a summary for language models', () => {
    expect(html).toContain('<meta property="og:image" content="https://heypaso.com/og-heart.png" />');
    const png = readFileSync(join(site, 'public/og-heart.png'));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    expect(read('public/llms.txt')).toMatch(/^# Paso\n\n> /);
  });
});
