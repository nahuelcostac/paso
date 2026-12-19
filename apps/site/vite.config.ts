import { defineConfig } from 'vite';
import { brandFaviconHref, brandMark, brandMarkLayout } from '@paso/shared';

/** The site lives at the root of https://heypaso.com/ (GitHub Pages with a custom domain, .github/workflows/site.yml). */
export const SITE_BASE = '/';

/** Paso's mark, drawn from @paso/shared as the app's sidebar draws it. Its colours come from the theme (site.css). */
function brandMarkMarkup() {
  const mark = brandMarkLayout();
  return `<svg class="brand__mark" width="${mark.size}" height="${mark.size}" viewBox="0 0 ${mark.size} ${mark.size}" aria-hidden="true">` +
    `<rect class="brand__tile" x="${mark.tile.x}" y="${mark.tile.y}" width="${mark.tile.size}" height="${mark.tile.size}" rx="${mark.tile.radius}"/>` +
    `<path class="brand__step" d="${mark.step.d}" transform="${mark.step.transform}" stroke-width="${brandMark.strokeWidth}" stroke-linecap="${brandMark.strokeLinecap}" stroke-linejoin="${brandMark.strokeLinejoin}" fill="none"/>` +
    '</svg>';
}

export default defineConfig({
  base: SITE_BASE,
  build: { target: 'es2022', assetsInlineLimit: 0 },
  server: { host: '127.0.0.1', port: 4317, strictPort: true },
  preview: { host: '127.0.0.1', port: 4318, strictPort: true },
  plugins: [{
    name: 'paso-site-brand',
    transformIndexHtml(html) {
      return {
        html: html.replaceAll('<!--brand-mark-->', brandMarkMarkup()),
        tags: [{ tag: 'link', attrs: { rel: 'icon', type: 'image/svg+xml', href: brandFaviconHref() }, injectTo: 'head' }],
      };
    },
  }],
});
