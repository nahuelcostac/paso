import type { Lang } from './i18n';

/** Each language's trailer, poster and captions, in public/trailer/. Nothing downloads until the visitor presses play. */
export const TRAILER_FILES = (lang: Lang) => ({
  video: `trailer/paso-trailer-${lang}.mp4`,
  poster: `trailer/poster-${lang}.jpg`,
  captions: `trailer/captions-${lang}.vtt`,
});

const CAPTION_LABELS: Record<Lang, string> = { en: 'English', es: 'Español' };

/**
 * The trailer of the page's language: its poster with a play button, then the video with the browser's own controls.
 * A language change swaps the video and its captions and goes back to the poster. The video is set by its src, never
 * with load(): Chromium downloads a video that load() is called on even with preload="none".
 */
export function mountTrailer(root: HTMLElement, base: string, lang: Lang) {
  const video = root.querySelector<HTMLVideoElement>('video')!;
  const play = root.querySelector<HTMLButtonElement>('[data-trailer-play]')!;
  const start = () => {
    play.hidden = true;
    video.controls = true;
    void video.play()?.catch(() => { /* the browser's controls stay to play it from */ });
    video.focus();
  };
  play.addEventListener('click', start);
  video.addEventListener('play', () => { play.hidden = true; video.controls = true; });

  const setLang = (next: Lang) => {
    if (video.dataset.lang === next) return;
    const files = TRAILER_FILES(next);
    if (!video.paused) video.pause();
    video.dataset.lang = next;
    video.controls = false;
    play.hidden = false;
    video.poster = base + files.poster;
    video.src = base + files.video;
    const track = document.createElement('track');
    track.kind = 'captions';
    track.srclang = next;
    track.label = CAPTION_LABELS[next];
    track.src = base + files.captions;
    video.replaceChildren(track);
  };
  setLang(lang);
  return { setLang };
}
