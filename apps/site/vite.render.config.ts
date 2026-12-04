import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { excalifontFallback } from '../../scripts/excalifont-fallback';

/** The headless renderer of the demo's drawings (render/), built only by `pnpm --filter @paso/site render`. */
export default defineConfig({
  root: resolve(import.meta.dirname, 'render'),
  base: '/',
  logLevel: 'warn',
  define: { 'process.env.IS_PREACT': JSON.stringify('false') },
  build: {
    target: 'es2022', emptyOutDir: true, chunkSizeWarningLimit: 4096,
    rollupOptions: {
      output: {
        // As in apps/web/vite.config.ts: Excalidraw's subsetting worker and the entry share this helper module, and
        // the entry cannot run in a worker.
        manualChunks(id) { if (id.includes('/@excalidraw/excalidraw/dist/prod/chunk-SRAX5OIU.js')) return 'excalidraw-runtime-helpers'; },
      },
    },
  },
  plugins: [excalifontFallback()],
});
