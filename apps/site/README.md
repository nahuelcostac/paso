# Website

`apps/site` is the one-page site at [heypaso.com](https://heypaso.com/): what Paso is, the downloads, and a demo that steps through two scenes with Present's own framing. Run `pnpm --filter @paso/site dev` to work on it. It needs no service: the demo scenes are project folders in [demo/](demo/README.md), drawn ahead of time by the app's own exporter in both themes. After changing a scene, or upgrading Excalidraw, draw them again and commit the result (a test fails until you do):

```sh
pnpm build
PASO_RENDER_BROWSER=/absolute/path/to/chromium pnpm --filter @paso/site render
```

The [Site workflow](../../.github/workflows/site.yml) publishes it on every push to `main` that touches it. GitHub Pages must use **GitHub Actions** as its source (Settings → Pages → Build and deployment), and the custom domain `heypaso.com` is set in Settings → Pages → Custom domain. With that source Pages ignores a `CNAME` file, so the build has none. The agent demo's scenes are in [agent/](agent/README.md).
