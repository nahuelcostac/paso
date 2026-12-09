# Agent demo

The page's agent demo ([src/agent/](../src/agent/)) plays four recorded runs in a copy of the app's chat. No model runs on the page and nothing is sent anywhere: what the agent says is written in [src/agent/content.ts](../src/agent/content.ts), and what it does comes from a record of real board tool calls.

| Request | Record | Starts from | Ends with | Attachment |
| --- | --- | --- | --- | --- |
| Add steps | [heart-tool-calls.json](heart-tool-calls.json) | [heart-start](heart-start) | [heart](heart) | none |
| Change two steps | [batteries-tool-calls.json](batteries-tool-calls.json) | [demo/batteries](../demo/batteries) | [batteries](batteries) | steps 3 and 5 |
| From a handout | [pack-tool-calls.json](pack-tool-calls.json) | an empty project | [pack](pack) | [battery-packs.pdf](../public/agent/files/battery-packs.pdf) |
| From a sketch | [leads-tool-calls.json](leads-tool-calls.json) | an empty project | [leads](leads) | [einthoven-sketch.jpg](../public/agent/files/einthoven-sketch.jpg) |

The page in Spanish plays the same four requests from Spanish recordings:

| Request | Record | Starts from | Ends with | Attachment |
| --- | --- | --- | --- | --- |
| Añadir pasos | [heart-es-tool-calls.json](heart-es-tool-calls.json) | [heart-start-es](heart-start-es) | [heart-es](heart-es) | none |
| Cambiar dos pasos | [batteries-es-tool-calls.json](batteries-es-tool-calls.json) | [demo/batteries-es](../demo/batteries-es) | [batteries-es](batteries-es) | steps 3 and 5 |
| Desde unos apuntes | [pack-es-tool-calls.json](pack-es-tool-calls.json) | an empty project | [pack-es](pack-es) | [packs-de-baterias.pdf](../public/agent/files/packs-de-baterias.pdf) |
| Desde un boceto | [leads-es-tool-calls.json](leads-es-tool-calls.json) | an empty project | [leads-es](leads-es) | [boceto-einthoven.jpg](../public/agent/files/boceto-einthoven.jpg) |

Each folder here is an ordinary Paso project with one scene ([docs/data-format.md](../../../docs/data-format.md)); copy one into Paso's projects folder to open it. Deleted elements and unused images are not kept.

## How they were made

All four were drawn by an AI agent through Paso's board tools ([docs/mcp.md](../../../docs/mcp.md)), on a running Paso service with its own temporary data folder, and every call was recorded with its arguments and the revision it returned. The handout and the sketch were made for the demo: the PDF printed from an HTML page, the photo a drawing on squared paper rendered and saved as a JPEG. Both are original.

**Add steps** starts from a heart and an ECG trace in colour, one step made for the site and the trailer by a script rather than through the board tools: they can't draw lines, so the agent builds on the drawing rather than making it. It was recorded from Claude Code (Opus 5.5) with the arguments the app gives it (`claudeArguments` in apps/server), the board tools behind a proxy that logged each call. The record leaves out one `get_step_image` call: no browser was set up for image previews, so it failed, and it only reads. Its Spanish run is the same calls with the words in Spanish, played through the board tools to get its own revisions.

**Change two steps** starts from [demo/batteries](../demo/batteries), also drawn by a script, and was recorded the same way, with steps 3 and 5 attached to the request as the app attaches them. This time the board tools had a browser for image previews: the agent looked at both steps, then made its arrows thicker. The record leaves out those three `get_step_image` calls, because they only read and a replay has no browser to draw them. Its Spanish run is made the same way as the heart's.

The Spanish runs make the same calls on the same element IDs, positions and cameras, with the words in Spanish (decimal commas, and BD, BI and PI for the electrodes); a label moves only where the Spanish needs more room. The Spanish handout and sketch are the same pages in Spanish. A test checks that each Spanish record has the same tools, steps and element IDs as the English one.

A record has `setup`, the one service request that made an empty project (the board tools can't create projects), or `start`, the project folder the service started with; then `calls`. A write passes the step's revision, which is always one an earlier call returned, so a replay passes the one its own earlier call returned. `src/agent/agent.test.ts` replays each record through the compiled MCP server into a temporary service and compares the result with the folder it ends with.

## Drawings

```sh
pnpm build && PASO_RENDER_BROWSER=/absolute/path/to/chromium pnpm --filter @paso/site render:agent [add|steps|file|image|add-es|steps-es|file-es|image-es]
```

[scripts/render-agent-demo.mjs](../scripts/render-agent-demo.mjs) replays each record and reads the project after every call. A call that only adds elements on top of a step becomes a layer with just those elements; any other change is a new drawing of the whole step; a duplicated step shares the drawings of the step it copies. Every drawing is framed on the anchor of all the run's states, so layers stack exactly, and is drawn with the app's own code (`present/pages.ts`) in both themes. A drawing identical to one in `public/demo/` points there instead of being stored twice.

It writes `public/agent/<run>/<frame>.<theme>.svg` and `src/agent/timelines/<run>.json`: the board before the run and after each call, with each step's layers, camera and text. A test fails when a record or the scene it starts from changed without a new render.
