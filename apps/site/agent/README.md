# Agent demo

The page's agent demo ([src/agent/](../src/agent/)) plays four recorded runs in a copy of the app's chat. No model runs on the page and nothing is sent anywhere: what the agent says is written in [src/agent/content.ts](../src/agent/content.ts), and what it does comes from a record of real board tool calls.

| Request | Record | Starts from | Ends with | Attachment |
| --- | --- | --- | --- | --- |
| From scratch | [demo/ecg-tool-calls.json](../demo/ecg-tool-calls.json) | an empty project | [demo/ecg](../demo/ecg) | none |
| Change two steps | [batteries-tool-calls.json](batteries-tool-calls.json) | [demo/batteries](../demo/batteries) | [batteries](batteries) | steps 3 and 5 |
| From a handout | [pack-tool-calls.json](pack-tool-calls.json) | an empty project | [pack](pack) | [battery-packs.pdf](../public/agent/files/battery-packs.pdf) |
| From a sketch | [leads-tool-calls.json](leads-tool-calls.json) | an empty project | [leads](leads) | [einthoven-sketch.jpg](../public/agent/files/einthoven-sketch.jpg) |

Each folder here is an ordinary Paso project with one scene ([docs/data-format.md](../../../docs/data-format.md)); copy one into Paso's projects folder to open it. Deleted elements and unused images are not kept.

## How they were made

The ECG is WEB-01's ([demo/README.md](../demo/README.md)). The other three were drawn by an AI agent through Paso's board tools ([docs/mcp.md](../../../docs/mcp.md)), on a running Paso service with its own temporary data folder, and every call was recorded with its arguments and the revision it returned. The handout and the sketch were made for the demo: the PDF printed from an HTML page, the photo a drawing on squared paper rendered and saved as a JPEG. Both are original.

A record has the same shape as the ECG's: `setup`, the one service request that made an empty project (the board tools can't create projects), or `start`, the project folder the service started with; then `calls`. A write passes the step's revision, which is always one an earlier call returned, so a replay passes the one its own earlier call returned. `src/agent/agent.test.ts` replays each record through the compiled MCP server into a temporary service and compares the result with the folder it ends with.

## Drawings

```sh
pnpm build && PASO_RENDER_BROWSER=/absolute/path/to/chromium pnpm --filter @paso/site render:agent [scratch|steps|file|image]
```

[scripts/render-agent-demo.mjs](../scripts/render-agent-demo.mjs) replays each record and reads the project after every call. A call that only adds elements on top of a step becomes a layer with just those elements; any other change is a new drawing of the whole step; a duplicated step shares the drawings of the step it copies. Every drawing is framed on the anchor of all the run's states, so layers stack exactly, and is drawn with the app's own code (`present/pages.ts`) in both themes. A drawing identical to one in `public/demo/` points there instead of being stored twice.

It writes `public/agent/<request>/<frame>.<theme>.svg` and `src/agent/timelines/<request>.json`: the board before the run and after each call, with each step's layers, camera and text. A test fails when a record or the scene it starts from changed without a new render.
