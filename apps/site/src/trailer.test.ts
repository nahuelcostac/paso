// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { LANGS } from './i18n';
import { mountTrailer, TRAILER_FILES } from './trailer';

const site = join(import.meta.dirname, '..');
// A Windows checkout has CRLF line endings.
const read = (path: string) => readFileSync(join(site, path), 'utf8').replace(/\r\n/g, '\n');
const cues = (vtt: string) => [...vtt.matchAll(/^(\d\d:\d\d:\d\d\.\d{3}) --> (\d\d:\d\d:\d\d\.\d{3})$/gm)]
  .map(([, start, end]) => [start, end].map((time) => time.split(':').reduce((total, part) => total * 60 + Number(part), 0)));

function frame() {
  const root = document.createElement('div');
  root.innerHTML = '<video preload="none"></video><button type="button" data-trailer-play>Play</button>';
  const video = root.querySelector('video')!;
  video.load = vi.fn();
  video.play = vi.fn(() => Promise.resolve());
  return { root, video, play: root.querySelector('button')! };
}
const src = (element: HTMLVideoElement) => element.getAttribute('src');

describe('the trailer', () => {
  it('has a video, a poster and captions in each language, small enough for the page', () => {
    for (const lang of LANGS) {
      const files = TRAILER_FILES(lang);
      for (const path of Object.values(files)) expect(existsSync(join(site, 'public', path)), path).toBe(true);
      expect(statSync(join(site, 'public', files.video)).size).toBeLessThan(12 * 1024 * 1024);
      expect(statSync(join(site, 'public', files.poster)).size).toBeLessThan(200 * 1024);
    }
  });

  it('has captions in order, inside the video, with as many lines in English as in Spanish', () => {
    const counts = LANGS.map((lang) => {
      const vtt = read(join('public', TRAILER_FILES(lang).captions));
      expect(vtt.startsWith('WEBVTT\n')).toBe(true);
      const times = cues(vtt);
      for (const [index, [start, end]] of times.entries()) {
        expect(end).toBeGreaterThan(start);
        if (index > 0) expect(start).toBeGreaterThanOrEqual(times[index - 1][1]);
        expect(end).toBeLessThanOrEqual(86.9);
      }
      return times.length;
    });
    expect(new Set(counts).size).toBe(1);
  });

  it('is allowed to play from the page itself, and from nowhere else', () => {
    const policy = read('index.html').match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] ?? '';
    expect(policy).toContain("media-src 'self';");
    // Nothing downloads until play is pressed, and the browser's own controls come with it.
    expect(read('index.html')).toMatch(/<video class="trailer__video" playsinline preload="none" aria-labelledby="trailer-title"><\/video>/);
  });

  it('shows the trailer of the page language and swaps it, captions included, when the language changes', () => {
    const { root, video: element } = frame();
    const trailer = mountTrailer(root, '/paso/', 'es');
    expect(element.poster).toMatch(/\/paso\/trailer\/poster-es\.jpg$/);
    expect(src(element)).toBe('/paso/trailer/paso-trailer-es.mp4');
    expect(element.querySelector('track')?.getAttribute('src')).toBe('/paso/trailer/captions-es.vtt');
    expect(element.querySelector('track')?.srclang).toBe('es');
    expect(element.querySelector('track')?.label).toBe('Español');

    trailer.setLang('en');
    expect(src(element)).toBe('/paso/trailer/paso-trailer-en.mp4');
    expect(element.querySelector('track')?.srclang).toBe('en');
    expect(element.querySelectorAll('track')).toHaveLength(1);
    // load() would make Chromium download the video before anyone presses play.
    expect(element.load).not.toHaveBeenCalled();

    // The same language again leaves the video alone, so a trailer that is playing keeps playing.
    element.setAttribute('data-playing', '');
    trailer.setLang('en');
    expect(element.hasAttribute('data-playing')).toBe(true);
    expect(src(element)).toBe('/paso/trailer/paso-trailer-en.mp4');
  });

  it('plays from its button, then hands over to the browser controls; a new language goes back to the poster', () => {
    const { root, video, play } = frame();
    const trailer = mountTrailer(root, '/paso/', 'en');
    expect(video.controls).toBe(false);
    expect(play.hidden).toBe(false);

    play.click();
    expect(video.play).toHaveBeenCalledTimes(1);
    expect(video.controls).toBe(true);
    expect(play.hidden).toBe(true);

    trailer.setLang('es');
    expect(video.controls).toBe(false);
    expect(play.hidden).toBe(false);
  });
});
